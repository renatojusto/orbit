import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../lib/accounts.mjs';
import { Notifications } from '../lib/notifications.mjs';
import { TelegramChat } from '../lib/telegram-chat.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-telegram-chat-'));
  const accounts = new Accounts(directory);
  const user = accounts.createUser({ username: 'alice', displayName: 'Alice', password: 'test-telegram-password' }, true);
  const other = accounts.createUser({ username: 'bruno', displayName: 'Bruno', password: 'test-telegram-password' });
  let updates = [], sequence = 0; const sent = [], calls = [];
  const notifications = new Notifications(accounts, { env: { ORBIT_TELEGRAM_BOT_TOKEN: '123456:synthetic_token_for_tests_only' }, fetchImpl: async (url, req) => {
    const body = JSON.parse(req.body), method = url.split('/').at(-1);
    if (method === 'sendMessage') sent.push(body);
    return { ok: true, json: async () => ({ ok: true, result: method === 'getUpdates' ? updates.filter(u => u.update_id >= body.offset) : { message_id: sent.length } }) };
  } });
  notifications.preference(user); notifications.preference(other);
  accounts.db.prepare('UPDATE notification_preferences SET chat_id=? WHERE user_id=?').run('12345678', user.id);
  accounts.db.prepare('UPDATE notification_preferences SET chat_id=? WHERE user_id=?').run('87654321', other.id);
  let visible = [{ id: 'orbit', name: 'Orbit', ownerId: user.id }];
  const context = { project: visible[0], store: { state: { settings: { paused: false }, tasks: [{ id: 't', title: 'Demanda', status: 'backlog' }] } } };
  const projects = { visible: u => visible.filter(p => p.ownerId === u.id), project: (id, u) => { const p = projects.visible(u).find(p => p.id === id); if (!p) throw Error('Sem acesso'); return p; }, context: async () => context };
  const chats = { active: null, send: async (u, ctx, input) => { calls.push({ user: u.id, project: ctx.project.id, input }); return { completion: Promise.resolve({ reply: '✓ PO acionado com o fluxo do Orbit.' }) }; } };
  const service = new TelegramChat({ notifications, accounts, projects, chats });
  const push = (text, options = {}) => { updates.push({ update_id: ++sequence, message: { text, date: Math.floor(Date.now() / 1000), chat: { id: 12345678, type: 'private' }, from: { id: 12345678 }, ...options } }); };
  t.after(async () => { await service.close(); await notifications.close(); accounts.close(); await rm(directory, { recursive: true, force: true }); });
  return { accounts, user, other, notifications, service, chats, calls, sent, push, revoke: () => { visible = []; } };
}

test('Telegram seleciona projeto e usa a mesma coordenadora; respostas independem dos avisos opt-in', async t => {
  const f = await fixture(t);
  f.push('/projetos'); await f.service.tick(); assert.match(f.sent.at(-1).text, /1. Orbit/);
  f.push('/projeto 1'); await f.service.tick();
  f.push('Acione o PO na primeira demanda'); await f.service.tick();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].user, f.user.id);
  assert.deepEqual(f.calls[0].input, { message: 'Acione o PO na primeira demanda', agentRole: 'coordinator' });
  assert.match(f.sent.at(-1).text, /PO acionado/);
  await f.service.tick(); assert.equal(f.calls.length, 1);
  assert.equal(f.accounts.db.prepare('SELECT text FROM telegram_inbox WHERE update_id=3').get().text, '');
});

test('mensagens de grupo, desconhecido, bot e remetente diferente não entram na fila', async t => {
  const f = await fixture(t);
  f.push('/projetos', { chat: { id: 12345678, type: 'group' } });
  f.push('/projetos', { from: { id: 99999999 } });
  f.push('/projetos', { from: { id: 12345678, is_bot: true } });
  f.push('/projetos', { chat: { id: 99999999, type: 'private' }, from: { id: 99999999 } });
  f.push('/projetos', { date: Math.floor(Date.now()/1000) - 700 });
  await f.service.tick(); assert.equal(f.sent.length, 0);
  assert.equal(f.accounts.db.prepare('SELECT count(*) AS n FROM telegram_inbox').get().n, 0);
});

test('cada usuário seleciona seu contexto e perda de acesso impede ações futuras', async t => {
  const f = await fixture(t);
  f.push('/projeto 1'); await f.service.tick();
  f.push('/status', { chat: { id: 87654321, type: 'private' }, from: { id: 87654321 } }); await f.service.tick();
  assert.match(f.sent.at(-1).text, /Selecione o projeto/);
  f.revoke(); f.push('Inicie o desenvolvimento'); await f.service.tick();
  assert.equal(f.calls.length, 0); assert.match(f.sent.at(-1).text, /Selecione o projeto/);
});

test('chat ocupado mantém fila; vínculo revogado e comando expirado não executam', async t => {
  const f = await fixture(t);
  f.push('/projeto 1'); await f.service.tick();
  f.chats.active = {}; f.push('Inicie o PO'); await f.service.tick(); assert.equal(f.calls.length, 0);
  f.chats.active = null;
  f.accounts.db.prepare('UPDATE telegram_inbox SET created_at=? WHERE update_id=2').run(new Date(Date.now()-700000).toISOString());
  await f.service.tick(); assert.match(f.sent.at(-1).text, /não foi executada/); assert.equal(f.calls.length, 0);
  f.push('Inicie o PO'); await f.notifications.pollUpdates();
  f.accounts.db.prepare('UPDATE notification_preferences SET chat_id=NULL WHERE user_id=?').run(f.user.id);
  await f.service.tick(); assert.equal(f.calls.length, 0);
});

test('reinício nunca reexecuta comando cujo resultado pode ser incerto', async t => {
  const f = await fixture(t);
  f.push('/projeto 1'); await f.service.tick();
  f.push('Crie uma demanda'); await f.notifications.pollUpdates();
  f.accounts.db.prepare("UPDATE telegram_inbox SET status='processing' WHERE update_id=2").run();
  const second = new Notifications(f.accounts, { env: {} });
  await f.service.tick(); assert.equal(f.calls.length, 0);
  assert.equal(f.accounts.db.prepare('SELECT status FROM telegram_inbox WHERE update_id=2').get().status, 'interrupted');
  await second.close();
});

test('tarefas e ajuda não precisam de projeto; comandos desconhecidos não viram ações', async t => {
  const f = await fixture(t);
  f.push('/ajuda'); await f.service.tick(); assert.match(f.sent.at(-1).text, /coordenadora/);
  f.push('/tarefas'); await f.service.tick(); assert.match(f.sent.at(-1).text, /tarefas pessoais abertas/);
  f.push('/shell apagar'); await f.service.tick(); assert.match(f.sent.at(-1).text, /Comando desconhecido/);
  assert.equal(f.calls.length, 0);
});
