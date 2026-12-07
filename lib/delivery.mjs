import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { realpath } from 'node:fs/promises';
import { isAbsolute, relative } from 'node:path';

const executeGit = promisify(execFile);
const locks = new Set();
const shaPattern = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const fail = message => { throw new Error(message); };

// The identity is exact: a project name alone never authorizes an Azure repository.
export function repositoryIdentity(remote) {
  let url = String(remote || '').trim().replace(/^git@([^:]+):/, 'ssh://git@$1/');
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (!['https:', 'ssh:'].includes(parsed.protocol) || parsed.port || parsed.search || parsed.hash) return null;
  const host = parsed.hostname.toLowerCase();
  let parts;
  try { parts = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
  if (host === 'github.com' && parts.length === 2) return `github:${parts.join('/').replace(/\.git$/, '').toLowerCase()}`;
  if (host === 'dev.azure.com' && parts.length === 4 && parts[2] === '_git') return `azure:${[parts[0], parts[1], parts[3]].join('/').replace(/\.git$/, '').toLowerCase()}`;
  if (host === 'ssh.dev.azure.com' && parts.length === 4 && parts[0] === 'v3') return `azure:${parts.slice(1).join('/').replace(/\.git$/, '').toLowerCase()}`;
  if (host.endsWith('.visualstudio.com') && parts.length === 3 && parts[1] === '_git') return `azure:${[host.slice(0, -'.visualstudio.com'.length), parts[0], parts[2]].join('/').replace(/\.git$/, '').toLowerCase()}`;
  return null;
}

function approvedGates(task, runs, head) {
  return ['developer', 'review', 'qa', 'deploy'].map(role => {
    const run = runs.filter(run => task.runs?.includes(run.id) && run.role === role && run.purpose !== 'consultation').at(-1);
    if (!run || run.taskId !== task.id || run.status !== 'completed' || run.result?.outcome !== 'pass' || !run.approvedAt || run.headSha !== head) fail(`Entrega exige ${role} aprovado no mesmo commit.`);
    return run.id;
  });
}

function overlaps(a, b) {
  const within = (root, child) => { const path = relative(root, child); return !path || (!path.startsWith('..') && !isAbsolute(path)); };
  return within(a, b) || within(b, a);
}

/** Persist must durably save task.delivery, and reject on failure. Never retry using stale state.
 * execute is an execFile-compatible dependency intended for tests, not project configuration.
 */
export async function integrateTask({ settings, task, runs, persist, installationPath, verify, retryValidation = false, execute = executeGit }) {
  if (settings.autoIntegrate !== true) return { status: 'disabled' };
  if (typeof persist !== 'function') fail('A entrega exige persistência durável.');
  if (typeof verify !== 'function') fail('A entrega exige validação do resultado do merge.');
  if (settings.paused || task.status !== 'ready' || task.syncConflict || task.issue?.state === 'closed') fail('Demanda não está pronta para entrega.');
  if (!isAbsolute(settings.projectPath || '') || !isAbsolute(task.worktree || '') || !isAbsolute(installationPath || '')) fail('Informe caminhos absolutos do projeto, worktree e instalação.');
  const [target, source, installation] = await Promise.all([settings.projectPath, task.worktree, installationPath].map(path => realpath(path)));
  // A separate clone may live under installation/.local; it cannot contain the installation.
  const installationInTarget = !relative(target, installation).startsWith('..') && !isAbsolute(relative(target, installation));
  const installationInSource = !relative(source, installation).startsWith('..') && !isAbsolute(relative(source, installation));
  if (installationInTarget || installationInSource || overlaps(target, source)) fail('A entrega deve usar checkout e worktree separados da instalação.');
  const git = async (cwd, args) => {
    const result = await execute('git', ['-C', cwd, ...args], { timeout: 120000, windowsHide: true, maxBuffer: 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_MERGE_AUTOEDIT: 'no' } });
    return String(result.stdout || '').trim();
  };
  const g = args => git(target, args);
  const exists = async ref => { try { return await g(['rev-parse', '--verify', ref]); } catch { return null; } };
  const ancestor = async (a, b) => { try { await g(['merge-base', '--is-ancestor', a, b]); return true; } catch (error) { if (error.code === 1) return false; throw error; } };
  const common = await realpath(await g(['rev-parse', '--path-format=absolute', '--git-common-dir']));
  // A non-Git installed package is allowed; a Git installation must have independent refs.
  let installedCommon;
  try { installedCommon = await realpath(await git(installation, ['rev-parse', '--path-format=absolute', '--git-common-dir'])); }
  catch (error) { if (error.code !== 128) throw error; }
  if (installedCommon === common) fail('Checkout de desenvolvimento compartilha metadados Git com a instalação.');
  if (locks.has(common)) fail('Já existe uma entrega neste repositório.');
  locks.add(common);
  try {
    if (await realpath(await git(source, ['rev-parse', '--path-format=absolute', '--git-common-dir'])) !== common) fail('Worktree pertence a outro projeto.');
    if (await realpath(await g(['rev-parse', '--show-toplevel'])) !== target || await realpath(await git(source, ['rev-parse', '--show-toplevel'])) !== source) fail('Caminho precisa ser a raiz do checkout.');
    const branch = settings.targetBranch || 'main';
    await g(['check-ref-format', '--branch', branch]);
    if (branch.startsWith('-') || !/^codex\/task-[a-zA-Z0-9-]+$/.test(task.branch || '')) fail('Branch da demanda inválida.');
    if (await g(['symbolic-ref', '--short', 'HEAD']) !== branch || await git(source, ['symbolic-ref', '--short', 'HEAD']) !== task.branch) fail('Checkout está na branch incorreta.');
    if (await git(source, ['status', '--porcelain', '--untracked-files=all'])) fail('Worktree da demanda contém alterações sem commit.');
    const head = await git(source, ['rev-parse', 'HEAD']);
    if (!shaPattern.test(head)) fail('Commit inválido.');
    const gates = approvedGates(task, runs, head);
    const expected = settings.connector === 'azure-devops'
      ? (settings.azureRepository && `azure:${settings.azureOrganization}/${settings.azureProject}/${settings.azureRepository}`.toLowerCase())
      : (settings.repository && `github:${settings.repository}`.toLowerCase());
    const fetchUrls = (await g(['remote', 'get-url', '--all', 'origin'])).split('\n');
    const pushUrls = (await g(['remote', 'get-url', '--push', '--all', 'origin'])).split('\n');
    if (!expected || [...fetchUrls, ...pushUrls].some(url => repositoryIdentity(url) !== expected) || fetchUrls.length !== 1 || pushUrls.length !== 1 || fetchUrls[0] !== pushUrls[0]) fail('Remoto origin não corresponde ao repositório configurado.');
    let checkpoint = task.delivery;
    if (checkpoint && (checkpoint.sourceSha !== head || checkpoint.targetBranch !== branch || checkpoint.repository !== expected || checkpoint.targetPath !== target || JSON.stringify(checkpoint.gates) !== JSON.stringify(gates))) fail('A demanda ou configuração mudou após iniciar a entrega.');
    const save = async patch => { checkpoint = { ...checkpoint, ...patch, updatedAt: new Date().toISOString() }; task.delivery = checkpoint; await persist(checkpoint); };
    const current = await g(['rev-parse', 'HEAD']);
    // An interrupted merge can only be aborted when our durable intent and Git's MERGE_HEAD agree.
    const merging = await exists('MERGE_HEAD');
    if (merging) {
      if (checkpoint?.status === 'merge_pending' && merging === head && current === checkpoint.baseSha) {
        await g(['merge', '--abort']); await save({ status: 'conflict', error: 'Merge interrompido; alterações preservadas nas branches.' });
      }
      fail('Há um merge pendente; resolva a integração antes de retomar.');
    }
    if (await g(['status', '--porcelain', '--untracked-files=all'])) fail('Checkout alvo contém alterações sem commit.');
    // Recover the exact merge created after the last saved intent, never an unrelated local commit.
    if (checkpoint?.status === 'merge_pending' && current !== checkpoint.baseSha) {
      const parents = (await g(['show', '-s', '--format=%P', current])).split(' ');
      if (!(current === head && await ancestor(checkpoint.baseSha, head)) && !(parents.length === 2 && parents[0] === checkpoint.baseSha && parents[1] === head)) fail('Branch alvo mudou durante a entrega.');
      await save({ status: 'merged', mergedSha: current });
    }
    if (checkpoint?.mergedSha && current !== checkpoint.mergedSha) fail('Branch alvo mudou após o merge.');
    if (checkpoint?.status === 'pushed') return checkpoint;
    if (checkpoint?.status === 'validation_failed' && !retryValidation) fail('Validação do merge falhou; nova tentativa exige retryValidation explícito.');
    // Fetch to a dedicated ref; do not mutate the caller's normal remote-tracking state.
    await save(checkpoint ? {} : { status: 'checking', sourceSha: head, targetBranch: branch, repository: expected, targetPath: target, gates });
    await g(['fetch', '--no-tags', 'origin', `+refs/heads/${branch}:refs/orbit/delivery-target`]);
    let remoteSha = await g(['rev-parse', 'refs/orbit/delivery-target']);
    if (checkpoint.mergedSha) {
      if (await ancestor(checkpoint.mergedSha, remoteSha)) { await save({ status: 'pushed', remoteSha, pushedAt: new Date().toISOString() }); return checkpoint; }
      if (!await ancestor(remoteSha, checkpoint.mergedSha)) fail('Branch remota divergiu; push automático recusado.');
    } else {
      if (checkpoint.baseSha && current !== checkpoint.baseSha) fail('Branch alvo mudou antes do merge.');
      // Refuse publishing any unrelated local commits: target must exactly match remote.
      if (remoteSha !== current) fail('Sincronize a branch alvo com origin antes da entrega.');
      await save({ status: 'merge_pending', baseSha: current, remoteBeforeSha: remoteSha });
      try { await g(['merge', '--no-edit', '--no-ff', head]); }
      catch (error) {
        if (await exists('MERGE_HEAD') === head && await g(['rev-parse', 'HEAD']) === current) await g(['merge', '--abort']);
        await save({ status: 'conflict', error: 'Merge não concluído; nenhuma branch removida.' });
        throw error;
      }
      await save({ status: 'merged', mergedSha: await g(['rev-parse', 'HEAD']) });
    }
    if (checkpoint.validatedSha !== checkpoint.mergedSha) {
      await save({ status: 'validating' });
      try {
        const result = await verify({ targetPath: target, mergedSha: checkpoint.mergedSha });
        if (result === false) fail('Validação retornou falha.');
        if (await g(['rev-parse', 'HEAD']) !== checkpoint.mergedSha || await g(['status', '--porcelain', '--untracked-files=all'])) fail('Validação alterou o commit ou checkout integrado.');
      } catch (error) {
        await save({ status: 'validation_failed', error: String(error.message || 'Validação falhou.').slice(0, 2000) });
        return checkpoint;
      }
      await save({ status: 'validated', validatedSha: checkpoint.mergedSha, error: null });
    }
    // Pin the source SHA in the push refspec. There is deliberately no force option.
    await save({ status: 'push_pending', pushAttemptAt: new Date().toISOString() });
    try { await g(['push', '--porcelain', 'origin', `${checkpoint.mergedSha}:refs/heads/${branch}`]); }
    catch (error) {
      const rejected = /^!\s.*\[(?:rejected|remote rejected)\]/m.test(String(error.stdout || ''));
      await save({ status: rejected ? 'push_failed' : 'push_uncertain', error: rejected ? 'O remoto recusou o push. Confira proteção de branch e divergências antes de retomar.' : 'Push sem confirmação. Retome para consultar o remoto antes de tentar novamente.' });
      return checkpoint;
    }
    await save({ status: 'pushed', remoteSha: checkpoint.mergedSha, pushedAt: new Date().toISOString(), error: null });
    return checkpoint;
  } finally { locks.delete(common); }
}
