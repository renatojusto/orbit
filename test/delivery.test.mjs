import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { integrateTask, repositoryIdentity } from '../lib/delivery.mjs';

const exec = promisify(execFile);
const git = async (cwd, ...args) => (await exec('git', ['-C', cwd, ...args], { windowsHide: true })).stdout.trim();
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'orbit-delivery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'target'); const source = join(root, 'source'); const remote = join(root, 'remote.git'); const installation = join(root, 'installed');
  await Promise.all([target, installation].map(path => mkdir(path)));
  await git(root, 'init', '--bare', remote); await git(target, 'init', '-b', 'main');
  await git(target, 'config', 'user.email', 'test@example.invalid'); await git(target, 'config', 'user.name', 'Orbit Test');
  await writeFile(join(target, 'file.txt'), 'base\n'); await git(target, 'add', '.'); await git(target, 'commit', '-m', 'base');
  await git(target, 'remote', 'add', 'origin', remote); await git(target, 'push', 'origin', 'main');
  const base = await git(target, 'rev-parse', 'HEAD');
  await git(target, 'worktree', 'add', '-b', 'codex/task-test', source);
  await writeFile(join(source, 'feature.txt'), 'feature\n'); await git(source, 'add', '.'); await git(source, 'commit', '-m', 'feature');
  const head = await git(source, 'rev-parse', 'HEAD');
  const task = { id: 'task', status: 'ready', branch: 'codex/task-test', worktree: source, runs: ['developer', 'review', 'qa', 'deploy'] };
  const runs = task.runs.map(role => ({ id: role, taskId: task.id, role, status: 'completed', result: { outcome: 'pass' }, approvedAt: '2026-01-01', headSha: head }));
  const checkpoints = [];
  // Only remote identity is substituted; all fetch/merge/push operations use real temporary repositories.
  const execute = async (cmd, args, options) => args.includes('get-url') ? { stdout: 'https://github.com/example/orbit.git\n' } : exec(cmd, args, options);
  const options = { settings: { autoIntegrate: true, projectPath: target, connector: 'github', repository: 'example/orbit' }, task, runs, installationPath: installation, execute, verify: async () => {}, persist: async checkpoint => checkpoints.push(structuredClone(checkpoint)) };
  return { root, target, source, remote, base, head, task, runs, options, checkpoints };
}

test('identidades remotas são exatas para GitHub e Azure, rejeitando hosts parecidos', () => {
  assert.equal(repositoryIdentity('git@github.com:Example/Orbit.git'), 'github:example/orbit');
  assert.equal(repositoryIdentity('https://dev.azure.com/org/My%20Project/_git/repo'), 'azure:org/my project/repo');
  assert.equal(repositoryIdentity('git@ssh.dev.azure.com:v3/org/project/repo'), 'azure:org/project/repo');
  assert.equal(repositoryIdentity('https://github.com.attacker.invalid/example/orbit'), null);
  assert.equal(repositoryIdentity('https://github.com/example/orbit?other'), null);
});

test('integra e envia apenas alvo, preserva worktree e checkpoints permitem repetição', async t => {
  const f = await fixture(t); const result = await integrateTask(f.options);
  assert.equal(result.status, 'pushed'); assert.equal(result.sourceSha, f.head);
  assert.equal(await git(f.target, 'show', '-s', '--format=%P', 'HEAD'), `${f.base} ${f.head}`);
  assert.equal(await git(f.remote, 'rev-parse', 'main'), result.mergedSha);
  assert.equal(await git(f.source, 'rev-parse', 'HEAD'), f.head);
  assert.ok(f.checkpoints.find(c => c.status === 'merge_pending')); assert.ok(f.checkpoints.find(c => c.status === 'push_pending'));
  assert.equal((await integrateTask(f.options)).mergedSha, result.mergedSha);
  assert.equal(await git(f.remote, 'for-each-ref', '--format=%(refname)', 'refs/heads'), 'refs/heads/main');
});

test('falha fechada para gate antigo, checkout sujo, ramo errado e remoto errado', async t => {
  const f = await fixture(t);
  f.runs[2].headSha = f.base; await assert.rejects(integrateTask(f.options), /qa/); f.runs[2].headSha = f.head;
  await writeFile(join(f.source, 'dirty.txt'), 'dirty'); await assert.rejects(integrateTask(f.options), /sem commit/); await rm(join(f.source, 'dirty.txt'));
  f.options.settings.targetBranch = 'other'; await assert.rejects(integrateTask(f.options), /incorreta/); delete f.options.settings.targetBranch;
  f.options.settings.repository = 'attacker/repo'; await assert.rejects(integrateTask(f.options), /Remoto/);
  assert.equal(await git(f.remote, 'rev-parse', 'main'), f.base);
});

