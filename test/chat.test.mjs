import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../lib/accounts.mjs';
import { ChatService, buildChatPrompt } from '../lib/chat.mjs';
import { EventEmitter } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { initialState, createTask } from '../lib/store.mjs';
import { ManagementService } from '../lib/management.mjs';

test('histórico de chat fica isolado por usuário, projeto, card e papel', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-chat-'));
  const accounts = new Accounts(directory);
  const chat = new ChatService(accounts, directory);
  try {
    const a = accounts.createUser({ username: 'alice', displayName: 'Alice', password: 'teste-alice-123' }, true);
    const b = accounts.createUser({ username: 'bruno', displayName: 'Bruno', password: 'teste-bruno-123' });
    chat.add(a, 'p1', '', 'coordinator', 'user', 'Geral');
    chat.add(a, 'p1', 'card', 'qa', 'user', 'QA do card');
    chat.add(a, 'p2', '', 'coordinator', 'user', 'Outro projeto');
    chat.add(a, 'p1', '', 'coordinator', 'assistant', 'Resposta');
    assert.deepEqual(chat.history(a, 'p1').messages.map(m => m.content), ['Geral', 'Resposta']);
    assert.equal(chat.history(b, 'p1').messages.length, 0);
    assert.equal(chat.history(a, 'p1', 'card', 'qa').messages[0].content, 'QA do card');
    assert.throws(() => chat.history(a, 'p1', '', 'inexistente'));
    await assert.rejects(chat.send(a, {}, { message: '' }));
    await assert.rejects(chat.send(a, { store: { state: { tasks: [] } } }, { message: 'Oi', taskId: 'ausente' }));
  } finally { await chat.close(); accounts.close(); await rm(directory, { recursive: true, force: true }); }
});

test('chat recebe board, card, memória e apenas resultados fornecidos como aprovados', () => {
  const card = { title: 'Corrigir filtro', body: 'Cliente ACME', status: 'backlog', stage: 0 };
  const prompt = buildChatPrompt({ userMessage: 'Qual próximo passo?', settings: { projectName: 'Projeto A', projectPath: 'C:\\teste', connector: 'github' }, tasks: [card], task: card, history: [{ role: 'user', content: 'Conversa anterior' }], memory: 'Decisão persistida', approved: [{ result: 'Escopo aprovado' }] });
  for (const value of ['Projeto A', 'Corrigir filtro', 'Cliente ACME', 'Conversa anterior', 'Decisão persistida', 'Escopo aprovado', 'Qual próximo passo?']) assert.ok(prompt.includes(value));
});

test('encerramento durante consulta de memória aguarda e impede iniciar provedor', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-chat-close-'));
  const accounts = new Accounts(directory);
  const chat = new ChatService(accounts, directory);
  try {
    let release;
    const memory = new Promise(resolve => { release = resolve; });
    const sending = chat.send({ id: 'a' }, { project: { id: 'p' }, store: { state: { tasks: [], settings: {} } }, memory: { context: () => memory } }, { message: 'Oi' });
    const rejected = assert.rejects(sending, /encerrando/);
    const closing = chat.close();
    release('Contexto');
    await rejected; await closing;
    assert.equal(chat.active, null);
    assert.equal(accounts.db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n, 0);
  } finally { await chat.close(); accounts.close(); await rm(directory, { recursive: true, force: true }); }
});

test('pedido do chat executa delegação real no serviço e recebe parecer na mesma conversa', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-chat-manager-'));
  const accounts = new Accounts(directory);
  let chat;
  try {
    const user = accounts.createUser({ username: 'gestor', displayName: 'Gestor', password: 'teste-gestor-123' }, true);
    const other = accounts.createUser({ username: 'outro', displayName: 'Outro', password: 'teste-outro-123' });
    const state = initialState(); const task = createTask(state, { title: 'Primeira demanda' });
    let finishConsultation;
    const completion = new Promise(resolve => { finishConsultation = resolve; });
    let delegated = false;
    const context = { project: { id: 'p' }, store: { state, save: async () => {} }, memory: { context: async () => '' }, runner: {
      start: async (target, options) => {
        assert.equal(target.id, task.id); assert.equal(options.role, 'po'); assert.equal(options.consultation, true);
        delegated = true; return { id: 'run', role: 'po', completion };
      }
    } };
    const spawn = (command, args) => {
      assert.equal(command, 'codex'); assert.ok(args.includes('--output-schema'));
      assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
      child.stdin.end = prompt => {
        assert.ok(prompt.includes(task.id)); assert.ok(prompt.includes('complexidade'));
        void writeFile(args[args.indexOf('-o') + 1], JSON.stringify({ reply: 'Vou consultar o PO.', actions: [{ type: 'consult_agent', taskId: task.id, role: 'po', instructions: 'Avalie complexidade.' }] })).then(() => child.emit('close', 0));
      };
      return child;
    };
    chat = new ChatService(accounts, directory, spawn);
    chat.management = new ManagementService({ projects: { project: () => {}, hasActiveRun: () => false }, mutate: action => action() });
    await chat.send(user, context, { message: 'Acione o PO para avaliar a complexidade da primeira demanda.' });
    await chat.active.done;
    assert.equal(delegated, true);
    assert.ok(chat.history(user, 'p').messages.at(-1).content.includes('Product Owner acionado'));
    finishConsultation({ role: 'po', status: 'completed', result: { summary: 'Complexidade média', details: 'Duas integrações e critérios pendentes.', nextSteps: ['Confirmar escopo.'] } });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(chat.history(user, 'p').messages.at(-1).content.includes('Complexidade média'));
    assert.equal(chat.history(other, 'p').messages.length, 0);
    assert.equal(task.stage, 0); assert.equal(task.status, 'backlog');
  } finally { await chat?.close(); accounts.close(); await rm(directory, { recursive: true, force: true }); }
});
