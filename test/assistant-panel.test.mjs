import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const start = source.indexOf('function chatRoleOptions(current) {');
const end = source.indexOf('function render() {', start);
assert.ok(start >= 0 && end > start);

function harness() {
  const elements = new Map();
  let panelWrites = 0;
  const node = () => ({ innerHTML: '', value: '', disabled: false, hidden: false, dataset: {},
    scrollHeight: 100, scrollTop: 0, clientHeight: 100, isConnected: true,
    setAttribute() {}, removeAttribute() {}, focus() { context.document.activeElement = this; },
    closest() { return null; }
  });
  for (const selector of ['#orbit-assistant', '#orbit-assistant-launcher', '#orbit-assistant-backdrop',
    '#project-chat-form', '#project-chat-message', '#project-chat-messages', '#project-chat-status',
    '#assistant-project', '#chat-card', '#project-chat-role', '#chat-provider', '#assistant-context-summary',
    '#assistant-role-note', '#project-chat-form button']) { elements.set(selector, node()); }
  const panel = elements.get('#orbit-assistant');
  panel.querySelector = selector => elements.get(selector);
  Object.defineProperty(panel, 'innerHTML', { get: () => '', set: () => { panelWrites++; } });
  const regions = [{ inert: false }, { inert: false }];
  const requests = [];
  const context = {
    state: { user: { id: 'alice', displayName: 'Alice' }, projectId: 'project-A', noProject: false,
      settings: { projectName: 'Projeto A' }, projects: [{ id: 'project-A', name: 'Projeto A' }],
      tasks: [{ id: 'card-A', title: 'Card A' }], roles: [{ id: 'qa', name: 'QA' }], memory: { connected: true } },
    projectId: 'project-A', chatTaskId: '', chatAgentRole: 'coordinator',
    assistantOpen: true, assistantUserId: '', assistantScope: '', assistantVersion: 0,
    assistantRequest: 0, assistantSending: false, assistantSendVersion: 0, assistantBusy: false,
    assistantReturnFocus: null, assistantDrafts: new Map(),
    escape: value => String(value), icon: () => '', time: () => 'agora',
    sessionStorage: { setItem() {} },
    window: { matchMedia: () => ({ matches: true }) },
    document: { activeElement: null, body: { classList: { toggle() {} } },
      querySelector: selector => elements.get(selector), querySelectorAll: () => regions },
    apiFetch: (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }))
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  return { context, elements, requests, regions, get panelWrites() { return panelWrites; },
    respond(index, data, ok = true) { requests[index].resolve({ ok, json: async () => data }); } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('navegação e atualização do estado preservam o DOM e a mensagem digitada', () => {
  const h = harness(); h.context.assistantOpen = false;
  h.context.renderAssistant();
  const input = h.elements.get('#project-chat-message'); input.value = 'Mensagem em andamento';
  h.context.state.settings.projectName = 'Nome atualizado';
  h.context.renderAssistant(); h.context.renderAssistant();
  assert.equal(input.value, 'Mensagem em andamento');
  assert.equal(h.panelWrites, 0, 'Painel montado não deve ter seu DOM substituído.');
  assert.match(h.elements.get('#assistant-context-summary').textContent, /Nome atualizado/);
});

test('rascunhos ficam separados por card e especialista e são limpos no logout', () => {
  const h = harness(); h.context.assistantOpen = false;
  h.context.renderAssistant(); const input = h.elements.get('#project-chat-message');
  input.value = 'Mensagem para projeto';
  h.context.chatTaskId = 'card-A'; h.context.renderAssistant();
  assert.equal(input.value, ''); input.value = 'Mensagem para card';
  h.context.chatAgentRole = 'qa'; h.context.renderAssistant();
  assert.equal(input.value, ''); input.value = 'Consulta QA';
  h.context.chatAgentRole = 'coordinator'; h.context.renderAssistant();
  assert.equal(input.value, 'Mensagem para card');
  h.context.chatTaskId = ''; h.context.renderAssistant();
  assert.equal(input.value, 'Mensagem para projeto');
  h.context.state = null; h.context.resetAssistant();
  assert.equal(h.context.assistantDrafts.size, 0);
  assert.equal(h.elements.get('#orbit-assistant').hidden, true);
});

test('respostas de contexto antigo ou fora de ordem não substituem a conversa atual', async () => {
  const h = harness();
  const first = h.context.refreshChat(); const second = h.context.refreshChat();
  h.respond(1, { messages: [{ role: 'assistant', content: 'Atual' }], busy: false }); await second;
  h.respond(0, { messages: [{ role: 'assistant', content: 'Antiga' }], busy: false }); await first;
  assert.match(h.elements.get('#project-chat-messages').innerHTML, /Atual/);
  assert.doesNotMatch(h.elements.get('#project-chat-messages').innerHTML, /Antiga/);
  const old = h.context.refreshChat(); h.context.chatTaskId = 'card-A';
  h.respond(2, { messages: [{ role: 'assistant', content: 'Outro contexto' }], busy: false }); await old;
  assert.doesNotMatch(h.elements.get('#project-chat-messages').innerHTML, /Outro contexto/);
});

test('envio fixa projeto e agente, evita duplicação e preserva nova digitação', async () => {
  const h = harness(); h.context.assistantOpen = false; h.context.renderAssistant(); h.context.assistantOpen = true;
  const input = h.elements.get('#project-chat-message'); input.value = 'Pergunta';
  // O time pode executar uma demanda enquanto a coordenadora recebe uma pergunta.
  h.context.state.active = { taskId: 'card-A', role: 'dev' }; h.context.state.teamBusy = true;
  const first = h.context.sendAssistantMessage('Pergunta');
  await h.context.sendAssistantMessage('Pergunta');
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].options.headers['X-Project-Id'], 'project-A');
  assert.equal(JSON.parse(h.requests[0].options.body).agentRole, 'coordinator');
  input.value = 'Próxima pergunta';
  h.respond(0, { ok: true }); await tick();
  h.respond(1, { messages: [], busy: false }); await first;
  assert.equal(input.value, 'Próxima pergunta');
  assert.equal(h.context.assistantSending, false);
});

test('envio tardio não apaga rascunho de outro contexto', async () => {
  const h = harness(); h.context.assistantOpen = false; h.context.renderAssistant();
  const input = h.elements.get('#project-chat-message'); input.value = 'Original';
  const pending = h.context.sendAssistantMessage('Original');
  h.context.chatTaskId = 'card-A'; h.context.renderAssistant(); input.value = 'Rascunho do card';
  h.respond(0, { ok: true }); await pending;
  assert.equal(input.value, 'Rascunho do card');
});

test('mobile usa modal com fundo inerte e recupera foco ao recolher', () => {
  const h = harness(); h.context.window.matchMedia = () => ({ matches: false });
  h.context.assistantOpen = false; h.context.renderAssistant();
  h.context.openAssistant();
  assert.ok(h.regions.every(region => region.inert));
  assert.equal(h.elements.get('#orbit-assistant-backdrop').hidden, false);
  assert.equal(h.context.document.activeElement, h.elements.get('#project-chat-message'));
  h.context.closeAssistant();
  assert.ok(h.regions.every(region => !region.inert));
  assert.equal(h.context.document.activeElement, h.elements.get('#orbit-assistant-launcher'));
});
