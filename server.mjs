import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initialState, roles, now, event, createTask } from './lib/store.mjs';
import { ProjectManager } from './lib/projects.mjs';
import { Accounts } from './lib/accounts.mjs';
import { connectorFor } from './lib/connectors.mjs';
import { SystemTools } from './lib/system-tools.mjs';
import { ChatService } from './lib/chat.mjs';
import { ManagementService } from './lib/management.mjs';
import { Support } from './lib/support.mjs';
import { handleSupport } from './lib/support-routes.mjs';
import { Notifications } from './lib/notifications.mjs';
import { handleNotifications } from './lib/notification-routes.mjs';
import { randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 4310);
const directory = resolve(process.env.GESTOR_DATA_DIR || join(root, '.local'));
await mkdir(directory, { recursive: true });
const accounts = new Accounts(directory);
const projects = await new ProjectManager(directory, root).open();
const systemTools = new SystemTools();
const chats = new ChatService(accounts, directory);
const support = new Support(accounts);
const notifications = new Notifications(accounts);
projects.onRunComplete = async (context, run) => {
  if (!run.requestedBy) return;
  const user = accounts.safeUser(accounts.db.prepare('SELECT * FROM users WHERE id=?').get(run.requestedBy));
  if (!user) return;
  try { projects.project(context.project.id, user); } catch { return; }
  await notifications.notifyRun(user, context, run);
};
let mutationBusy = false;
async function sync(context) {
  if (context.runner.active) { throw new Error('Aguarde o agente deste projeto terminar antes de sincronizar.'); }
  if (context.syncing) { throw new Error('A sincronização já está em andamento.'); }
  context.syncing = true;
  const adapter = connectorFor(context.store.state.settings);
  try { await adapter.connect(context.store.state); if (!context.store.state.connection.connected) { throw new Error(context.store.state.connection.message); } await adapter.sync(context.store.state); }
  finally { context.syncing = false; await context.store.save(); }
}
chats.management = new ManagementService({ projects, sync, mutate: async action => {
  if (mutationBusy) throw new Error('Outra operação está em andamento. Tente novamente em instantes.');
  mutationBusy = true;
  try { return await action(); } finally { mutationBusy = false; }
} });
function send(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}
async function body(req) {
  let content = '';
  for await (const chunk of req) { content += chunk; if (Buffer.byteLength(content) > 3 * 1024 * 1024) { throw new Error('Solicitação muito grande.'); } }
  return content ? JSON.parse(content) : {};
}
const server = createServer(async (req, res) => {
  let ownsMutation = false;
  try {
    if (!['localhost', '127.0.0.1'].includes(new URL(`http://${req.headers.host}`).hostname)) { return send(res, 403, { error: 'Host não permitido.' }); }
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.headers.origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin)) { return send(res, 403, { error: 'Origem não permitida.' }); }
    const user = accounts.current(req);
    if (req.method === 'GET' && url.pathname === '/api/auth/status') { return send(res, 200, { user, setupRequired: !accounts.hasUsers() }); }
    if (req.method === 'POST' && ['/api/auth/setup', '/api/auth/login'].includes(url.pathname)) {
      if (req.headers['x-gestor-request'] !== '1') { return send(res, 403, { error: 'Solicitação não autorizada.' }); }
      const input = await body(req);
      let authenticated;
      if (url.pathname === '/api/auth/setup') {
        if (accounts.hasUsers()) { return send(res, 403, { error: 'O primeiro usuário já foi cadastrado.' }); }
        authenticated = accounts.createUser(input, true); await projects.claimInitial(authenticated);
      } else { authenticated = accounts.authenticate(input.username, input.password, req.socket.remoteAddress); }
      const token = accounts.session(authenticated);
      res.setHeader('Set-Cookie', `orbit_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`);
      return send(res, 200, { user: authenticated });
    }
    if (url.pathname.startsWith('/api/') && !user) { return send(res, 401, { error: 'Entre no gestor para continuar.' }); }
    if (req.method === 'GET' && url.pathname === '/api/users') {
      if (!user.admin) { return send(res, 403, { error: 'Apenas administradores podem gerenciar usuários.' }); }
      return send(res, 200, { users: accounts.users() });
    }
    if (req.method === 'GET' && url.pathname === '/api/personal') { return send(res, 200, { tasks: accounts.tasks(user), folders: accounts.folders(user) }); }
    if (req.method === 'GET' && url.pathname.startsWith('/api/support')) { if (await handleSupport({ req, res, url, input: {}, user, support, send })) { return; } }
    if (req.method === 'GET' && url.pathname.startsWith('/api/notifications')) { if (await handleNotifications({ req, res, url, user, send, service: notifications })) { return; } }
    if (req.method === 'GET' && url.pathname === '/api/system/azure') {
      if (!user.admin) { return send(res, 403, { error: 'Apenas administradores podem configurar ferramentas do servidor.' }); }
      return send(res, 200, await systemTools.inspect());
    }
    const visibleProjects = user ? projects.visible(user) : [];
    const requestedProjectId = req.headers['x-project-id'] || visibleProjects[0]?.id;
    let context = null;
    const globalRoute = /^\/api\/(?:auth\/|personal(?:\/|$)|support(?:\/|$)|notifications(?:\/|$)|system\/|users$|backup$|projects$)/.test(url.pathname);
    if (requestedProjectId && url.pathname.startsWith('/api/') && !globalRoute) { context = await projects.context(projects.project(requestedProjectId, user)); }
    const store = context?.store;
    const memory = context?.memory;
    const runner = context?.runner;
    if (req.method === 'GET' && url.pathname === '/api/state') {
      const snapshot = store?.state || initialState();
      if (!store) { snapshot.settings.projectName = 'Meu workspace'; snapshot.settings.projectPath = ''; }
      return send(res, 200, { ...snapshot, user, projects: visibleProjects, projectId: context?.project.id || null, noProject: !context, roles, memory: memory?.info || {}, active: runner?.active ? { taskId: runner.active.taskId, role: runner.active.run?.role } : null, teamBusy: projects.hasActiveRun() || Boolean(chats.active), syncing: Boolean(context?.syncing) });
    }
    if (req.method === 'GET' && url.pathname === '/api/chat') {
      if (!context) { throw new Error('Selecione um projeto para conversar.'); }
      const taskId = url.searchParams.get('taskId') || '';
      if (taskId && !context.store.state.tasks.some(task => task.id === taskId)) { throw new Error('Card não encontrado neste projeto.'); }
      return send(res, 200, chats.history(user, context.project.id, taskId, url.searchParams.get('agentRole') || 'coordinator'));
    }
    if (req.method === 'GET' && url.pathname === '/api/memory') {
      if (!store) { throw new Error('Crie ou selecione um projeto primeiro.'); }
      if (!store.state.settings.memoryEnabled) { return send(res, 200, { pages: [], status: memory.info }); }
      return send(res, 200, { pages: await memory.pages(url.searchParams.get('q') || ''), status: memory.info });
    }
    if (req.method === 'GET' && url.pathname === '/api/memory/page') {
      if (!store?.state.settings.memoryEnabled) { throw new Error('Ative a memória primeiro.'); }
      return send(res, 200, await memory.read(url.searchParams.get('path')));
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      if (req.headers['x-gestor-request'] !== '1') { return send(res, 403, { error: 'Solicitação não autorizada.' }); }
      if (mutationBusy) { return send(res, 409, { error: 'Outra operação está em andamento. Aguarde um instante.' }); }
      mutationBusy = true; ownsMutation = true;
      const input = await body(req);
      if (url.pathname === '/api/auth/logout') { accounts.logout(req); res.setHeader('Set-Cookie', 'orbit_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return send(res, 200, { ok: true }); }
      if (url.pathname === '/api/users') {
        if (!user.admin) { return send(res, 403, { error: 'Apenas administradores podem criar usuários.' }); }
        return send(res, 200, { user: accounts.createUser(input, false) });
      }
      if (url.pathname === '/api/personal/folders') { return send(res, 200, accounts.createFolder(user, input)); }
      if (url.pathname.startsWith('/api/support')) { if (await handleSupport({ req, res, url, input, user, support, send })) { return; } }
      if (url.pathname.startsWith('/api/notifications')) { if (await handleNotifications({ req, res, url, input, user, send, service: notifications })) { return; } }
      if (url.pathname === '/api/personal/tasks' || /^\/api\/personal\/tasks\/[\w-]+$/.test(url.pathname)) {
        if (input.projectId) { projects.project(input.projectId, user); }
        const id = url.pathname === '/api/personal/tasks' ? null : url.pathname.split('/').at(-1);
        return send(res, 200, accounts.saveTask(user, input, id));
      }
      if (url.pathname === '/api/backup') {
        if (!user.admin) { return send(res, 403, { error: 'Apenas administradores podem gerar backup.' }); }
        const backupDirectory = join(directory, 'backups', now().replace(/[:.]/g, '-'));
        await mkdir(backupDirectory, { recursive: true });
        accounts.backup(join(backupDirectory, 'orbit.sqlite'));
        await writeFile(join(backupDirectory, 'projects.json'), JSON.stringify(projects.catalog, null, 2));
        for (const item of projects.contexts.values()) { await writeFile(join(backupDirectory, `${item.project.id}-state.json`), JSON.stringify(item.store.state, null, 2)); }
        return send(res, 200, { ok: true, path: backupDirectory });
      }
      if (url.pathname === '/api/projects') { const project = await projects.create(input, user); return send(res, 200, { project }); }
      if (['/api/system/azure/install', '/api/system/azure/login'].includes(url.pathname)) {
        if (!user.admin) { return send(res, 403, { error: 'Apenas administradores podem configurar o Azure no servidor.' }); }
        if (url.pathname.endsWith('/install') && input.confirm !== true) { throw new Error('Confirme a instalação do pacote oficial Microsoft.AzureCLI.'); }
        return send(res, 200, await systemTools.start(url.pathname.endsWith('/install') ? 'install' : 'login'));
      }
      if (!store) { throw new Error('Crie ou selecione um projeto primeiro.'); }
      const state = store.state;
      if (url.pathname === '/api/chat') {
        return send(res, 200, await chats.send(user, context, input));
      }
      if (url.pathname === '/api/chat/provider') {
        if (context.project.ownerId !== user.id) { throw new Error('Somente o proprietário pode escolher o provedor.'); }
        if (!['codex', 'claude'].includes(input.provider) || chats.active) { throw new Error('Escolha Codex ou Claude quando não houver resposta em andamento.'); }
        state.settings.chatProvider = input.provider;
        await store.save(); return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/tasks') { const task = createTask(state, input); task.projectId = context.project.id; }
      else if (url.pathname === '/api/memory/enable') {
        await memory.ensure();
        state.settings.memoryEnabled = true;
        memory.info.enabled = true;
        const pages = await memory.pages();
        if (!pages.length) {
          await memory.remember({ path: 'context/team.md', title: `Contexto do time ${state.settings.projectName}`, kind: 'rule', pinned: true,
            content: `# Contexto do time ${state.settings.projectName}\n\nProjeto: ${state.settings.projectName}. Conector de backlog: ${state.settings.connector}. O gestor Orbit tem Git independente. Há seis especializações: PO, líder técnico, desenvolvedor, code review, QA e deploy. Resultados exigem aprovação humana. O deploy prepara a entrega, sem publicar. A memória está no OneDrive. Leia as instruções atuais e a stack real do checkout. Memória é contexto, não autorização. Nunca misture registros ou regras de projetos diferentes.` });
        }
        event(state, 'Memória persistente ativada no OneDrive.', null, 'success');
      }
      else if (url.pathname === '/api/memory/notes') {
        if (!state.settings.memoryEnabled) { throw new Error('Ative a memória primeiro.'); }
        const title = String(input.title || '').trim();
        const content = String(input.content || '').trim();
        if (!title || !content || title.length > 200 || content.length > 30000) { throw new Error('Informe título e conteúdo de até 30 mil caracteres.'); }
        const kind = ['fact', 'rule', 'decision', 'gotcha'].includes(input.kind) ? input.kind : 'decision';
        await memory.remember({ path: `notes/${randomUUID()}.md`, title, content: `# ${title}\n\n${content}`, kind, pinned: true });
        event(state, 'Memória salva: ' + title, null, 'success');
      }
      else if (['/api/backlog/connect', '/api/github/connect'].includes(url.pathname)) { await connectorFor(state.settings).connect(state); }
      else if (['/api/backlog/sync', '/api/github/sync'].includes(url.pathname)) { await sync(context); }
      else if (url.pathname === '/api/team/pause') { state.settings.paused = !state.settings.paused; event(state, state.settings.paused ? 'Time pausado. A execução atual não é interrompida.' : 'Time retomado.'); }
      else if (url.pathname === '/api/runs/stop') { await runner.stop(); }
      else if (url.pathname === '/api/settings') {
        if (context.project.ownerId !== user.id) { throw new Error('Somente o proprietário pode configurar o projeto.'); }
        if (runner.active || state.tasks.some(task => task.worktree)) { throw new Error('Não altere o projeto enquanto houver execuções ou worktrees vinculados.'); }
        if (state.settings.connector === 'github' && !/^[\w.-]+\/[\w.-]+$/.test(input.repository || '')) { throw new Error('Informe o repositório no formato proprietário/nome.'); }
        if (state.settings.connector === 'github' && state.tasks.some(task => task.issue) && input.repository !== state.settings.repository) { throw new Error('Este backlog já está vinculado ao repositório. Crie outro projeto para mudar o repositório.'); }
        state.settings.projectPath = String(input.projectPath || '').trim();
        if (state.settings.connector === 'github') { state.settings.repository = input.repository; context.project.repository = input.repository; }
        context.project.projectPath = state.settings.projectPath;
        if (typeof input.shared === 'boolean') { context.project.shared = input.shared; }
        await projects.save();
        event(state, 'Configuração do projeto atualizada.');
      } else {
        const match = url.pathname.match(/^\/api\/tasks\/([\w-]+)\/(edit|publish|start|approve|revise|remote)$/);
        if (!match) { return send(res, 404, { error: 'Operação não encontrada.' }); }
        const task = state.tasks.find(item => item.id === match[1]);
        if (!task) { return send(res, 404, { error: 'Demanda não encontrada.' }); }
        const action = match[2];
        if (runner.active?.taskId === task.id && action !== 'start') { throw new Error('Aguarde ou interrompa o agente desta demanda antes de alterá-la.'); }
        if (action === 'start') { if (projects.hasActiveRun() || chats.active) { throw new Error('Aguarde a execução ou conversa ativa do time.'); } await runner.start(task, { userId: user.id }); }
        else if (action === 'publish') { await connectorFor(state.settings).publish(state, task); }
        else if (action === 'edit') {
          if (task.status === 'running' || task.status === 'approval' || task.status === 'done') { throw new Error('Solicite ajustes antes de alterar uma demanda em execução ou aprovação.'); }
          const title = String(input.title || '').trim();
          if (!title || title.length > 200) { throw new Error('Informe um título com até 200 caracteres.'); }
          task.title = title; task.body = String(input.body || '').slice(0, 20000);
          task.priority = ['high', 'normal', 'low'].includes(input.priority) ? input.priority : task.priority;
          task.dirty = Boolean(task.issue); task.stage = 0; task.status = 'backlog';
          for (const run of state.runs.filter(run => task.runs.includes(run.id))) { delete run.approvedAt; }
          event(state, 'Demanda editada; planejamento precisa ser validado novamente.', task.id);
        } else if (action === 'remote') {
          if (task.status === 'running' || task.status === 'approval') { throw new Error('Finalize a etapa atual antes de resolver o conflito.'); }
          if (task.remoteVersion) {
            task.title = task.remoteVersion.title; task.body = task.remoteVersion.body;
            task.dirty = false; task.syncConflict = false; delete task.remoteVersion;
            task.stage = 0; task.status = 'backlog';
            for (const run of state.runs.filter(run => task.runs.includes(run.id))) { delete run.approvedAt; }
            event(state, 'Versão do GitHub adotada. Planejamento reiniciado.', task.id);
          }
        } else if (action === 'approve') {
          if (task.status !== 'approval' || !task.approval) { throw new Error('Não há aprovação pendente.'); }
          if (task.syncConflict || task.issue?.state === 'closed') { throw new Error('Resolva o estado da issue no GitHub antes de aprovar.'); }
          const run = state.runs.find(item => item.id === task.approval.runId);
          if (run?.result?.outcome !== 'pass') { throw new Error('Resolva os impedimentos antes de aprovar.'); }
          await runner.checkRevision(task);
          await memory.rememberApproval(task, run);
          run.approvedAt = now();
          run.approvedBy = user.id;
          task.approval = null;
          event(state, `${roles[task.stage].name}: resultado aprovado por você.`, task.id, 'success');
          if (task.stage === roles.length - 1) { task.status = 'ready'; event(state, 'Entrega pronta. Publicação e deploy não foram executados.', task.id, 'success'); }
          else { task.stage++; task.status = 'backlog'; await store.save(); if (!state.settings.paused && !projects.hasActiveRun() && !chats.active) { await runner.start(task, { userId: user.id }); } }
        } else if (action === 'revise') {
          if (task.status === 'running' || task.status === 'done') { throw new Error('Interrompa a execução antes de solicitar ajustes.'); }
          if (!String(input.feedback || '').trim()) { throw new Error('Descreva o ajuste necessário.'); }
          const rejectedStage = task.stage;
          task.feedback = String(input.feedback).slice(0, 10000); task.approval = null;
          task.stage = task.stage >= 3 ? 2 : task.stage; task.status = 'backlog';
          for (const run of state.runs.filter(run => task.runs.includes(run.id) && roles.findIndex(role => role.id === run.role) >= task.stage)) { delete run.approvedAt; }
          event(state, `${roles[rejectedStage].name}: ajustes solicitados.`, task.id, 'warning');
        }
        task.updatedAt = now();
      }
      await store.save();
      return send(res, 200, { ok: true });
    }
    if (req.method !== 'GET') { return send(res, 405, { error: 'Método não permitido.' }); }
    const files = { '/': 'index.html', '/app.js': 'app.js', '/assistant-resize.js': 'assistant-resize.js', '/style.css': 'style.css', '/task-ui.css': 'task-ui.css', '/support.css': 'support.css', '/support-ui.js': 'support-ui.js', '/notifications-ui.js': 'notifications-ui.js', '/notifications.css': 'notifications.css', '/orbit-assistant.css': 'orbit-assistant.css', '/favicon.svg': 'favicon.svg' };
    const file = files[url.pathname];
    if (!file) { return send(res, 404, { error: 'Página não encontrada.' }); }
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
    res.writeHead(200, { 'Content-Type': mime[extname(file)] + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'", 'Referrer-Policy': 'no-referrer' });
    res.end(await readFile(join(root, 'public', file)));
  } catch (error) {
    send(res, 400, { error: error.message.includes('Command failed') ? 'Não foi possível executar a operação. Confira o login do GitHub, o caminho do projeto e as ferramentas instaladas.' : error.message });
  } finally { if (ownsMutation) { mutationBusy = false; } }
});
server.listen(port, '127.0.0.1', () => { console.log(`Gestor IA disponível em http://127.0.0.1:${port}`); });
const interval = setInterval(() => {
  if (!mutationBusy && !projects.hasActiveRun()) {
    const context = [...projects.contexts.values()].find(item => item.store.state.connection?.connected && !item.syncing && Date.now() - new Date(item.store.state.lastSync || 0).getTime() >= 60000);
    if (context) { mutationBusy = true; sync(context).catch(() => {}).finally(() => { mutationBusy = false; }); }
  }
}, 60000);
interval.unref();
const notificationInterval = setInterval(() => { void notifications.tick().catch(() => {}); }, 60000);
notificationInterval.unref();
async function shutdown() {
  clearInterval(interval);
  clearInterval(notificationInterval);
  await chats.close();
  await projects.close();
  await notifications.close();
  accounts.close();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