test('push sem resposta é reconciliado sem criar segundo merge', async t => {
  const f = await fixture(t); const original = f.options.execute; let pushes = 0;
  f.options.execute = async (...args) => { const result = await original(...args); if (args[1].includes('push')) { pushes++; throw new Error('connection lost after push'); } return result; };
  const first = await integrateTask(f.options); assert.equal(first.status, 'push_uncertain');
  const second = await integrateTask(f.options); assert.equal(second.status, 'pushed'); assert.equal(second.mergedSha, first.mergedSha); assert.equal(pushes, 1);
});

test('retoma merge concluído antes de persistir resultado sem duplicar commit', async t => {
  const f = await fixture(t); let durable;
  f.options.persist = async checkpoint => { if (checkpoint.status === 'merged') throw new Error('storage offline'); durable = structuredClone(checkpoint); };
  await assert.rejects(integrateTask(f.options), /storage offline/);
  const merged = await git(f.target, 'rev-parse', 'HEAD'); assert.equal(durable.status, 'merge_pending');
  f.task.delivery = durable; f.options.persist = async () => {};
  assert.equal((await integrateTask(f.options)).mergedSha, merged);
});

test('conflito aborta somente merge próprio e preserva branches', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'file.txt'), 'source\n'); await git(f.source, 'add', '.'); await git(f.source, 'commit', '-m', 'source edit');
  const head = await git(f.source, 'rev-parse', 'HEAD'); for (const run of f.runs) run.headSha = head;
  await writeFile(join(f.target, 'file.txt'), 'target\n'); await git(f.target, 'add', '.'); await git(f.target, 'commit', '-m', 'target edit'); await git(f.target, 'push', 'origin', 'main');
  const base = await git(f.target, 'rev-parse', 'HEAD');
  await assert.rejects(integrateTask(f.options)); assert.equal(f.task.delivery.status, 'conflict');
  assert.equal(await git(f.target, 'rev-parse', 'HEAD'), base); assert.equal(await git(f.target, 'status', '--porcelain'), ''); assert.equal(await git(f.source, 'rev-parse', 'HEAD'), head);
});

test('instalação e worktree de outro projeto são recusados', async t => {
  const f = await fixture(t);
  await assert.rejects(integrateTask({ ...f.options, installationPath: f.target }), /instalação/);
  const other = join(f.root, 'other'); await mkdir(other); await git(other, 'init');
  await assert.rejects(integrateTask({ ...f.options, task: { ...f.task, worktree: other } }), /outro projeto/);
});

test('validação pós-merge impede push e exige tentativa explícita', async t => {
  const f = await fixture(t); let checked;
  f.options.verify = async input => { checked = input; throw new Error('tests failed'); };
  const result = await integrateTask(f.options);
  assert.equal(result.status, 'validation_failed'); assert.equal(checked.mergedSha, result.mergedSha); assert.equal(checked.targetPath, f.target);
  assert.equal(await git(f.remote, 'rev-parse', 'main'), f.base);
  await assert.rejects(integrateTask(f.options), /retryValidation/);
  f.options.verify = async () => {}; f.options.retryValidation = true;
  const delivered = await integrateTask(f.options); assert.equal(delivered.status, 'pushed'); assert.equal(delivered.validatedSha, delivered.mergedSha);
});

test('clone independente dentro da instalação é permitido', async t => {
  const f = await fixture(t);
  // target and source are children of root; root now represents a Git installation.
  await git(f.root, 'init', '-b', 'installed');
  const delivered = await integrateTask({ ...f.options, installationPath: f.root });
  assert.equal(delivered.status, 'pushed');
});

test('recusa explícita do remoto é falha conhecida, não confirmação incerta', async t => {
  const f = await fixture(t); const original = f.options.execute;
  f.options.execute = async (...args) => {
    if (args[1].includes('push')) throw Object.assign(new Error('rejected'), { stdout: '!\tsha:refs/heads/main\t[remote rejected] (protected branch)\n' });
    return original(...args);
  };
  const result = await integrateTask(f.options);
  assert.equal(result.status, 'push_failed'); assert.equal(await git(f.remote, 'rev-parse', 'main'), f.base);
});
