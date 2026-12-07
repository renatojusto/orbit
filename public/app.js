import { createSupportUI } from './support-ui.js';
import { createNotificationsUI } from './notifications-ui.js';
import { installAssistantResize } from './assistant-resize.js';
import { createSpecialistsUI } from './specialists-ui.js';
let mountSocialLogin = async target => { if (target) target.textContent = 'Login social temporariamente indisponível. O login normal continua funcionando.'; };
try { ({ mountSocialLogin } = await import('./social-login-ui.js')); } catch { /* A interface principal continua disponível durante atualização parcial do servidor. */ }

const icons = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
  team: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-3-5"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  github: '<path d="M9 19c-4 1-4-2-6-2m12 5v-4a3.5 3.5 0 0 0-1-3c3-.3 6-1.5 6-6a5 5 0 0 0-1-3 5 5 0 0 0-.1-3S18 2.5 15 4a13 13 0 0 0-6 0C6 2.5 5 3 5 3a5 5 0 0 0-.1 3 5 5 0 0 0-1 3c0 4.5 3 5.7 6 6a3.5 3.5 0 0 0-1 3v4"/>',
  memory: '<path d="M8 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M9 8l3-5 3 5 5 3-5 3-3 5-3-5-5-3 5-3Z"/>',
  settings: '<path d="m9 3-1 3-3 1-1 4 2 2-1 3 3 3 3-1 2 2 4-1 1-3 3-1-1-4-3-1-1-3-4-1-2 2Z"/><circle cx="12" cy="12" r="3"/>',
  chevron: '<path d="m9 8 4 4-4 4"/>', bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', refresh: '<path d="M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 14 6M4 12a8 8 0 0 0 14 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', check: '<path d="m5 12 4 4L19 6"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 6-6"/>', search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  board: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>', list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1"/>',
  inbox: '<path d="m5 4-3 12v4h20v-4L19 4H5ZM2 16h6l2 3h4l2-3h6"/>', play: '<path d="m8 4 12 8-12 8V4Z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>', link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>',
  rocket: '<path d="M14 5c3-2 7-2 7-2s0 4-2 7l-7 7-5-5 7-7ZM7 12H3l3-6h6M12 17v4l6-3v-6M5 16l-2 5 5-2"/><circle cx="16" cy="8" r="1"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.activity}</svg>`;
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let state;
let view = 'overview';
let selected = null;
let search = '';
let boardMode = 'board';
let busy = false;
let toastTimer;
let previousState = '';
let loadVersion = 0;
let projectId = sessionStorage.getItem('orbit-project') || '';
let personalData = { tasks: [], folders: [] };
let personalFilter = 'all';
let onlyImportant = false;
let showCompleted = false;
let labelFilter = '';
let azureJobRunning = false;
let supportController = null;
let notificationsController = null;
let specialistsController = null;
let chatTaskId = '';
let chatAgentRole = 'coordinator';
let assistantOpen = sessionStorage.getItem('orbit-assistant-open') !== 'false' && window.matchMedia('(min-width: 1200px)').matches;
let assistantUserId = '';
let assistantScope = '';
let assistantVersion = 0;
let assistantRequest = 0;
let assistantSending = false;
let assistantSendVersion = 0;
let assistantBusy = false;
let assistantReturnFocus = null;
const assistantDrafts = new Map();
async function apiFetch(url, options = {}) {
  return fetch(url, { ...options, headers: { ...(projectId ? { 'X-Project-Id': projectId } : {}), ...options.headers } });
}
function providerName() { return state.settings.connector === 'azure-devops' ? 'Azure DevOps' : 'GitHub'; }
const main = document.querySelector('#main');
const titles = { overview: 'Visão geral', backlog: 'Demandas', team: 'Meu time', activity: 'Atividade', settings: 'Configurações', memory: 'Memória', personal: 'Minhas tarefas', projects: 'Projetos', support: 'Área de Suporte', chat: 'Orbit IA', notifications: 'Notificações' };
const statuses = { backlog: 'No backlog', running: 'Em execução', coordinating: 'Time e coordenadora', decision: 'Sua decisão', approval: 'Revisar resultado', blocked: 'Impedimento técnico', ready: 'Pronta para entrega', done: 'Concluída no conector' };
const priority = { high: 'Alta prioridade', normal: 'Normal', low: 'Baixa prioridade' };
const time = date => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(date));
const shortTime = date => {
  const minutes = Math.floor((Date.now() - new Date(date)) / 60000);
  if (minutes < 1) { return 'Agora'; } if (minutes < 60) { return `Há ${minutes} min`; }
  if (minutes < 1440) { return `Há ${Math.floor(minutes / 60)} h`; } return time(date);
};
function toast(message, error = false) {
  const node = document.querySelector('#toast'); node.textContent = message; node.className = `toast${error ? ' error' : ''}`; node.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { node.hidden = true; }, 6500);
}
async function load(force = false) {
  const version = ++loadVersion;
  try {
    const response = await apiFetch('/api/state');
    if (version !== loadVersion) { return; }
    if (response.status === 401) { await showAuth(); return; }
    if (!response.ok) {
      if (projectId) { projectId = ''; sessionStorage.removeItem('orbit-project'); previousState = ''; await load(force); return; }
      throw new Error('Não foi possível abrir o projeto. Entre novamente.');
    }
    const snapshot = await response.json();
    if (version !== loadVersion) { return; }
    state = snapshot;
    projectId = state.projectId || ''; sessionStorage.setItem('orbit-project', projectId);
    renderAssistant();
    const serialized = JSON.stringify(state);
    if (serialized !== previousState || force) {
      previousState = serialized;
      // Não substituir formulários enquanto a pessoa estiver escrevendo.
      if (!document.querySelector('#task-edit') && !document.activeElement?.closest('form')) { render(); }
      if (selected && document.querySelector('#task-dialog').open && !document.querySelector('#task-edit') && document.activeElement?.id !== 'feedback' && !document.activeElement?.closest('#card-chat-form')) { renderDetail(); }
    }
  } catch (error) { if (force && version === loadVersion) { toast(error.message, true); } }
}
async function action(path, data = {}) {
  if (busy) { return false; }
  busy = true; document.body.setAttribute('aria-busy', 'true');
  try {
    const response = await apiFetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gestor-Request': '1' }, body: JSON.stringify(data) });
    const result = await response.json(); if (!response.ok) { throw new Error(result.error || 'Não foi possível concluir.'); }
    if (path === 'projects') { projectId = result.project.id; sessionStorage.setItem('orbit-project', projectId); }
    if (path === 'auth/logout') { projectId = ''; sessionStorage.removeItem('orbit-project'); await showAuth(); return true; }
    await load(true); return true;
  } catch (error) { toast(error.message, true); return false; }
  finally { busy = false; document.body.removeAttribute('aria-busy'); }
}
function heading(title, subtitle, actions = '') {
  return `<div class="page-heading"><div><span class="eyebrow">SEU WORKSPACE DE IA</span><h1>${title}</h1><p>${subtitle}</p></div><div class="heading-actions">${actions}</div></div>`;
}
const createButton = `<button class="button primary" data-action="new">${icon('plus')}Nova demanda</button>`;
function syncButton() { return `<button class="button secondary" data-action="sync" ${state.syncing ? 'disabled' : ''}>${icon('refresh')}${state.syncing ? 'Sincronizando…' : 'Sincronizar'}</button>`; }
function agentCard(role, expanded = false) {
  const active = state.active?.role === role.id;
  const waiting = state.tasks.some(task => task.approval?.role === role.id);
  const completed = state.runs.filter(run => run.role === role.id && run.status === 'completed').length;
  return `<article class="agent-card"><div class="agent-top"><span class="agent-avatar ${role.color}">${role.short}</span><span class="agent-status ${active ? 'running' : waiting ? 'approval' : ''}" aria-label="${active ? 'Trabalhando' : 'Disponível'}"></span></div><h3 class="agent-name">${escape(role.name)}</h3><div class="agent-status-text">${active ? 'Trabalhando agora' : waiting ? 'Aguardando você' : 'Disponível'}</div>${expanded ? `<p>${escape(role.description)}</p>` : ''}<div class="agent-meta"><span>Codex</span><strong>${completed} entrega${completed === 1 ? '' : 's'}</strong></div></article>`;
}
function activityItem(item) { return `<div class="activity-item"><span class="activity-icon">${icon(item.kind === 'success' ? 'check' : item.kind === 'approval' ? 'clock' : 'activity')}</span><div><p>${escape(item.message)}</p><small title="${time(item.at)}">${shortTime(item.at)}</small></div></div>`; }
function needsHuman(task) { return task.status === 'decision' || task.status === 'approval' && state.settings.autonomy === 'manual' && state.runs.find(run => run.id === task.approval?.runId)?.result?.outcome === 'pass'; }
function filteredTasks() { return state.tasks.filter(task => `${task.title} ${task.body} ${task.issue?.number || ''}`.toLowerCase().includes(search.toLowerCase())); }
function taskCard(task) {
  const role = state.roles[task.stage];
  return `<button class="task-card" data-task="${task.id}"><div class="task-labels"><span class="tag ${task.priority}">${priority[task.priority]}</span><span class="task-number">${task.issue ? '#' + task.issue.number : 'Rascunho'}</span></div><h3>${escape(task.title)}</h3><p>${escape((task.body || 'Adicione o contexto e o resultado esperado.').slice(0, 180))}</p><div class="task-card-footer"><span>${task.status === 'blocked' ? 'Precisa de atenção' : role.name}</span><span class="mini-avatar ${role.color}">${role.short}</span></div></button>`;
}
function board() {
  const tasks = filteredTasks();
  const lanes = [
    { name: 'Backlog', statuses: ['backlog'], color: '', icon: 'inbox', empty: 'Ideias começam por aqui.' },
    { name: 'Com o time', statuses: ['running', 'coordinating', 'blocked'], color: 'purple', icon: 'activity', empty: 'Seu time está pronto.' },
    { name: 'Precisa de você', statuses: ['approval', 'decision'], color: 'yellow', icon: 'clock', empty: 'Nenhuma decisão pendente.' },
    { name: 'Entregas', statuses: ['ready', 'done'], color: 'mint', icon: 'checkCircle', empty: 'As próximas conquistas ficam aqui.' }
  ];
  return `<div class="board ${boardMode === 'list' ? 'list' : ''}">${lanes.map(lane => {
    const items = tasks.filter(task => lane.statuses.includes(task.status === 'approval' && !needsHuman(task) ? 'coordinating' : task.status));
    return `<section class="lane"><div class="lane-heading"><span class="lane-dot ${lane.color}"></span>${lane.name}<span class="count">${items.length}</span><button data-action="new" aria-label="Criar demanda">+</button></div>${items.length ? items.map(taskCard).join('') : `<div class="lane-empty">${icon(lane.icon)}<span>${lane.empty}</span></div>`}</section>`;
  }).join('')}</div>`;
}
function overview() {
  const running = state.tasks.filter(task => ['running','coordinating'].includes(task.status)).length;
  const pending = state.tasks.filter(needsHuman);
  const done = state.tasks.filter(task => ['ready', 'done'].includes(task.status)).length;
  const stats = [
    ['Demandas', state.tasks.length, 'Todo o backlog em um lugar', 'layers'],
    ['Em execução', running, 'Um agente por vez, nesta versão', 'activity'],
    ['Aguardando você', pending.length, 'Decisões que liberam o trabalho', 'clock'],
    ['Entregas', done, 'Prontas para entrega ou concluídas', 'checkCircle']
  ];
  return heading('Seu time, em movimento.', 'Da ideia à entrega. Acompanhe o trabalho e decida o próximo passo.', syncButton() + createButton) +
    `<section class="stats" aria-label="Resumo das demandas">${stats.map(([label, value, description, glyph]) => `<article class="stat"><div class="stat-top"><span>${label}</span><span class="stat-symbol">${icon(glyph)}</span></div><div class="stat-line"><strong class="stat-value">${value}</strong>${label === 'Aguardando você' && value ? '<span class="stat-hint">Sua vez</span>' : ''}</div><p class="stat-detail">${description}</p></article>`).join('')}</section>` +
    `<section aria-label="Time de agentes"><div class="section-heading"><h2>Seu time <small>6 agentes · 1 objetivo</small></h2><button class="subtle-link" data-view="team">Conhecer o time ${icon('team')}</button></div><div class="team-grid">${state.roles.map(role => agentCard(role)).join('')}</div></section>` +
    `<div class="workspace-layout"><section class="board-panel"><div class="board-toolbar"><div class="board-title"><h2>Fluxo de trabalho</h2><span>${state.tasks.length}</span></div><div class="board-tools"><div class="search">${icon('search')}<input id="search" aria-label="Buscar demandas" placeholder="Buscar demanda…" value="${escape(search)}"></div><div class="view-toggle" aria-label="Visualização"><button data-mode="board" class="${boardMode === 'board' ? 'selected' : ''}" aria-label="Visualização em quadro">${icon('board')}</button><button data-mode="list" class="${boardMode === 'list' ? 'selected' : ''}" aria-label="Visualização em lista">${icon('list')}</button></div></div></div><div id="board-container">${board()}</div></section><aside class="side-panel"><section class="side-panel-section"><h3>Aguardando você <span>${pending.length}</span></h3>${pending.length ? pending.slice(0, 3).map(task => `<button class="approval-item" data-task="${task.id}"><strong>${escape(task.title)}</strong><span>${escape(state.roles[task.stage].name)} · Ver resultado</span></button>`).join('') : `<div class="approval-empty"><div class="empty-symbol">${icon('checkCircle')}</div><strong>Tudo em dia por aqui.</strong><p>Quando o time precisar de você,<br>as decisões aparecem aqui.</p></div>`}</section><section class="side-panel-section"><h3>Atividade recente</h3>${state.events.length ? state.events.slice(0, 3).map(activityItem).join('') : '<p class="feed-empty">Cada etapa tem uma história.<br>O histórico começa com sua primeira demanda.</p>'}</section></aside></div>` +
    `<section class="onboarding"><span class="onboarding-icon">${icon(state.connection?.connected ? 'rocket' : 'github')}</span><div><h3>${state.connection?.connected ? 'Seu backlog, conectado.' : 'Um backlog. Duas formas de trabalhar.'}</h3><p>${state.connection?.connected ? `Última sincronização: ${state.lastSync ? time(state.lastSync) : 'ainda não realizada'}. GitHub é a fonte das demandas.` : 'Conecte o GitHub para trazer suas issues. Ou comece com um rascunho local.'}</p></div><button class="button secondary small" data-action="${state.connection?.connected ? 'sync' : 'connect-settings'}">${icon(state.connection?.connected ? 'refresh' : 'link')}${state.connection?.connected ? 'Sincronizar' : 'Conectar GitHub'}</button></section>`;
}
function backlog() {
  const tasks = filteredTasks();
  return heading('Espaço para as próximas ideias.', 'Seu conector como fonte. Rascunhos e acompanhamento por aqui.', syncButton() + createButton) +
    `<div class="board-toolbar"><div class="team-live"><span></span>${state.tasks.length} demanda(s) no workspace</div><div class="search">${icon('search')}<input id="search" aria-label="Buscar demandas" placeholder="Buscar demanda…" value="${escape(search)}"></div></div>` +
    (tasks.length ? `<div class="table-wrap"><table><thead><tr><th>Demanda</th><th>Prioridade</th><th>Etapa</th><th>Status</th><th>Origem</th></tr></thead><tbody>${tasks.map(task => `<tr><td><button class="task-title-link" data-task="${task.id}">${escape(task.title)}</button></td><td><span class="tag ${task.priority}">${priority[task.priority]}</span></td><td>${state.roles[task.stage].name}</td><td><span class="status-pill ${task.status}">${statuses[task.status]}</span></td><td>${task.issue ? `<a href="${safeIssueUrl(task.issue)}" target="_blank" rel="noreferrer">#${task.issue.number}</a>` : 'Rascunho local'}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty-state"><h3>${search ? 'Nenhuma demanda encontrada.' : 'O próximo passo começa com uma ideia.'}</h3><p>${search ? 'Experimente buscar por outro termo.' : 'Importe suas issues do GitHub ou crie a primeira demanda do time.'}</p>${createButton}</div>`);
}
function memoryView() {
  const info = state.memory || {};
  return heading('O time aprende. O contexto fica.', 'Decisões e aprendizados persistentes, compartilhados pelas seis especializações.', info.enabled ? `<button class="button primary" data-action="new-memory">${icon('plus')}Guardar memória</button>` : `<button class="button primary" data-action="enable-memory" ${!info.installed ? 'disabled' : ''}>${icon('memory')}Ativar ai-memory</button>`) +
    `<section class="content-card memory-banner"><div><h2>${info.connected ? 'ai-memory conectado' : info.installed ? 'ai-memory instalado' : 'Memória não instalada'}</h2><p>${escape(info.message || 'Ative para começar.')}</p><code>${escape(info.directory || '')}</code></div><span class="status-pill">${info.enabled ? 'Persistente · OneDrive' : 'Configuração local'}</span></section><div class="board-toolbar memory-toolbar"><div class="team-live"><span></span>Somente resultados aprovados viram memória automaticamente.</div><div class="search">${icon('search')}<input id="memory-search" aria-label="Pesquisar memória" placeholder="Pesquisar memória…"></div></div><div id="memory-pages"><div class="empty-state"><h3>${info.enabled ? 'Consultando a memória…' : 'Uma memória compartilhada para o time.'}</h3><p>As notas são arquivos Markdown versionados. Memória é contexto; suas aprovações continuam sendo a autorização.</p></div></div>`;
}
let memoryRequest = 0;
async function refreshMemory(query = '') {
  const request = ++memoryRequest;
  if (!state.settings.memoryEnabled) { return; }
  try {
    const response = await apiFetch('/api/memory?q=' + encodeURIComponent(query));
    const result = await response.json();
    if (!response.ok) { throw new Error(result.error); }
    if (request !== memoryRequest || view !== 'memory') { return; }
    document.querySelector('#memory-pages').innerHTML = result.pages.length ? `<div class="memory-grid">${result.pages.map(page => `<button class="content-card memory-note" data-memory-path="${escape(page.path)}"><span class="tag">${escape(page.kind || page.frontmatter?.kind || 'Memória')}</span><h3>${escape(page.title || page.frontmatter?.title || page.path)}</h3><p>${escape(page.snippet || page.summary || page.path)}</p><small>Ver conteúdo</small></button>`).join('')}</div>` : '<div class="empty-state"><h3>Nenhuma memória encontrada.</h3><p>Guarde uma decisão ou aprove a primeira entrega do time.</p></div>';
  } catch (error) { if (view === 'memory') { document.querySelector('#memory-pages').innerHTML = `<div class="detail-info warning">${escape(error.message)}</div>`; } }
}
function newMemory() {
  const dialog = document.createElement('dialog'); dialog.className = 'modal'; dialog.id = 'memory-dialog'; dialog.setAttribute('aria-labelledby', 'memory-title');
  dialog.innerHTML = `<form id="memory-form"><div class="modal-heading"><span class="eyebrow">CONHECIMENTO DO TIME</span><button type="button" class="icon-button" data-close="memory-dialog" aria-label="Fechar">×</button></div><h2 id="memory-title">Guardar um aprendizado.</h2><p>Registre uma decisão ou regra que os agentes devem conhecer. Não inclua senhas ou dados de clientes.</p><label for="note-title">Título</label><input id="note-title" name="title" maxlength="200" required><label for="note-kind">Tipo</label><select id="note-kind" name="kind"><option value="decision">Decisão</option><option value="rule">Regra</option><option value="fact">Fato</option><option value="gotcha">Aprendizado</option></select><label for="note-content">Conteúdo</label><textarea id="note-content" name="content" rows="7" maxlength="30000" required></textarea><div class="modal-actions"><button type="button" class="button secondary" data-close="memory-dialog">Cancelar</button><button class="button primary" type="submit">Salvar na memória</button></div></form>`;
  dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal();
}
async function boot() {
  const response = await fetch('/api/auth/status');
  const status = await response.json();
  if (!status.user) { await showAuth(status); } else { await load(true); }
  const socialResult = new URLSearchParams(location.search).get('social');
  if (socialResult) { history.replaceState(null,'',location.pathname); toast(socialResult === 'error' ? 'Login social não concluído. Confira a configuração, use o mesmo navegador e vincule primeiro sua conta existente.' : socialResult === 'linked' ? 'Conta social vinculada. Seus dados do Orbit foram preservados.' : 'Você entrou com sua conta social.',socialResult === 'error'); }
}
async function showAuth(status) {
  if (document.querySelector('#auth-dialog')) { return; }
  ++loadVersion;
  status ||= await (await fetch('/api/auth/status')).json();
  state = null; main.innerHTML = ''; previousState = '';
  resetAssistant();
  if (supportController) { supportController.destroy(); supportController = null; }
  if (notificationsController) { notificationsController.destroy(); notificationsController = null; }
  if (specialistsController) { specialistsController.destroy(); specialistsController = null; }
  personalData = { tasks: [], folders: [] }; selected = null;
  for (const dialog of document.querySelectorAll('dialog[open]')) { dialog.close(); }
  document.querySelector('#task-detail').innerHTML = ''; document.querySelector('#create-form').reset();
  projectId = ''; sessionStorage.removeItem('orbit-project');
  document.querySelector('#project-select').innerHTML = '<option>Meu workspace</option>';
  const dialog = document.createElement('dialog'); dialog.id = 'auth-dialog'; dialog.className = 'modal auth-modal';
  dialog.setAttribute('aria-labelledby', 'auth-title');
  dialog.innerHTML = `<form id="auth-form" data-setup="${status.setupRequired}"><span class="eyebrow">ORBIT · SEU WORKSPACE DE IA</span><h2 id="auth-title">${status.setupRequired ? 'Seu espaço começa aqui.' : 'Bom ter você por aqui.'}</h2><p>${status.setupRequired ? 'Crie o primeiro administrador. Suas tarefas são privadas; você escolhe o que compartilhar.' : 'Entre para acessar seus projetos e suas tarefas.'}</p>${status.setupRequired ? '<label for="auth-name">Seu nome</label><input id="auth-name" name="displayName" autocomplete="name" required maxlength="80">' : ''}<label for="auth-user">Usuário</label><input id="auth-user" name="username" autocomplete="username" required pattern="[a-zA-Z0-9_.-]{3,60}" maxlength="60"><label for="auth-password">Senha</label><input id="auth-password" type="password" name="password" autocomplete="${status.setupRequired ? 'new-password' : 'current-password'}" required minlength="${status.setupRequired ? '10' : '1'}" maxlength="200"><p id="auth-error" class="form-error" role="alert"></p><div class="modal-actions"><button class="button primary" type="submit">${status.setupRequired ? 'Criar meu workspace' : 'Entrar no gestor'}</button></div><p class="form-note">Login do gestor. As conexões GitHub e Azure ficam separadas.</p></form>`;
  dialog.addEventListener('cancel', event => event.preventDefault());
  document.body.append(dialog); dialog.showModal();
  if (!status.setupRequired) { const socialBox=document.createElement('div'); socialBox.className='social-login-box'; dialog.append(socialBox); void mountSocialLogin(socialBox,{apiFetch,escape,toast,intent:'login'}); }
}
function projectForm() {
  const dialog = document.createElement('dialog'); dialog.id = 'project-dialog'; dialog.className = 'modal'; dialog.setAttribute('aria-labelledby', 'project-title');
  dialog.innerHTML = `<form id="project-form"><div class="modal-heading"><span class="eyebrow">UM NOVO CONTEXTO PARA O TIME</span><button type="button" class="icon-button" data-close="project-dialog" aria-label="Fechar">×</button></div><h2 id="project-title">Criar projeto.</h2><label for="project-name">Nome do projeto</label><input id="project-name" name="name" required maxlength="80" placeholder="Ex.: Meu produto"><label for="project-path">Checkout local</label><input id="project-path" name="projectPath" required placeholder="C:\Projetos\Fontes\MeuProjeto"><label for="project-connector">Conector de backlog</label><select id="project-connector" name="connector"><option value="github">GitHub Issues</option><option value="azure-devops">Azure DevOps / Boards</option></select><section id="github-fields"><label for="project-repository">Repositório GitHub</label><input id="project-repository" name="repository" required placeholder="proprietário/repositório"></section><section id="azure-fields" hidden><label for="azure-org">Organização Azure</label><input id="azure-org" name="azureOrganization" placeholder="minha-organizacao"><label for="azure-project">Projeto Azure</label><input id="azure-project" name="azureProject" placeholder="MeuProjeto"><label for="azure-type">Tipo de work item para criação</label><input id="azure-type" name="azureWorkItemType" value="Task"></section><label class="checkbox-label"><input type="checkbox" name="shared">Compartilhar este projeto com os usuários do gestor</label><p class="form-note">Cada projeto tem seu backlog, configurações, memória e execuções. Compartilhar concede acesso a esses dados.</p><div class="modal-actions"><button type="button" class="button secondary" data-close="project-dialog">Cancelar</button><button class="button primary" type="submit">Criar projeto</button></div></form>`;
  dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal();
}
function projectsView() {
  return heading('Cada projeto, seu próprio contexto.', 'Conector, código, backlog e memória separados para o seu time.', `<button class="button primary" data-action="new-project">${icon('plus')}Criar projeto</button>`) +
    `<div class="project-grid">${state.projects.map(project => `<article class="content-card project-card"><span class="project-card-avatar">${escape(project.name.slice(0, 1))}</span><span class="tag">${project.shared ? 'Compartilhado' : 'Privado'}</span><h2>${escape(project.name)}</h2><p>${project.connector === 'azure-devops' ? 'Azure DevOps / Azure Boards' : 'GitHub Issues'}</p><code>${escape(project.projectPath)}</code><p class="form-note">${escape(project.connector === 'github' ? project.repository : `${project.azureOrganization} / ${project.azureProject}`)}</p><button class="button ${project.id === projectId ? 'secondary' : 'primary'}" data-select-project="${project.id}">${project.id === projectId ? 'Projeto atual' : 'Abrir projeto'}</button></article>`).join('') || '<div class="empty-state"><h3>Seu primeiro projeto está por vir.</h3><p>Escolha um conector e dê um contexto ao time.</p></div>'}</div>`;
}
async function selectProject(id) {
  if (busy) { return; }
  projectId = id; sessionStorage.setItem('orbit-project', id); selected = null; chatTaskId = '';
  const drawer = document.querySelector('#task-dialog'); if (drawer.open) { drawer.close(); }
  previousState = ''; search = ''; view = 'overview'; await load(true);
}
function settingsView() {
  const azure = state.settings.connector === 'azure-devops';
  const connection = state.connection || {};
  return heading('Seu espaço de controle.', 'Projetos e integrações independentes do login do gestor.', `<button class="button secondary" data-action="logout">Sair do gestor</button>`) + accountSettingsView() + providerSettingsView() + deliverySettingsView() +
    `<div class="settings-grid"><section class="content-card"><h2>${providerName()}</h2>${azure && state.user.admin ? azureSetupView() : ''}<p>${escape(connection.message || 'Crie ou selecione um projeto.')}</p>${azure ? '<p>A conexão tenta a conta Azure CLI e as credenciais Git existentes, sem abrir login automático. Também aceita AZURE_DEVOPS_EXT_PAT no ambiente do servidor.</p><code class="command">az login</code><p>O acesso aos work items precisa de permissão própria. O login do GitHub não concede acesso ao Azure.</p>' : '<code class="command">gh auth login</code><p>Autentique o GitHub CLI na conta que executa o servidor. As credenciais não são solicitadas nesta tela.</p>'}<button class="button primary" data-action="connect" ${state.noProject ? 'disabled' : ''}>Verificar conexão</button><button class="button secondary" data-action="sync" ${state.noProject ? 'disabled' : ''}>Sincronizar backlog</button><p class="form-note">O conector mantém título e descrição. Etapas de agentes e aprovações pertencem ao gestor.</p></section><section class="content-card"><h2>${escape(state.settings.projectName)}</h2>${state.noProject ? '<p>Crie um projeto para configurar o time.</p>' : `<form id="settings-form">${azure ? `<p>Organização: ${escape(state.settings.azureOrganization)}<br>Projeto Azure: ${escape(state.settings.azureProject)}</p>` : `<label for="repository">Repositório GitHub</label><input id="repository" name="repository" required value="${escape(state.settings.repository)}">`}<label for="projectPath">Checkout local</label><input id="projectPath" name="projectPath" required value="${escape(state.settings.projectPath)}"><label class="checkbox-label"><input name="shared" type="checkbox" ${state.projects.find(project => project.id === projectId)?.shared ? 'checked' : ''}>Compartilhar com os usuários do gestor</label><button class="button secondary" type="submit">Salvar projeto</button></form>`}<button class="button text" data-view="projects">Ver todos os projetos</button></section><section class="content-card"><h2>Memória e autonomia</h2><p>Os seis agentes consultam a memória do projeto atual. Resultados aprovados ficam persistidos no OneDrive. Apenas o desenvolvedor escreve no worktree da demanda.</p><p>Uma execução por vez. Produção, push, PR e merge não são executados automaticamente nesta versão.</p><button class="button secondary" data-action="pause" ${state.noProject ? 'disabled' : ''}>${state.settings.paused ? 'Retomar time' : 'Pausar time'}</button><button class="button text" data-view="memory">Abrir memória</button></section><section class="content-card"><h2>Seus dados no OneDrive</h2><p>Tarefas, pastas e contas são guardadas em SQLite local. Cada usuário só recebe suas tarefas privadas e as pastas compartilhadas. Um único servidor deve escrever nesta pasta.</p>${state.user.admin ? '<button class="button secondary" data-action="backup">Gerar backup com data</button><p class="form-note">O backup administrativo inclui contas e tarefas de todos os usuários. Guarde-o com acesso restrito.</p>' : '<p class="form-note">Solicite um backup ao administrador do gestor.</p>'}</section>${state.user.admin ? `<section class="content-card"><h2>Adicionar pessoa ao gestor</h2><p>O novo usuário começa com seu espaço privado e vê projetos/pastas compartilhados.</p><form id="user-form"><label for="user-name">Nome</label><input id="user-name" name="displayName" required maxlength="80"><label for="user-login">Usuário</label><input id="user-login" name="username" required pattern="[a-zA-Z0-9_.-]{3,60}" autocomplete="off"><label for="user-password">Senha inicial (mínimo 10 caracteres)</label><input id="user-password" name="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password"><button class="button primary" type="submit">Criar usuário</button></form></section>` : ''}</div>`;
}
function accountSettingsView() {
  return `<section class="content-card account-card"><h2>Minha conta</h2><p>Usuário: <strong>${escape(state.user.username)}</strong></p><div id="account-social">Carregando opções de login…</div><details class="account-local"><summary>Alterar senha local</summary><form id="password-change-form"><h3>Alterar senha</h3><label for="current-password">Senha atual</label><input id="current-password" name="currentPassword" type="password" autocomplete="current-password" required maxlength="200"><label for="new-password">Nova senha</label><input id="new-password" name="newPassword" type="password" autocomplete="new-password" required minlength="10" maxlength="200"><label for="confirm-password">Confirmar nova senha</label><input id="confirm-password" name="confirmPassword" type="password" autocomplete="new-password" required minlength="10" maxlength="200"><p class="form-note">Use de 10 a 200 caracteres. As outras sessões serão encerradas; este navegador continuará conectado.</p><p class="form-error" role="alert" data-password-error></p><button class="button primary" type="submit">Alterar senha</button></form></details></section>`;
}
function deliverySettingsView() {
  if (state.noProject) return '';
  const owner=state.projects.find(project=>project.id===state.projectId)?.ownerId===state.user.id;
  return `<section class="content-card account-card"><h2>Entrega do projeto</h2><form id="delivery-settings-form"><label class="checkbox-label"><input type="checkbox" name="enabled" ${state.settings.autoIntegrate ? 'checked' : ''} ${owner ? '' : 'disabled'}>Fazer merge e push quando a demanda estiver concluída</label><label>Branch de destino<input name="targetBranch" required maxlength="100" value="${escape(state.settings.targetBranch || 'main')}" ${owner ? '' : 'disabled'}></label><p class="form-note">Exige Desenvolvimento, Review, QA e Deploy aprovados no mesmo commit. O merge é validado antes do push; conflitos interrompem a integração. A validação automática está disponível inicialmente para o Orbit. A instalação em execução é atualizada separadamente.</p><button class="button secondary" type="submit" ${owner ? '' : 'disabled'}>Salvar entrega</button></form></section>`;
}
function deliveryInfo(task) {
  if (!task.delivery && !task.deliveryHold) return '';
  return `<div class="detail-info"><strong>Integração Git</strong><p>${task.delivery?.status === 'pushed' ? 'Merge e push concluídos na branch de destino.' : task.deliveryHold ? 'Integração interrompida. Confira conflitos, revisão e testes antes de retomar.' : 'Integração em preparação.'}</p>${task.delivery?.mergedSha ? `<code>${escape(task.delivery.mergedSha)}</code>` : ''}${task.deliveryHold && state.settings.autoIntegrate && state.projects.find(project=>project.id===state.projectId)?.ownerId===state.user.id ? '<button class="button secondary" data-task-action="delivery-retry">Retomar integração e validar</button>' : ''}</div>`;
}
function providerSettingsView() {
  const disabled = state.noProject || state.projects.find(project => project.id === projectId)?.ownerId !== state.user.id;
  return `<section class="content-card provider-settings"><h2>Provedor de IA</h2><p>Configure a IA das conversas e da coordenação para o projeto <strong>${escape(state.settings.projectName)}</strong>.</p><label for="settings-chat-provider">Provedor das conversas</label><select id="settings-chat-provider" ${disabled ? 'disabled' : ''}><option value="codex" ${state.settings.chatProvider !== 'claude' ? 'selected' : ''}>OpenAI · Codex CLI</option><option value="claude" ${state.settings.chatProvider === 'claude' ? 'selected' : ''}>Anthropic · Claude Code CLI</option></select><p class="form-note">A escolha é salva automaticamente por projeto. A CLI escolhida deve estar instalada e autenticada na máquina que executa o Orbit. Não há configuração por chave de API nesta versão.</p><p class="form-note">Os seis agentes do fluxo de desenvolvimento usam Codex CLI. Esta escolha altera a coordenadora e as conversas com especialistas.</p>${disabled ? '<p class="form-note">Crie um projeto ou peça ao proprietário para alterar o provedor.</p>' : ''}</section>`;
}
function azureSetupView() {
  return `<section class="azure-setup"><h3>Conectar em poucos passos</h3><p id="azure-tool-status">Verificando o Azure CLI…</p><label class="checkbox-label"><input id="azure-install-confirm" type="checkbox">Autorizo instalar o pacote oficial Microsoft.AzureCLI pelo winget, aceitando os termos do pacote e da fonte.</label><div class="detail-actions"><button class="button secondary small" data-action="install-azure">Instalar Azure CLI</button><button class="button secondary small" data-action="login-azure">Conectar conta Azure</button><button class="button text small" data-action="check-azure">Verificar instalação</button></div><p class="form-note">A instalação pode pedir autorização do Windows. O login por código é concluído por você no navegador.</p><a href="https://learn.microsoft.com/cli/azure/install-azure-cli-windows" target="_blank" rel="noreferrer">Instalador e documentação oficiais</a><pre id="azure-tool-log" class="log azure-log" hidden></pre><a id="azure-device-login" href="https://microsoft.com/devicelogin" target="_blank" rel="noreferrer" hidden>Abrir login Microsoft por código</a></section>`;
}
async function refreshAzureStatus() {
  if (view !== 'settings' || state?.settings.connector !== 'azure-devops' || !state.user.admin) { return; }
  try {
    const response = await apiFetch('/api/system/azure'); const result = await response.json();
    if (!response.ok) { throw new Error(result.error); }
    const target = document.querySelector('#azure-tool-status'); if (!target) { return; }
    azureJobRunning = result.job?.status === 'running';
    target.textContent = result.azureInstalled ? 'Azure CLI instalado. Agora conecte a conta e verifique o acesso ao Boards.' : result.wingetAvailable ? 'Azure CLI não instalado. A instalação automática está disponível.' : 'Azure CLI e winget não foram encontrados. Use o instalador oficial.';
    const log = document.querySelector('#azure-tool-log'); log.hidden = !result.job; log.textContent = result.job ? `${result.job.kind === 'install' ? 'Instalação' : 'Login'} · ${result.job.status}\n\n${result.job.log || 'Aguardando a ferramenta…'}` : '';
    document.querySelector('#azure-device-login').hidden = result.job?.kind !== 'login' || !azureJobRunning;
    for (const button of document.querySelectorAll('[data-action="install-azure"],[data-action="login-azure"]')) { button.disabled = azureJobRunning; }
  } catch (error) { const target = document.querySelector('#azure-tool-status'); if (target) { target.textContent = error.message; } }
}
function personalView() {
  return heading('Um lugar para o que importa.', 'Sua agenda pessoal e as tarefas que você compartilha com o time.', `<button class="button secondary" data-action="new-folder">${icon('layers')}Nova pasta</button><button class="button primary" data-action="new-personal">${icon('plus')}Nova tarefa</button>`) +
    `<form id="quick-task-form" class="quick-task-bar"><span class="quick-plus">${icon('plus')}</span><label class="sr-only" for="quick-task-title">Adicionar uma tarefa</label><input id="quick-task-title" name="title" required maxlength="200" autocomplete="off" placeholder="Adicionar uma tarefa e pressionar Enter"><button class="button text small" type="button" data-action="quick-labels">Labels</button><input id="quick-task-labels" name="labels" placeholder="Cliente: ACME, financeiro" aria-label="Labels separadas por vírgula" hidden><label class="quick-date" title="Data da tarefa">${icon('clock')}<span class="sr-only">Data da tarefa</span><input name="dueDate" type="date" aria-label="Data da tarefa"></label><button type="submit" class="button primary">Adicionar</button></form><p class="quick-task-hint">Só o título é suficiente. Detalhes podem ficar para depois.</p><div class="personal-toolbar"><label class="sr-only" for="folder-filter">Filtrar pasta</label><select id="folder-filter"><option value="all">Todas as minhas pastas</option><option value="private">Sem pasta · privadas</option>${personalData.folders.map(folder => `<option value="${folder.id}" ${personalFilter === folder.id ? 'selected' : ''}>${escape(folder.name)}${folder.shared ? ' · Compartilhada' : ' · Privada'}</option>`).join('')}</select><label class="sr-only" for="label-filter">Filtrar por label</label><select id="label-filter"><option value="">Todas as labels</option></select><button class="button ${onlyImportant ? 'primary' : 'secondary'}" data-action="important-filter">★ Importantes</button><label class="checkbox-label"><input id="show-completed" type="checkbox" ${showCompleted ? 'checked' : ''}>Mostrar concluídas</label></div><div id="personal-list"><div class="empty-state"><p>Carregando suas tarefas…</p></div></div>`;
}
async function refreshPersonal() {
  const userId = state?.user?.id;
  if (!userId) { return; }
  const requestId = (refreshPersonal.requestId || 0) + 1;
  refreshPersonal.requestId = requestId;
  const isCurrent = () => state?.user?.id === userId && refreshPersonal.requestId === requestId;
  try {
    const response = await apiFetch('/api/personal'); const data = await response.json();
    if (!isCurrent()) { return; }
    if (!response.ok) { throw new Error(data.error); }
    personalData = data;
    if (view !== 'personal' || document.querySelector('.inline-task-form')) { return; }
    const filter = document.querySelector('#folder-filter');
    const labelSelect = document.querySelector('#label-filter');
    if (!filter || !labelSelect) { return; }
    filter.innerHTML = `<option value="all">Todas as minhas pastas</option><option value="private">Sem pasta · privadas</option>${data.folders.map(folder => `<option value="${folder.id}">${escape(folder.name)} · ${folder.shared ? 'Compartilhada' : 'Privada'}</option>`).join('')}`;
    filter.value = personalFilter;
    const labels = [...new Set(data.tasks.flatMap(task => task.labels || []))].sort((a,b) => a.localeCompare(b,'pt-BR'));
    labelSelect.innerHTML = '<option value="">Todas as labels</option>' + labels.map(label => '<option value="' + escape(label) + '">' + escape(label) + '</option>').join('');
    labelSelect.value = labelFilter; renderPersonalList();
  } catch (error) { if (isCurrent() && view === 'personal') { toast(error.message, true); } }
}
function renderPersonalList() {
  // A cor pertence ao nome, independentemente da ordem, filtro ou tarefa.
  const labelColor = label => {
    const normalized = label.normalize('NFKC').trim().toLocaleLowerCase('pt-BR');
    let hash = 2166136261;
    for (const character of normalized) { hash = Math.imul(hash ^ character.codePointAt(0), 16777619) >>> 0; }
    return hash % 12;
  };
  const tasks = personalData.tasks.filter(task => (showCompleted || task.status !== 'done') && (!onlyImportant || task.important) && (!labelFilter || (task.labels || []).some(label => label.toLocaleLowerCase('pt-BR') === labelFilter.toLocaleLowerCase('pt-BR'))) && (personalFilter === 'all' || (personalFilter === 'private' ? !task.folderId : task.folderId === personalFilter)));
  const target = document.querySelector('#personal-list'); if (!target) { return; }
  target.innerHTML = tasks.length ? `<div class="personal-items">${tasks.map(task => `<article data-personal-row="${task.id}" class="personal-item ${task.status === 'done' ? 'completed' : ''}"><button class="task-checkbox ${task.status === 'done' ? 'checked' : ''}" data-personal-toggle="${task.id}" aria-label="${task.status === 'done' ? 'Reabrir' : 'Concluir'} tarefa ${escape(task.title)}">${task.status === 'done' ? icon('check') : ''}</button><button class="personal-content" data-personal-edit="${task.id}"><strong>${escape(task.title)}</strong><span>${task.dueDate ? `<time datetime="${task.dueDate}">${task.dueDate.split('-').reverse().join('/')}</time> · ` : ''}${escape(task.folderName || 'Privada, sem pasta')}${task.shared ? ` · Compartilhada · ${escape(task.ownerName)}` : ''}${task.projectId ? ` · ${escape(state.projects.find(project => project.id === task.projectId)?.name || 'Projeto vinculado')}` : ''}</span><span class="task-label-chips">${(task.labels || []).map(label => `<span class="tag task-label label-color-${labelColor(label)}" title="${escape(label)}">${escape(label)}</span>`).join('')}</span></button><button class="icon-button" data-personal-details="${task.id}" aria-label="Abrir detalhes da tarefa">${icon('list')}</button>${task.priority !== 'normal' ? `<span class="tag ${task.priority}">${priority[task.priority]}</span>` : ''}<button class="star-button ${task.important ? 'important' : ''}" data-personal-star="${task.id}" aria-label="${task.important ? 'Desmarcar' : 'Marcar'} como importante">${task.important ? '★' : '☆'}</button></article>`).join('')}</div>` : '<div class="empty-state"><h3>Espaço para organizar seu dia.</h3><p>Adicione uma tarefa, marque o que é importante e escolha com quem compartilhar.</p></div>';
}
function inlinePersonalEdit(id) {
  const task = personalData.tasks.find(task => task.id === id);
  const row = document.querySelector(`[data-personal-row="${id}"]`);
  if (!task || !row) { return; }
  const editingUserId = state?.user?.id;
  if (row.querySelector('.inline-task-form')) { return; }
  const content = row.querySelector('.personal-content');
  if (!content) { return; }
  const metadata = [...content.children].filter(child => child.tagName !== 'STRONG').map(child => child.outerHTML).join('');
  const form = document.createElement('form');
  form.className = 'inline-task-form personal-content'; form.dataset.id = id;
  form.innerHTML = `<label class="sr-only" for="inline-title-${id}">Editar título da tarefa</label><input id="inline-title-${id}" name="title" class="inline-task-title" required maxlength="200" autocomplete="off" value="${escape(task.title)}" aria-describedby="inline-help-${id}"><span class="sr-only" id="inline-help-${id}">Enter salva. Escape cancela. Sair do campo salva as alterações.</span>${metadata}`;
  content.replaceWith(form); row.classList.add('is-editing');
  const input = form.querySelector('input');
  let saving = false;
  let settled = false;
  let savePromise = null;
  function restore(focus = false) {
    settled = true; form.replaceWith(content); row.classList.remove('is-editing');
    if (focus) { content.focus(); }
  }
  async function save() {
    if (saving) { return savePromise; }
    if (settled || !form.isConnected) { return true; }
    const title = input.value.trim();
    if (!title) {
      input.setAttribute('aria-invalid', 'true');
      input.setCustomValidity('Informe o título da tarefa.'); input.reportValidity(); input.focus();
      return false;
    }
    if (title === task.title) { restore(); return true; }
    if (busy) { input.focus(); toast('Aguarde a operação atual e pressione Enter para salvar.'); return false; }
    saving = true; input.readOnly = true; form.setAttribute('aria-busy', 'true');
    savePromise = (async () => {
      const success = await action('personal/tasks/' + id, { title });
      if (success) {
        saving = false;
        const titleNode = content.querySelector('strong');
        if (titleNode) { titleNode.textContent = title; }
        restore();
        await refreshPersonal();
      }
      else { saving = false; input.readOnly = false; form.removeAttribute('aria-busy'); input.focus(); }
      return success;
    })();
    return savePromise;
  }
  form.addEventListener('submit', event => { event.preventDefault(); event.stopPropagation(); void save(); });
  input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); input.setCustomValidity(''); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!saving) { restore(true); } }
  });
  input.addEventListener('blur', () => { void save(); });
  row.addEventListener('click', event => {
    if (!form.isConnected && !saving) { return; }
    const button = event.target.closest('button');
    const attribute = ['data-personal-toggle', 'data-personal-star', 'data-personal-details'].find(name => button?.hasAttribute(name));
    if (!attribute) { return; }
    event.preventDefault(); event.stopPropagation();
    void save().then(success => {
      if (success && state?.user?.id === editingUserId) { document.querySelector(`[${attribute}="${id}"]`)?.click(); }
    });
  }, { capture: true });
  input.focus(); input.select();
}
function personalForm(id) {
  const task = personalData.tasks.find(task => task.id === id) || {};
  const dialog = document.createElement('dialog'); dialog.id = 'personal-dialog'; dialog.className = 'modal'; dialog.setAttribute('aria-labelledby', 'personal-title');
  dialog.innerHTML = `<form id="personal-form" data-id="${task.id || ''}"><div class="modal-heading"><span class="eyebrow">SEU DIA, MAIS CLARO</span><button type="button" class="icon-button" data-close="personal-dialog" aria-label="Fechar">×</button></div><h2 id="personal-title">${task.id ? 'Editar tarefa.' : 'Uma nova tarefa.'}</h2><label for="personal-name">Título</label><input id="personal-name" name="title" required maxlength="200" value="${escape(task.title || '')}"><label for="personal-notes">Anotações</label><textarea id="personal-notes" name="notes" rows="4">${escape(task.notes || '')}</textarea><label for="personal-labels">Labels (separadas por vírgula)</label><input id="personal-labels" name="labels" value="${escape((task.labels || []).join(', '))}" placeholder="Cliente: ACME, financeiro"><div class="form-columns"><div><label for="personal-date">Data</label><input id="personal-date" name="dueDate" type="date" value="${task.dueDate || ''}"></div><div><label for="personal-priority">Prioridade</label><select id="personal-priority" name="priority">${Object.entries(priority).map(([key, label]) => `<option value="${key}" ${task.priority === key ? 'selected' : ''}>${label}</option>`).join('')}</select></div></div><label for="personal-folder">Pasta e acesso</label><select id="personal-folder" name="folderId"><option value="">Privada · só eu</option>${personalData.folders.map(folder => `<option value="${folder.id}" ${task.folderId === folder.id ? 'selected' : ''}>${escape(folder.name)} · ${folder.shared ? 'Todos do gestor' : 'Só eu'}</option>`).join('')}</select><label for="personal-project">Projeto vinculado (opcional)</label><select id="personal-project" name="projectId"><option value="">Sem projeto</option>${state.projects.map(project => `<option value="${project.id}" ${task.projectId === project.id ? 'selected' : ''}>${escape(project.name)}</option>`).join('')}</select><label class="checkbox-label"><input type="checkbox" name="important" ${task.important ? 'checked' : ''}>Marcar como importante</label><div class="modal-actions"><button type="button" class="button secondary" data-close="personal-dialog">Cancelar</button><button class="button primary" type="submit">Salvar tarefa</button></div></form>`;
  dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal();
}
function folderForm() {
  const dialog = document.createElement('dialog'); dialog.id = 'folder-dialog'; dialog.className = 'modal'; dialog.setAttribute('aria-labelledby', 'folder-title');
  dialog.innerHTML = '<form id="folder-form"><div class="modal-heading"><span class="eyebrow">ORGANIZAÇÃO DO TIME</span><button type="button" class="icon-button" data-close="folder-dialog" aria-label="Fechar">×</button></div><h2 id="folder-title">Criar pasta.</h2><label for="folder-name">Nome</label><input id="folder-name" name="name" required maxlength="100"><label class="checkbox-label"><input name="shared" type="checkbox">Compartilhar com todos os usuários deste gestor</label><p class="form-note">Se não marcar, a pasta e suas tarefas ficam visíveis apenas para você.</p><div class="modal-actions"><button class="button primary" type="submit">Criar pasta</button></div></form>';
  dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal();
}
function chatRoleOptions(current) {
  return [{ id: 'coordinator', name: 'Orbit IA · Coordenadora' }, ...state.roles.map(role => ({ ...role, name: role.name + ' · Consulta' }))].map(role => `<option value="${role.id}" ${current === role.id ? 'selected' : ''}>${escape(role.name)}</option>`).join('');
}
function assistantIcon() {
  return '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 5v4M7 15H4v6h3m18-6h3v6h-3"/><circle cx="16" cy="4" r="1.5"/><rect x="7" y="9" width="18" height="17" rx="6"/><circle cx="12" cy="16" r="1" fill="currentColor"/><circle cx="20" cy="16" r="1" fill="currentColor"/><path d="M12 21c2.5 2 5.5 2 8 0"/></svg>';
}
function chatPanel() {
  return `<div class="orbit-assistant-resize" role="separator" aria-orientation="vertical" aria-label="Ajustar largura do chat Orbit IA" title="Arraste para ajustar a largura. Use as setas para ajustar pelo teclado; duplo clique restaura." tabindex="0"></div><header class="orbit-assistant-header"><span class="orbit-bot">${assistantIcon()}</span><div><h2 id="orbit-assistant-title">Orbit IA</h2><p>Sua parceira no projeto</p></div><button type="button" class="icon-button" data-action="assistant-close" aria-label="Recolher Orbit IA">×</button></header><div class="orbit-assistant-context"><label for="assistant-project">Projeto</label><select id="assistant-project"></select><div class="orbit-assistant-selects"><div><label for="chat-card">Contexto</label><select id="chat-card"></select></div><div><label for="project-chat-role">Conversar com</label><select id="project-chat-role"></select></div></div><p id="assistant-context-summary"></p><details><summary>Provedor da conversa</summary><label class="sr-only" for="chat-provider">Provedor</label><select id="chat-provider"><option value="codex">OpenAI · Codex CLI</option><option value="claude">Anthropic · Claude Code CLI</option></select></details></div><div id="project-chat-messages" class="chat-messages" role="log" aria-label="Conversa privada com Orbit IA" aria-live="polite" aria-relevant="additions text"></div><div class="orbit-assistant-compose"><p id="project-chat-status" role="status">Pronto para conversar.</p><form id="project-chat-form" class="chat-form"><label class="sr-only" for="project-chat-message">Mensagem para Orbit IA</label><textarea id="project-chat-message" name="message" required maxlength="12000" rows="3" placeholder="O que vamos resolver agora?"></textarea><div><span>Enter envia · Shift + Enter quebra linha</span><button class="button primary" type="submit">Enviar ${icon('chevron')}</button></div></form><p id="assistant-role-note"></p></div>`;
}
function chatView() {
  return heading('A Orbit IA está ao seu lado.', 'Converse enquanto acompanha o projeto, suas tarefas ou o board.', '<button class="button primary" data-action="assistant-open">Abrir Orbit IA</button>') + `<section class="content-card orbit-assistant-welcome"><span class="orbit-bot">${assistantIcon()}</span><h2>Uma conversa. Todo o contexto.</h2><p>Escolha o projeto e converse sobre o board completo ou uma demanda. A coordenadora organiza o trabalho e pode consultar os seis especialistas do time.</p><p>Sua conversa é privada e continua no painel ao navegar pelas telas.</p>${state.noProject ? '<button class="button secondary" data-action="new-project">Criar projeto</button>' : ''}</section>`;
}
function rememberAssistantDraft() {
  const input = document.querySelector('#project-chat-message');
  if (input && assistantScope) { assistantDrafts.set(assistantScope, input.value); }
}
function resetAssistant() {
  assistantVersion++; assistantRequest++; assistantSendVersion++; assistantScope = ''; assistantUserId = ''; assistantSending = false; assistantBusy = false;
  assistantDrafts.clear(); chatTaskId = ''; chatAgentRole = 'coordinator';
  const panel = document.querySelector('#orbit-assistant');
  if (panel) { panel.innerHTML = ''; panel.hidden = true; }
  const launcher = document.querySelector('#orbit-assistant-launcher'); if (launcher) { launcher.hidden = true; }
  applyAssistantLayout();
}
function applyAssistantLayout() {
  const panel = document.querySelector('#orbit-assistant');
  const available = Boolean(state?.user);
  const open = assistantOpen && available;
  const mobile = !window.matchMedia('(min-width: 1200px)').matches;
  if (!panel) { return; }
  panel.hidden = !open;
  panel.setAttribute('role', mobile ? 'dialog' : 'complementary');
  if (open && mobile) { panel.setAttribute('aria-modal', 'true'); } else { panel.removeAttribute('aria-modal'); }
  const launcher = document.querySelector('#orbit-assistant-launcher');
  launcher.hidden = !available || open; launcher.setAttribute('aria-expanded', String(open));
  document.querySelector('#orbit-assistant-backdrop').hidden = !open || !mobile;
  document.body.classList.toggle('orbit-assistant-open', open);
  document.body.classList.toggle('orbit-assistant-modal', open && mobile);
  for (const region of document.querySelectorAll('.shell, .sidebar')) { region.inert = open && mobile; }
}
function openAssistant(taskId) {
  if (!state?.user) { return; }
  assistantReturnFocus = document.activeElement;
  if (taskId !== undefined && taskId !== chatTaskId) { rememberAssistantDraft(); chatTaskId = taskId; }
  assistantOpen = true; sessionStorage.setItem('orbit-assistant-open', 'true');
  renderAssistant();
  focusAssistant();
  void refreshChat();
}
function focusAssistant() {
  const input = document.querySelector('#project-chat-message');
  if (input && !input.disabled) { input.focus(); }
  else { document.querySelector('[data-action="assistant-close"]')?.focus(); }
}
function closeAssistant() {
  rememberAssistantDraft(); assistantOpen = false; sessionStorage.setItem('orbit-assistant-open', 'false'); applyAssistantLayout();
  if (assistantReturnFocus?.isConnected && !assistantReturnFocus.closest('#orbit-assistant')) { assistantReturnFocus.focus(); }
  else { document.querySelector('#orbit-assistant-launcher')?.focus(); }
}
function renderAssistant() {
  if (!state?.user) { return; }
  const panel = document.querySelector('#orbit-assistant'); if (!panel) { return; }
  if (assistantUserId && assistantUserId !== state.user.id) { resetAssistant(); }
  assistantUserId = state.user.id;
  if (!panel.querySelector('#project-chat-form')) {
    panel.innerHTML = chatPanel();
    document.querySelector('#orbit-assistant-launcher').innerHTML = assistantIcon() + '<span>Orbit IA</span>';
  }
  if (chatTaskId && !state.tasks.some(task => task.id === chatTaskId)) { rememberAssistantDraft(); chatTaskId = ''; }
  const nextScope = JSON.stringify([state.user.id, projectId, chatTaskId, chatAgentRole]);
  if (assistantScope !== nextScope) {
    rememberAssistantDraft(); assistantScope = nextScope; assistantVersion++; assistantRequest++; assistantBusy = false;
    const input = document.querySelector('#project-chat-message'); input.value = assistantDrafts.get(nextScope) || '';
    const messages = document.querySelector('#project-chat-messages'); messages.dataset.messages = ''; delete messages.dataset.rendered;
    messages.innerHTML = '<div class="chat-welcome">' + (state.noProject ? 'Escolha ou crie um projeto para conversar com a Orbit IA.' : 'Como posso ajudar? Tenho o contexto do projeto, board e memória.') + '</div>';
    document.querySelector('#project-chat-status').textContent = 'Pronto para conversar.';
    if (assistantOpen && !state.noProject) { void refreshChat(); }
  }
  const updateOptions = (selector, html, value) => {
    const control = document.querySelector(selector);
    if (control.innerHTML !== html && document.activeElement !== control) { control.innerHTML = html; }
    control.value = value;
  };
  updateOptions('#assistant-project', state.projects.length ? state.projects.map(project => `<option value="${project.id}">${escape(project.name)}</option>`).join('') : '<option value="">Nenhum projeto</option>', projectId);
  updateOptions('#chat-card', '<option value="">Projeto e board completo</option>' + state.tasks.map(task => `<option value="${task.id}">${escape(task.title.slice(0, 100))}</option>`).join(''), chatTaskId);
  updateOptions('#project-chat-role', chatRoleOptions(chatAgentRole), chatAgentRole);
  document.querySelector('#chat-provider').value = state.settings.chatProvider === 'claude' ? 'claude' : 'codex';
  const task = state.tasks.find(task => task.id === chatTaskId);
  document.querySelector('#assistant-context-summary').textContent = state.noProject ? 'Nenhum projeto selecionado' : `${state.settings.projectName} · ${task ? task.title : state.tasks.length + ' demandas no board'} · ${state.memory?.connected ? 'Memória conectada' : 'Sem memória conectada'}`;
  document.querySelector('#assistant-role-note').textContent = chatAgentRole === 'coordinator' ? 'Conversa privada. A Orbit IA pode organizar demandas e acionar o time quando você pedir.' : 'Especialista em modo consulta. Para organizar ou executar ações, converse com a Orbit IA coordenadora.';
  document.querySelector('#project-chat-message').disabled = state.noProject;
  document.querySelector('#project-chat-form button').disabled = state.noProject || assistantSending || assistantBusy;
  document.querySelector('#chat-card').disabled = state.noProject;
  document.querySelector('#chat-provider').disabled = state.noProject;
  applyAssistantLayout();
}
async function sendAssistantMessage(message) {
  if (!state?.user || state.noProject || state.projectId !== projectId || assistantSending || assistantBusy || !message.trim()) { return; }
  const sendVersion = ++assistantSendVersion;
  const version = assistantVersion;
  const scope = projectId;
  const userId = state.user.id;
  const id = chatTaskId;
  const role = chatAgentRole;
  const input = document.querySelector('#project-chat-message');
  const original = input.value;
  assistantSending = true;
  document.querySelector('#project-chat-form button').disabled = true;
  document.querySelector('#project-chat-status').textContent = 'Enviando mensagem…';
  try {
    const response = await apiFetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gestor-Request': '1', 'X-Project-Id': scope }, body: JSON.stringify({ message, taskId: id, agentRole: role }) });
    const result = await response.json();
    if (version !== assistantVersion || state?.user?.id !== userId || projectId !== scope) { return; }
    if (!response.ok) { throw new Error(result.error || 'Não foi possível enviar a mensagem.'); }
    assistantBusy = true;
    if (input.value === original) { input.value = ''; assistantDrafts.delete(assistantScope); }
    await refreshChat();
  } catch (error) {
    if (version === assistantVersion && state?.user?.id === userId && projectId === scope) { document.querySelector('#project-chat-status').textContent = error.message; }
  } finally {
    if (sendVersion === assistantSendVersion && state?.user?.id === userId) { assistantSending = false; const button = document.querySelector('#project-chat-form button'); if (button) { button.disabled = Boolean(state.noProject || assistantBusy); } }
  }
}
async function refreshChat() {
  if (!state || state.noProject || state.projectId !== projectId || !assistantOpen) { return; }
  const userId = state.user.id;
  const scope = projectId;
  const id = chatTaskId;
  const role = chatAgentRole;
  const version = assistantVersion;
  const request = ++assistantRequest;
  const target = document.querySelector('#project-chat-messages');
  if (!target) { return; }
  const isCurrent = () => state?.user?.id === userId && projectId === scope && version === assistantVersion && request === assistantRequest && document.querySelector('#project-chat-messages') === target && id === chatTaskId && role === chatAgentRole;
  try {
    const response = await apiFetch(`/api/chat?taskId=${encodeURIComponent(id || '')}&agentRole=${encodeURIComponent(role)}`);
    const result = await response.json(); if (!response.ok) { throw new Error(result.error); }
    if (!isCurrent()) { return; }
    assistantBusy = Boolean(result.busy);
    const key = JSON.stringify(result.messages);
    if (target.dataset.messages !== key) {
      target.dataset.messages = key;
      const nearBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 80 || !target.dataset.rendered;
      target.innerHTML = result.messages.length ? result.messages.map(message => `<article class="chat-message ${message.role === 'user' ? 'user' : 'assistant'}"><strong>${message.role === 'user' ? escape(state.user.displayName) : role === 'coordinator' ? 'Orbit IA' : escape(state.roles.find(item => item.id === role)?.name || 'Especialista')}</strong><pre>${escape(message.content)}</pre><small>${time(message.createdAt)}</small></article>`).join('') : '<div class="chat-welcome">Como posso ajudar com este projeto?</div>';
      target.dataset.rendered = 'true';
      if (nearBottom) { target.scrollTop = target.scrollHeight; }
    }
    const status = document.querySelector('#project-chat-status'); if (status) { status.textContent = result.current ? 'Analisando o contexto e preparando a resposta…' : result.busy ? 'A IA está atendendo outra conversa. Aguarde.' : 'Pronto para conversar.'; }
    const button = document.querySelector('#project-chat-form button'); if (button) { button.disabled = result.busy || assistantSending; }
  } catch (error) { if (!isCurrent()) { return; } const status = document.querySelector('#project-chat-status'); if (status) { status.textContent = error.message; } }
}
function render() {
  renderAssistant();
  if (view !== 'support' && supportController) { supportController.destroy(); supportController = null; }
  if (view !== 'notifications' && notificationsController) { notificationsController.destroy(); notificationsController = null; }
  if ((view !== 'team' || specialistsController?.projectId !== projectId) && specialistsController) { specialistsController.destroy(); specialistsController = null; }
  document.querySelector('#breadcrumb').textContent = titles[view];
  document.querySelectorAll('[data-view]').forEach(button => { button.classList.toggle('active', button.dataset.view === view); });
  document.querySelector('#nav-count').textContent = state.tasks.length;
  document.querySelector('#github-dot').classList.toggle('connected', Boolean(state.connection?.connected));
  document.querySelector('#connector-name').textContent = providerName();
  document.querySelector('#project-provider').textContent = state.noProject ? 'Crie seu primeiro projeto' : providerName();
  document.querySelector('#project-avatar').textContent = state.settings.projectName.slice(0, 1).toUpperCase();
  document.querySelector('#project-select').innerHTML = state.projects.length ? state.projects.map(project => `<option value="${project.id}" ${project.id === projectId ? 'selected' : ''}>${escape(project.name)}</option>`).join('') : '<option value="">Meu workspace</option>';
  document.querySelectorAll('.profile-avatar,.top-avatar').forEach(node => { node.textContent = state.user.displayName.slice(0, 1).toUpperCase(); });
  document.querySelector('.profile strong').textContent = state.user.displayName;
  document.querySelector('.profile small').textContent = state.user.admin ? 'Administrador' : 'Membro';
  if (view === 'team') {
    if (state.noProject) { main.innerHTML = heading('Crie um projeto para configurar os especialistas.', 'Cada projeto tem seu contexto e seus perfis.', '<button class="button primary" data-action="new-project">Criar projeto</button>'); return; }
    if (!specialistsController) { main.innerHTML = ''; specialistsController = createSpecialistsUI({ apiFetch, escape, toast, projectId }); void specialistsController.mount(main); }
    return;
  }
  if (view === 'notifications') {
    if (!notificationsController) { main.innerHTML = ''; notificationsController = createNotificationsUI({ apiFetch, escape, icon, toast, user: state.user }); void notificationsController.mount(main); }
    return;
  }
  if (view === 'support') {
    if (!supportController) { main.innerHTML = ''; supportController = createSupportUI({ apiFetch, escape, icon, toast, user: state.user }); supportController.mount(main); }
    return;
  }
  if (view === 'chat') { main.innerHTML = chatView(); return; }
  if (view === 'projects') { main.innerHTML = projectsView(); return; }
  if (view === 'personal') { main.innerHTML = personalView(); void refreshPersonal(); return; }
  document.querySelector('#notification-dot').hidden = !state.tasks.some(needsHuman);
  if (view === 'memory') { main.innerHTML = memoryView(); void refreshMemory(); return; }
  const content = view === 'overview' ? overview() : view === 'backlog' ? backlog() : view === 'team' ? heading('Seis papéis. Um só time.', 'Especializações claras, trabalhando juntas e sob seu controle.', `<button class="button secondary" data-action="pause">${icon(state.settings.paused ? 'play' : 'pause')}${state.settings.paused ? 'Retomar time' : 'Pausar time'}</button>`) + `<div class="team-detail-grid">${state.roles.map(role => agentCard(role, true)).join('')}</div>` : view === 'settings' ? settingsView() : heading('O trabalho deixa um rastro.', 'Decisões, execuções e resultados em ordem de chegada.') + `<div class="content-card large-feed">${state.events.length ? state.events.map(activityItem).join('') : '<p>Nenhuma atividade ainda. Crie sua primeira demanda para começar.</p>'}</div>`;
  main.innerHTML = (state.settings.paused ? '<div class="paused-banner">Time pausado. Novas etapas aguardam você retomar o trabalho.</div>' : '') + content;
  if (view === 'settings') { void refreshAzureStatus(); void mountSocialLogin(document.querySelector('#account-social'),{apiFetch,escape,toast}); }
}
function safeIssueUrl(issue) { return state.settings.connector === 'azure-devops' ? `https://dev.azure.com/${encodeURIComponent(state.settings.azureOrganization)}/${encodeURIComponent(state.settings.azureProject)}/_workitems/edit/${Number(issue.number)}` : `https://github.com/${escape(state.settings.repository)}/issues/${Number(issue.number)}`; }
function openTask(id) { selected = id; renderDetail(); document.querySelector('#task-dialog').showModal(); }
function humanDecisionPanel(task) {
  const decision = task.decision; if (task.status !== 'decision' || decision?.status !== 'pending') return '';
  return `<section class="human-decision"><span class="eyebrow">SÓ PRECISAMOS DESTA ESCOLHA</span><h3>${escape(decision.question)}</h3><p>${escape(decision.reason)}</p><div class="decision-options">${decision.options.map((option,index) => `<button class="button ${index === decision.recommendedIndex ? 'primary' : 'secondary'}" data-decision-option="${index}" data-decision-id="${decision.id}">${escape(option)}${index === decision.recommendedIndex ? ' · Recomendado' : ''}</button>`).join('')}</div><details><summary>Prefiro responder de outra forma</summary><form id="human-decision-form" data-decision-id="${decision.id}"><label for="human-answer">Sua resposta</label><textarea id="human-answer" name="answer" required maxlength="3000" rows="2"></textarea><button class="button secondary">Enviar resposta ao time</button></form></details></section>`;
}
function renderRunResult(run) {
  return `<h3>${escape(run.result.summary)}</h3><details><summary>Ver parecer completo do subagente</summary><pre>${escape(run.result.details)}</pre>${run.result.nextSteps.length ? `<ul>${run.result.nextSteps.map(step => `<li>${escape(step)}</li>`).join('')}</ul>` : ''}</details>`;
}
function renderDetail() {
  const task = state.tasks.find(item => item.id === selected); if (!task) { return; }
  const role = state.roles[task.stage];
  const runs = state.runs.filter(run => task.runs.includes(run.id)).reverse();
  const awaiting = task.status === 'approval' && state.settings.autonomy === 'manual';
  const last = awaiting ? runs.find(run => run.id === task.approval?.runId) : runs.find(run => run.purpose !== 'consultation');
  let actions = '';
  if (task.status === 'running' || state.active?.taskId === task.id) { actions = `<button class="button danger" data-action="stop">${icon('stop')}Interromper execução</button>`; }
  else if (task.status === 'decision') { actions = ''; }
  else if (task.status === 'coordinating') { actions = '<span class="form-note">A coordenadora está conversando com o time e conduzindo a demanda.</span><button class="button secondary" data-action="stop">Interromper coordenação</button>'; }
  else if (awaiting) { actions = `${last?.result?.outcome === 'pass' ? `<button class="button primary" data-task-action="approve">${icon('check')}${task.stage === 5 ? 'Aprovar preparação' : 'Aprovar e continuar'}</button>` : ''}<button class="button secondary" data-action="feedback">Solicitar ajustes</button>`; }
  else if (['blocked', 'approval'].includes(task.status)) { actions = `<button class="button primary" data-task-action="coordinate">${icon('team')}Resolver com a coordenadora</button><button class="button secondary" data-action="feedback">Enviar orientação</button>`; }
  else if (!['ready', 'done'].includes(task.status)) { actions = `<button class="button primary" data-task-action="start" ${state.settings.paused || state.active ? 'disabled' : ''}>${icon('play')}${task.status === 'blocked' ? 'Tentar novamente' : 'Executar ' + role.name}</button><button class="button secondary" data-action="edit">Editar demanda</button>`; }
  actions += '<button class="button secondary" data-action="card-chat">Conversar com a IA</button>';
  if (task.status !== 'running') { actions += `<button class="button secondary" data-task-action="publish" ${task.syncConflict ? 'disabled' : ''}>${icon('github')}${task.issue ? 'Publicar alterações' : 'Publicar no conector'}</button>`; }
  document.querySelector('#task-detail').innerHTML = `<div class="drawer-top"><span class="eyebrow">${task.issue ? 'ISSUE #' + task.issue.number : 'RASCUNHO LOCAL'}</span><button class="icon-button" data-close="task-dialog" aria-label="Fechar detalhes">×</button></div><h2 id="task-dialog-title">${escape(task.title)}</h2><div class="detail-meta"><span class="status-pill ${task.status}">${statuses[task.status]}</span><span class="tag ${task.priority}">${priority[task.priority]}</span>${task.issue ? `<a href="${safeIssueUrl(task.issue)}" target="_blank" rel="noreferrer">Ver no conector</a>` : ''}</div><p class="task-summary">${escape(task.body || 'Adicione contexto e critérios para o time começar.')}</p><div class="flow-steps">${state.roles.map((item, index) => `<div class="flow-step ${index === task.stage ? 'current' : index < task.stage ? 'complete' : ''}"><span class="mini-avatar ${item.color}">${item.short}</span><span>${['PO', 'Líder', 'Dev', 'Review', 'QA', 'Deploy'][index]}</span></div>`).join('')}</div>${task.syncConflict ? `<div class="detail-info warning">A issue mudou no GitHub. Para evitar sobrescrever seu trabalho, revise as versões antes de continuar.<details><summary>Versão do GitHub</summary><pre class="log">${escape(task.remoteVersion?.title)}\n\n${escape(task.remoteVersion?.body)}</pre></details><button class="button secondary small" data-task-action="remote">Adotar versão do GitHub</button></div>` : ''}${task.status === 'ready' ? '<div class="detail-info">Preparação aprovada. O código continua na branch local; push, PR, merge e deploy não foram executados.</div>' : task.status === 'backlog' && task.stage === 0 ? '<div class="detail-info">O PO começa entendendo a demanda. Nada será alterado no Jextor nesta etapa.</div>' : ''}${task.worktree ? `<div class="detail-info">Branch: <strong>${escape(task.branch)}</strong><br>Worktree: ${escape(task.worktree)}</div>` : ''}<section class="detail-info"><label class="checkbox-label"><input type="checkbox" id="follow-coordinator-suggestions" ${task.followCoordinatorSuggestions ? 'checked' : ''} ${state.projects?.find(project => project.id === state.projectId)?.ownerId !== state.user.id ? 'disabled' : ''}>Seguir sugestões da IA coordenadora</label><p class="form-note">A coordenadora escolhe a recomendação para decisões reversíveis deste card e registra no histórico. Custos, acessos, publicação e ações irreversíveis continuam com você. Pode desativar a qualquer momento para as próximas decisões.</p></section>${task.decision?.status === 'delegated' ? `<div class="detail-info"><strong>Sugestão seguida pela coordenadora</strong><p>${escape(task.decision.answer)}</p></div>` : ''}${deliveryInfo(task)}${humanDecisionPanel(task)}${task.coordination?.summary ? `<div class="detail-info"><strong>Coordenadora</strong><p>${escape(task.coordination.summary)}</p></div>` : ""}<div class="detail-actions">${actions}</div><div id="feedback-area" hidden><label for="feedback">O que precisa mudar?</label><textarea id="feedback" rows="4" placeholder="Explique o ajuste ou a decisão para o time."></textarea><button class="button primary" data-action="send-feedback">Enviar ajustes</button></div>${runs.map(run => `<section class="result-block"><div class="result-heading"><span class="mini-avatar ${state.roles.find(item => item.id === run.role).color}">${state.roles.find(item => item.id === run.role).short}</span>${state.roles.find(item => item.id === run.role).name}<span class="tag">${run.approvedAt ? 'Aprovado' : run.status === 'completed' ? ({ pass: 'Concluído', blocked: 'Impedimento', needs_changes: 'Correções' }[run.result?.outcome]) : ({ running: 'Em execução', failed: 'Falhou', interrupted: 'Interrompido', cancelled: 'Cancelado' }[run.status] || run.status)}</span></div><div class="result-body">${run.result ? renderRunResult(run) : `<pre>${escape(run.error || 'O agente está trabalhando. O resultado aparecerá aqui; você pode acompanhar o log abaixo.')}</pre>`}<details><summary>Detalhes da execução · ${time(run.startedAt)}</summary><pre class="log">${escape(run.log || 'Nenhuma mensagem registrada ainda.')}</pre>${run.sessionId ? `<p>ID da sessão: ${escape(run.sessionId)}</p>` : ''}${run.headSha ? `<p>Commit: ${escape(run.headSha)}</p>` : ''}</details></div></section>`).join('')}<section class="detail-history"><h3>Histórico da demanda</h3>${state.events.filter(item => item.taskId === task.id).slice(0, 12).map(activityItem).join('')}</section>`;
}
function editTask() {
  const task = state.tasks.find(item => item.id === selected);
  document.querySelector('#task-detail').innerHTML = `<div class="drawer-top"><span class="eyebrow">EDITAR DEMANDA</span><button class="icon-button" data-action="cancel-edit" aria-label="Cancelar edição">×</button></div><h2 id="task-dialog-title">Refinar a demanda.</h2><form id="task-edit"><label for="edit-title">Título</label><input id="edit-title" name="title" required maxlength="200" value="${escape(task.title)}"><label for="edit-body">Contexto</label><textarea id="edit-body" name="body" rows="12">${escape(task.body)}</textarea><label for="edit-priority">Prioridade</label><select id="edit-priority" name="priority">${Object.entries(priority).map(([key, label]) => `<option value="${key}" ${task.priority === key ? 'selected' : ''}>${label}</option>`).join('')}</select><p class="form-note">Editar a demanda reinicia a validação do plano. A publicação no GitHub é uma ação separada.</p><div class="modal-actions"><button class="button secondary" type="button" data-action="cancel-edit">Cancelar</button><button class="button primary" type="submit">Salvar demanda</button></div></form>`;
}
document.addEventListener('click', async e => {
  const button = e.target.closest('button'); if (!button) { return; }
  if (button.dataset.view) { view = button.dataset.view; search = ''; render(); if (view === 'chat') { openAssistant(); } return; }
  if (button.dataset.close) { document.getElementById(button.dataset.close).close(); return; }
  if (button.dataset.task) { openTask(button.dataset.task); return; }
  if (button.dataset.decisionOption !== undefined) { await action(`tasks/${selected}/decision`, { decisionId: button.dataset.decisionId, optionIndex: Number(button.dataset.decisionOption) }); return; }
  if (button.dataset.selectProject) { await selectProject(button.dataset.selectProject); return; }
  if (button.dataset.personalEdit) { inlinePersonalEdit(button.dataset.personalEdit); return; }
  if (button.dataset.personalDetails) { personalForm(button.dataset.personalDetails); return; }
  if (button.dataset.personalToggle || button.dataset.personalStar) {
    const id = button.dataset.personalToggle || button.dataset.personalStar;
    const task = personalData.tasks.find(item => item.id === id);
    const patch = button.dataset.personalToggle ? { status: task.status === 'done' ? 'pending' : 'done' } : { important: !task.important };
    if (await action('personal/tasks/' + id, patch)) { await refreshPersonal(); }
    return;
  }
  if (button.dataset.memoryPath) {
    try {
      const response = await apiFetch('/api/memory/page?path=' + encodeURIComponent(button.dataset.memoryPath));
      const page = await response.json();
      if (!response.ok) { throw new Error(page.error); }
      const dialog = document.createElement('dialog'); dialog.id = 'memory-page-dialog'; dialog.className = 'drawer'; dialog.setAttribute('aria-label', 'Conteúdo da memória');
      dialog.innerHTML = `<div class="drawer-top"><span class="eyebrow">MEMÓRIA DO TIME</span><button class="icon-button" data-close="memory-page-dialog" aria-label="Fechar memória">×</button></div><h2>${escape(page.title || page.frontmatter?.title || 'Memória')}</h2><pre class="log">${escape(page.body || page.content || page.markdown || JSON.stringify(page, null, 2))}</pre>`;
      dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal();
    } catch (error) { toast(error.message, true); }
    return;
  }
  if (button.dataset.mode) { boardMode = button.dataset.mode; render(); return; }
  if (button.dataset.taskAction) {
    button.disabled = true;
    const success = await action(`tasks/${selected}/${button.dataset.taskAction}`);
    if (success) { toast(button.dataset.taskAction === 'publish' ? 'Demanda publicada no conector do projeto.' : 'Operação concluída.'); }
    else { button.disabled = false; }
    return;
  }
  const name = button.dataset.action;
  if (name === 'cancel-inline') { renderPersonalList(); }
  if (name === 'quick-labels') { const input = document.querySelector('#quick-task-labels'); input.hidden = !input.hidden; if (!input.hidden) { input.focus(); } }
  if (name === 'assistant-open') { openAssistant(); return; }
  if (name === 'assistant-close') { closeAssistant(); return; }
  if (name === 'card-chat') { const taskId = selected; document.querySelector('#task-dialog').close(); openAssistant(taskId); return; }
  if (name === 'new-project') { projectForm(); }
  if (name === 'new-personal') { document.querySelector('#quick-task-title').focus(); document.querySelector('#quick-task-title').scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  if (name === 'new-folder') { folderForm(); }
  if (name === 'important-filter') { onlyImportant = !onlyImportant; render(); }
  if (name === 'logout') { await action('auth/logout'); }
  if (name === 'check-azure') { await refreshAzureStatus(); }
  if (name === 'install-azure') {
    if (!document.querySelector('#azure-install-confirm')?.checked) { toast('Marque a autorização para instalar o pacote oficial.', true); return; }
    if (await action('system/azure/install', { confirm: true })) { await refreshAzureStatus(); }
  }
  if (name === 'login-azure') { if (await action('system/azure/login')) { await refreshAzureStatus(); } }
  if (name === 'backup') { if (await action('backup')) { toast('Backup com data gerado na pasta .local/backups do OneDrive.'); } }
  if (name === 'enable-memory') { if (await action('memory/enable')) { toast('Memória ativada e salva no OneDrive.'); } }
  if (name === 'new-memory') { newMemory(); }
  if (name === 'new') { if (state.noProject) { projectForm(); } else { document.querySelector('#create-form').reset(); document.querySelector('#create-dialog').showModal(); } }
  if (name === 'sync') { button.disabled = true; if (await action('backlog/sync')) { toast('Backlog sincronizado com o conector do projeto.'); } button.disabled = false; }
  if (name === 'connect-settings') { view = 'settings'; render(); }
  if (name === 'connect') { if (await action('backlog/connect')) { toast(state.connection?.message, !state.connection?.connected); } }
  if (name === 'pause') { await action('team/pause'); }
  if (name === 'stop') { await action('runs/stop'); }
  if (name === 'edit') { editTask(); }
  if (name === 'cancel-edit') { renderDetail(); }
  if (name === 'feedback') { document.querySelector('#feedback-area').hidden = false; document.querySelector('#feedback').focus(); }
  if (name === 'send-feedback') { await action(`tasks/${selected}/revise`, { feedback: document.querySelector('#feedback').value }); }
});
let memorySearchTimer;
document.addEventListener('input', e => {
  if (e.target.id === 'memory-search') { clearTimeout(memorySearchTimer); memorySearchTimer = setTimeout(() => { void refreshMemory(e.target.value); }, 350); }
  if (e.target.id === 'search') {
    search = e.target.value;
    if (view === 'overview') { document.querySelector('#board-container').innerHTML = board(); }
    else { const start = e.target.selectionStart; render(); const input = document.querySelector('#search'); input.focus(); input.setSelectionRange(start, start); }
  }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'password-change-form') {
    const form = e.target, button = form.querySelector('button[type="submit"]'), error = form.querySelector('[data-password-error]');
    if (button.disabled) return;
    const payload = Object.fromEntries(new FormData(form));
    error.textContent = '';
    if (payload.newPassword !== payload.confirmPassword) { error.textContent = 'A confirmação não corresponde à nova senha.'; form.querySelector('[name="confirmPassword"]').focus(); return; }
    button.disabled = true;
    try {
      const response = await apiFetch('/api/auth/password', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gestor-Request': '1' }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível alterar a senha.');
      form.reset(); toast(result.message);
    } catch (failure) { form.reset(); error.textContent = failure.message; }
    finally { button.disabled = false; }
    return;
  }
  const data = Object.fromEntries(new FormData(e.target));
  if (e.target.id === 'project-chat-form') {
    await sendAssistantMessage(data.message);
    return;
  }
  if (e.target.id === 'quick-task-form') {
    const input = document.querySelector('#quick-task-title'); input.disabled = true;
    const success = await action('personal/tasks', { title: data.title, dueDate: data.dueDate || null, labels: data.labels || '', folderId: ['all', 'private'].includes(personalFilter) ? null : personalFilter, important: onlyImportant });
    if (success) { await refreshPersonal(); document.querySelector('#quick-task-form')?.reset(); }
    const current = document.querySelector('#quick-task-title'); if (current) { current.disabled = false; current.focus(); }
    return;
  }
  if (e.target.classList.contains('inline-task-form')) {
    if (await action('personal/tasks/' + e.target.dataset.id, data)) { await refreshPersonal(); }
    return;
  }
  if (e.target.id === 'auth-form') {
    const submit = e.target.querySelector('[type=submit]'); submit.disabled = true;
    try {
      const path = e.target.dataset.setup === 'true' ? 'setup' : 'login';
      const response = await fetch('/api/auth/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gestor-Request': '1' }, body: JSON.stringify(data) });
      const result = await response.json(); if (!response.ok) { throw new Error(result.error); }
      document.querySelector('#auth-dialog').close(); document.querySelector('#auth-dialog').remove();
      projectId = ''; previousState = ''; await load(true);
    } catch (error) { document.querySelector('#auth-error').textContent = error.message; submit.disabled = false; }
    return;
  }
  if (e.target.id === 'project-form' && await action('projects', { ...data, shared: data.shared === 'on' })) { document.querySelector('#project-dialog').close(); view = 'projects'; render(); toast('Projeto criado com seu próprio conector.'); }
  if (e.target.id === 'personal-form' && await action('personal/tasks' + (e.target.dataset.id ? '/' + e.target.dataset.id : ''), { ...data, important: data.important === 'on' })) { document.querySelector('#personal-dialog').close(); await refreshPersonal(); toast('Tarefa salva.'); }
  if (e.target.id === 'folder-form' && await action('personal/folders', { ...data, shared: data.shared === 'on' })) { document.querySelector('#folder-dialog').close(); await refreshPersonal(); toast('Pasta criada.'); }
  if (e.target.id === 'user-form' && await action('users', data)) { e.target.reset(); toast('Usuário criado. Ele já pode entrar no gestor.'); }
  if (e.target.id === 'memory-form' && await action('memory/notes', data)) { document.querySelector('#memory-dialog').close(); if (view === 'memory') { await refreshMemory(); } toast('Aprendizado salvo na memória do time.'); }
  if (e.target.id === 'create-form' && await action('tasks', data)) { document.querySelector('#create-dialog').close(); toast('Demanda criada. Seu PO já pode começar.'); }
  if (e.target.id === 'human-decision-form') { await action(`tasks/${selected}/decision`, { decisionId: e.target.dataset.decisionId, answer: data.answer }); return; }
  if (e.target.id === 'settings-form' && await action('settings', { ...data, shared: data.shared === 'on' })) { toast('Configurações salvas.'); }
  if (e.target.id === 'delivery-settings-form' && await action('delivery/settings', { enabled: data.enabled === 'on', targetBranch: data.targetBranch })) toast('Configuração de merge e push salva para o projeto.');
  if (e.target.id === 'task-edit' && await action(`tasks/${selected}/edit`, data)) { renderDetail(); render(); toast('Demanda atualizada.'); }
});
document.addEventListener('change', async event => {
  if (event.target.id === 'follow-coordinator-suggestions') {
    const input = event.target; input.disabled = true;
    if (await action(`tasks/${selected}/suggestions`, { enabled: input.checked })) toast('Preferência da coordenadora salva neste card.');
    else { input.checked = !input.checked; input.disabled = false; }
    return;
  }
  if (['chat-provider', 'settings-chat-provider'].includes(event.target.id)) { if (await action('chat/provider', { provider: event.target.value })) { toast('Provedor de IA salvo para este projeto.'); } renderAssistant(); }
  if (event.target.id === 'chat-card') { rememberAssistantDraft(); chatTaskId = event.target.value; renderAssistant(); await refreshChat(); }
  if (event.target.id === 'project-chat-role') { rememberAssistantDraft(); chatAgentRole = event.target.value; renderAssistant(); await refreshChat(); }
  if (event.target.id === 'assistant-project') { rememberAssistantDraft(); await selectProject(event.target.value); renderAssistant(); await refreshChat(); }
  if (event.target.id === 'project-select') { await selectProject(event.target.value); }
  if (event.target.id === 'folder-filter') { personalFilter = event.target.value; renderPersonalList(); }
  if (event.target.id === 'label-filter') { labelFilter = event.target.value; renderPersonalList(); }
  if (event.target.id === 'show-completed') { showCompleted = event.target.checked; renderPersonalList(); }
  if (event.target.id === 'project-connector') {
    const azure = event.target.value === 'azure-devops';
    document.querySelector('#github-fields').hidden = azure;
    document.querySelector('#azure-fields').hidden = !azure;
    document.querySelector('#project-repository').required = !azure;
    document.querySelector('#azure-org').required = azure;
    document.querySelector('#azure-project').required = azure;
  }
});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && event.target.closest('.inline-task-form')) { event.preventDefault(); renderPersonalList(); } });
document.addEventListener('keydown', event => {
  if (event.target.id === 'project-chat-message' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); event.target.form.requestSubmit(); }
  if (!assistantOpen || !state?.user) { return; }
  const panel = document.querySelector('#orbit-assistant');
  const mobile = !window.matchMedia('(min-width: 1200px)').matches;
  if (document.querySelector('dialog[open]')) { return; }
  if (event.key === 'Escape' && (mobile || panel.contains(event.target))) { event.preventDefault(); closeAssistant(); }
  if (event.key === 'Tab' && mobile) {
    const controls = [...panel.querySelectorAll('button:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, [tabindex="0"]')].filter(node => node.getClientRects().length);
    const first = controls[0]; const last = controls.at(-1);
    if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
  }
});
document.querySelector('#orbit-assistant-backdrop').addEventListener('click', closeAssistant);
window.matchMedia('(min-width: 1200px)').addEventListener('change', () => { applyAssistantLayout(); if (assistantOpen && state?.user && !window.matchMedia('(min-width: 1200px)').matches) { focusAssistant(); } });
document.querySelector('#notifications').addEventListener('click', () => {
  const task = state.tasks.find(needsHuman);
  if (task) { openTask(task.id); } else { toast('Nenhuma aprovação pendente.'); }
});
document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });
document.querySelector('#task-dialog').addEventListener('close', () => { selected = null; });
installAssistantResize({ document, window });
await boot();
setInterval(() => { if (!document.hidden && !busy) { void load(); } }, 2500);
setInterval(() => { if (!document.hidden && azureJobRunning && !busy) { void refreshAzureStatus(); } }, 2000);
setInterval(() => { if (!document.hidden && !busy && state && assistantOpen) { void refreshChat(); } }, 2000);
