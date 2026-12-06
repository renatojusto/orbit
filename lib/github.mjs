import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { event, now, createTask } from './store.mjs';

const execute = promisify(execFile);
export async function gh(args, input) {
  const result = await execute('gh', args, { timeout: 45000, maxBuffer: 12 * 1024 * 1024, windowsHide: true, ...(input ? { input } : {}) });
  return result.stdout;
}
export async function githubStatus(state) {
  try {
    const user = JSON.parse(await gh(['api', 'user']));
    state.github = { connected: true, user: user.login, message: 'Conectado como ' + user.login };
  } catch {
    state.github = { connected: false, message: 'Execute gh auth login no terminal e tente conectar novamente.' };
  }
  return state.github;
}

export function mergeIssues(state, issues) {
  let imported = 0;
  for (const issue of issues) {
    let task = state.tasks.find(item => item.issue?.number === issue.number);
    if (!task) { task = createTask(state, { title: issue.title, body: issue.body }); imported++; }
    const remoteChanged = task.issue && task.issue.updatedAt !== issue.updated_at;
    const contentChanged = task.title !== issue.title || task.body !== (issue.body || '');
    if ((task.dirty || task.runs.length > 0) && remoteChanged && contentChanged) {
      task.syncConflict = true;
      task.remoteVersion = { title: issue.title, body: issue.body || '', updatedAt: issue.updated_at };
    } else if (!task.dirty) {
      task.title = issue.title;
      task.body = issue.body || '';
    }
    task.issue = { number: issue.number, url: issue.html_url, state: issue.state, updatedAt: issue.updated_at, labels: issue.labels.map(label => label.name) };
    if (issue.state === 'closed' && task.status !== 'running') { task.status = 'done'; task.approval = null; }
    if (issue.state === 'open' && task.status === 'done' && task.closedByGithub) { task.status = 'backlog'; }
    task.closedByGithub = issue.state === 'closed';
  }
  state.lastSync = now();
  return imported;
}

export async function syncIssues(state) {
  const result = JSON.parse(await gh(['api', '--paginate', '--slurp', `repos/${state.settings.repository}/issues?state=all&per_page=100`]));
  const imported = mergeIssues(state, result.flat().filter(issue => !issue.pull_request));
  state.github.connected = true;
  event(state, `GitHub sincronizado. ${imported} nova(s) demanda(s).`);
  return imported;
}

export async function publishTask(state, task) {
  if (task.status === 'running') { throw new Error('Aguarde o término da execução antes de publicar.'); }
  if (task.syncConflict) { throw new Error('Há uma alteração no GitHub. Resolva o conflito antes de publicar.'); }
  const base = `repos/${state.settings.repository}/issues`;
  if (task.issue) {
    const current = JSON.parse(await gh(['api', `${base}/${task.issue.number}`]));
    if (current.updated_at !== task.issue.updatedAt) { throw new Error('A issue mudou no GitHub. Sincronize antes de publicar.'); }
  }
  const args = ['api', '--method', task.issue ? 'PATCH' : 'POST', task.issue ? `${base}/${task.issue.number}` : base,
    '-f', `title=${task.title}`, '-f', `body=${task.body}`];
  const issue = JSON.parse(await gh(args));
  task.issue = { number: issue.number, url: issue.html_url, state: issue.state, updatedAt: issue.updated_at, labels: issue.labels.map(label => label.name) };
  task.dirty = false;
  event(state, `Demanda publicada na issue #${issue.number}.`, task.id, 'success');
  return task;
}
