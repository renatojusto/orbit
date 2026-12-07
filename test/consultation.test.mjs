import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import { Store, createTask } from '../lib/store.mjs';
import { AgentRunner } from '../lib/agents.mjs';

test('QA pode executar testes isolados mas não pode trocar o commit revisado', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-qa-guard-'));
  try {
    const project = join(directory, 'project'); await (await import('node:fs/promises')).mkdir(project);
    const git = args => promisify(execFile)('git', ['-C', project, ...args], { windowsHide: true });
    await git(['init']); await writeFile(join(project, 'README.md'), 'Base revisada');
    await git(['add', 'README.md']); await git(['-c','user.name=QA Test','-c','user.email=qa@example.invalid','commit','-m','Base']);
    const store = await new Store(join(directory, 'data')).open(); store.state.settings.projectPath = project;
    const task = createTask(store.state, { title: 'Validar sem alterar código' }); task.stage = 4; task.worktree = project;
    const spawn = (command, args) => {
      assert.equal(args[args.indexOf('--sandbox') + 1], 'workspace-write');
      assert.equal(args.includes('--add-dir'), false);
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
      child.stdin.end = () => { void (async () => {
        await writeFile(join(project, 'README.md'), 'Alteração indevida pelo QA'); await git(['add','README.md']); await git(['-c','user.name=QA Test','-c','user.email=qa@example.invalid','commit','-m','Alteração indevida']);
        await writeFile(args[args.indexOf('-o') + 1], JSON.stringify({ summary: 'Testes passaram', outcome: 'pass', details: 'Resultado simulado', nextSteps: [] })); child.emit('close',0);
      })(); }; return child;
    };
    const runner = new AgentRunner(store, null, spawn); const run = await runner.start(task); await run.completion;
    assert.equal(run.result.outcome, 'blocked'); assert.ok(run.result.nextSteps.some(step => step.includes('QA alterou o commit'))); assert.equal(task.status, 'blocked');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('desenvolvedor recebe metadados do worktree vinculado como diretórios de escrita explícitos', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-git-scope-'));
  try {
    const { mkdir } = await import('node:fs/promises');
    const project = join(directory, 'project'), worktree = join(directory, 'worktree'); await mkdir(project);
    const git = (cwd, args) => promisify(execFile)('git', ['-C', cwd, ...args], { windowsHide: true });
    await git(project, ['init']); await writeFile(join(project, 'base.txt'), 'base'); await git(project, ['add', 'base.txt']);
    await git(project, ['-c','user.name=Orbit Test','-c','user.email=test@example.invalid','commit','-m','Base']);
    await git(project, ['worktree','add','-b','codex/test',worktree]);
    const store = await new Store(join(directory,'data')).open(); store.state.settings.projectPath = project;
    const task = createTask(store.state, { title: 'Preservar commit local' }); task.stage = 2; task.worktree = worktree;
    const expected = await Promise.all(['--git-common-dir','--git-dir'].map(async flag => (await git(worktree, ['rev-parse','--path-format=absolute',flag])).stdout.trim()));
    const spawn = (command, args) => {
      const roots = args.flatMap((arg, i) => arg === '--add-dir' ? [args[i+1]] : []);
      assert.deepEqual(roots, expected); assert.ok(args.includes('--ignore-user-config'));
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
      child.stdin.end = prompt => { assert.match(prompt,/git add e commit local/); void writeFile(args[args.indexOf('-o')+1],JSON.stringify({summary:'Escopo conferido',outcome:'pass',details:'Teste de permissões',nextSteps:[]})).then(()=>child.emit('close',0)); }; return child;
    };
    const run = await new AgentRunner(store,null,spawn).start(task); await run.completion;
    assert.deepEqual(run.gitWriteRoots,expected); assert.equal(run.status,'completed');
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('runner de consulta PO preserva etapa e aprovação, sem worktree ou escrita no checkout', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-consultation-'));
  try {
    await promisify(execFile)('git', ['init', directory], { windowsHide: true });
    const store = await new Store(join(directory, 'state')).open();
    store.state.settings.projectPath = directory;
    const task = createTask(store.state, { title: 'Estimar complexidade' });
    task.stage = 3; task.status = 'approval'; task.approval = { runId: 'old-review' };
    const spawn = (command, args) => {
      assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
      child.stdin.end = prompt => {
        assert.ok(prompt.includes('produto e negócio'));
        assert.ok(prompt.includes('Não implemente'));
        void writeFile(args[args.indexOf('-o') + 1], JSON.stringify({ summary: 'Média', outcome: 'pass', details: 'Riscos conhecidos.', nextSteps: [] })).then(() => child.emit('close', 0));
      };
      return child;
    };
    const runner = new AgentRunner(store, null, spawn);
    const run = await runner.start(task, { consultation: true, role: 'po', instructions: 'Avalie complexidade.' });
    assert.equal(run.purpose, 'consultation');
    assert.equal(JSON.stringify(run).includes('completion'), false);
    await run.completion;
    assert.equal(run.status, 'completed'); assert.equal(run.role, 'po');
    assert.equal(task.stage, 3); assert.equal(task.status, 'approval');
    assert.deepEqual(task.approval, { runId: 'old-review' });
    assert.equal(task.worktree, null); assert.equal(run.approvedAt, undefined);
    assert.equal(runner.active, null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
