import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Exercita a função de produção com respostas HTTP controladas, sem um browser
// ou dependências de DOM. O teste verifica a fronteira assíncrona que causava
// exposição entre sessões e remoção de um editor ainda em uso.
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const start = source.indexOf('async function refreshPersonal() {');
const end = source.indexOf('function renderPersonalList()', start);
assert.ok(start >= 0 && end > start, 'Função de produção não encontrada.');

function harness() {
  const requests = [];
  const filter = { innerHTML: '', value: '' };
  const labels = { innerHTML: '', value: '' };
  let renders = 0;
  let editing = false;
  const errors = [];
  const context = {
    state: { user: { id: 'alice' } },
    personalData: { tasks: [], folders: [] },
    view: 'personal', personalFilter: 'all', labelFilter: '',
    escape: value => value,
    toast: message => { errors.push(message); },
    apiFetch: () => new Promise((resolve, reject) => { requests.push({ resolve, reject }); }),
    renderPersonalList: () => { renders++; },
    document: { querySelector: selector => {
      if (selector === '.inline-task-form') { return editing ? { isConnected: true } : null; }
      if (selector === '#folder-filter') { return filter; }
      if (selector === '#label-filter') { return labels; }
      return null;
    } }
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end) + '\nthis.refresh = refreshPersonal;', context);
  return {
    context, requests, errors,
    get renders() { return renders; },
    set editing(value) { editing = value; },
    respond(index, title) {
      requests[index].resolve({ ok: true, json: async () => ({ tasks: [{ id: title, title, labels: [] }], folders: [] }) });
    }
  };
}

test('resposta de outra sessão não repõe tarefas privadas após logout/login', async () => {
  const h = harness();
  const pending = h.context.refresh();
  h.context.state = { user: { id: 'bruno' } };
  h.context.personalData = { tasks: [], folders: [] };
  h.respond(0, 'Privada da Alice');
  await pending;
  assert.equal(h.context.personalData.tasks.length, 0);
  assert.equal(h.renders, 0);
});

test('apenas a resposta mais recente atualiza tarefas e filtros', async () => {
  const h = harness();
  const first = h.context.refresh();
  const second = h.context.refresh();
  h.respond(1, 'Versão atual'); await second;
  h.respond(0, 'Versão anterior'); await first;
  assert.equal(h.context.personalData.tasks[0].title, 'Versão atual');
  assert.equal(h.renders, 1);
});

test('atualização pendente não reconstrói a lista durante edição inline', async () => {
  const h = harness();
  const pending = h.context.refresh();
  h.editing = true;
  h.respond(0, 'Dados atualizados'); await pending;
  assert.equal(h.context.personalData.tasks[0].title, 'Dados atualizados');
  assert.equal(h.renders, 0);
  h.editing = false;
  const next = h.context.refresh();
  h.respond(1, 'Depois de concluir edição'); await next;
  assert.equal(h.renders, 1);
});

test('falha de uma sessão antiga não apresenta erro no usuário atual', async () => {
  const h = harness();
  const pending = h.context.refresh();
  h.context.state = null;
  h.requests[0].reject(new Error('Falha antiga'));
  await pending;
  assert.deepEqual(h.errors, []);
});

test('salvar restaura somente a própria linha antes do refresh e libera os botões', async () => {
  const listeners = {};
  const inputListeners = {};
  const title = { textContent: 'Título anterior' };
  const input = {
    value: 'Título atualizado',
    addEventListener: (name, callback) => { inputListeners[name] = callback; },
    focus() {}, select() {}, removeAttribute() {}, setCustomValidity() {}
  };
  let attached = false;
  const content = {
    children: [],
    querySelector: () => title,
    replaceWith: () => { attached = true; },
    focus() {}
  };
  const form = {
    dataset: {},
    get isConnected() { return attached; },
    querySelector: () => input,
    replaceWith: () => { attached = false; },
    addEventListener: (name, callback) => { listeners[name] = callback; },
    setAttribute() {}, removeAttribute() {}
  };
  let rowClick;
  const row = {
    querySelector: selector => selector === '.personal-content' ? content : null,
    classList: { add() {}, remove() {} },
    addEventListener: (name, callback) => { rowClick = callback; }
  };
  let finishAction;
  let writes = 0;
  let refreshes = 0;
  let clicks = 0;
  const context = {
    state: { user: { id: 'alice' } }, busy: false,
    personalData: { tasks: [{ id: 'task-1', title: 'Título anterior', dueDate: '2026-12-15', labels: ['Cliente A'] }] },
    escape: value => value,
    document: {
      createElement: () => form,
      querySelector: selector => selector.startsWith('[data-personal-row=') ? row : { click: () => { clicks++; } }
    },
    action: (path, data) => {
      writes++;
      assert.equal(path, 'personal/tasks/task-1');
      assert.deepEqual(Object.keys(data), ['title']);
      return new Promise(resolve => { finishAction = resolve; });
    },
    refreshPersonal: async () => {
      refreshes++;
      assert.equal(attached, false, 'O refresh só ocorre depois de remover o próprio editor.');
    }
  };
  vm.createContext(context);
  const inlineStart = source.indexOf('function inlinePersonalEdit(id) {');
  const inlineEnd = source.indexOf('function personalForm(id)', inlineStart);
  vm.runInContext(source.slice(inlineStart, inlineEnd) + '\nthis.edit = inlinePersonalEdit;', context);
  context.edit('task-1');
  const submit = () => listeners.submit({ preventDefault() {}, stopPropagation() {} });
  submit();
  inputListeners.blur();
  submit();
  assert.equal(writes, 1, 'Enter e blur sobrepostos precisam gerar uma única gravação.');
  finishAction(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(refreshes, 1);
  assert.equal(title.textContent, 'Título atualizado');
  let intercepted = false;
  rowClick({
    target: { closest: () => ({ hasAttribute: name => name === 'data-personal-star' }) },
    preventDefault: () => { intercepted = true; }, stopPropagation() {}
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(intercepted, false, 'Linha restaurada deixa o clique seguir para o handler global.');
  assert.equal(clicks, 0, 'Editor encerrado não deve reenviar o clique.');
});
