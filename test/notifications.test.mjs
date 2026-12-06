import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../lib/accounts.mjs';
import { Notifications } from '../lib/notifications.mjs';
import { handleNotifications } from '../lib/notification-routes.mjs';
import { createNotificationsUI } from '../public/notifications-ui.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-notify-'));
  const accounts = new Accounts(directory);
  const a = accounts.createUser({ username: 'alice', displayName: 'Alice', password: 'test-password-alice' }, true);
  const b = accounts.createUser({ username: 'bruno', displayName: 'Bruno', password: 'test-password-bruno' });
  let time = Date.parse('2026-12-06T12:00:00Z'); let calls = []; let updates = []; let mode = 'success'; let updateId = 0;
  const options = { env: { ORBIT_TELEGRAM_BOT_TOKEN: '123456:synthetic_token_for_tests_only' }, now: () => time, fetchImpl: async (url, request) => {
    const method = url.split('/').at(-1); const payload = JSON.parse(request.body); calls.push({ method, payload });
    if (mode === 'timeout') { throw new Error('token-and-secret-never-return'); }
    if (mode === 'rejected') { return { ok: false, status: 401, json: async () => ({ description: 'secret-not-returned' }) }; }
    return { ok: true, status: 200, json: async () => ({ ok: true, result: method === 'getUpdates' ? updates.filter(item => item.update_id >= payload.offset).slice(0, payload.limit) : { message_id: 1 } }) };
  } };
  let service = new Notifications(accounts, options);
  t.after(async () => { accounts.close(); await rm(directory, { recursive: true, force: true }); });
  async function link(user = a, id = 12345678) {
    const result = service.beginLink(user);
    updates = [{ update_id: ++updateId, message: { text: result.command, date: Math.floor(time / 1000), chat: { id, type: 'private' }, from: { id } } }];
    assert.equal((await service.checkLink(user)).linked, true);
  }
  return { accounts, a, b, options, get service() { return service; }, calls, link, setTime(value) { time = Date.parse(value); }, setMode(value) { mode = value; }, setUpdates(value) { updates = value.map(item => ({ ...item, update_id: ++updateId })); }, restart() { service = new Notifications(accounts, options); } };
}

test('notificações são opt-in e configuração/status não vazam token', async t => {
  const f = await fixture(t);
  const state = f.service.status(f.a);
  assert.equal(state.configured, true); assert.equal(state.preferences.enabled, false); assert.equal(state.preferences.time, '09:00');
  assert.ok(!JSON.stringify(state).includes('synthetic'));
  assert.equal(new Notifications(f.accounts, { env: {} }).status(f.a).configured, false);
  assert.throws(() => f.service.savePreferences(f.a, { enabled: true, time: '09:00' }));
  assert.throws(() => f.service.savePreferences(f.a, { enabled: false, time: '25:01' }));
  assert.throws(() => f.service.savePreferences(f.a, { enabled: false, time: '09:00', chatId: '12345678' }));
  assert.throws(() => f.service.savePreferences(f.a, { enabled: false, time: '09:00', timezone: 'UTC' }));
  await f.service.tick(); assert.equal(f.calls.length, 0);
});
test('pareamento prova código do usuário, chat privado e expiração', async t => {
  const f = await fixture(t); const start = f.service.beginLink(f.a);
  const message = { text: start.command, date: Date.parse('2026-12-06T12:00:00Z') / 1000, chat: { id: -12345, type: 'group' }, from: { id: 12345678 } };
  f.setUpdates([{ message }]); assert.equal((await f.service.checkLink(f.a)).linked, false);
  assert.equal(f.service.status(f.b).preferences.chatId, '');
  await assert.rejects(f.service.checkLink(f.b));
  f.setTime('2026-12-06T12:11:00Z'); await assert.rejects(f.service.checkLink(f.a), /expirou/);
  await f.link();
  assert.equal(f.service.status(f.a).preferences.chatId, '12345678');
  assert.equal(f.service.status(f.a).preferences.enabled, false);
  const other = f.service.beginLink(f.b);
  f.setUpdates([{ message: { ...message, text: other.command, date: Date.parse('2026-12-06T12:11:00Z') / 1000, chat: { id: 12345678, type: 'private' } } }]);
  await assert.rejects(f.service.checkLink(f.b), /outra conta/);
});
test('teste é explícito, por usuário e uma tentativa por minuto', async t => {
  const f = await fixture(t); await assert.rejects(f.service.test(f.a)); await f.link();
  assert.deepEqual(await f.service.test(f.a), { status: 'accepted' });
  assert.equal((await f.service.test(f.a)).status, 'already-attempted');
  await assert.rejects(f.service.test(f.b));
  const sends = f.calls.filter(call => call.method === 'sendMessage');
  assert.equal(sends.length, 1); assert.equal(sends[0].payload.chat_id, '12345678');
  assert.equal(sends[0].payload.protect_content, true);
});
test('digest respeita data/fuso, visibilidade, conclusão e idempotência persistida', async t => {
  const f = await fixture(t); await f.link();
  f.service.savePreferences(f.a, { enabled: true, time: '09:00' });
  f.accounts.saveTask(f.a, { title: 'segredo pessoal não enviar', notes: 'licença secreta', dueDate: '2026-12-06', important: true });
  f.accounts.saveTask(f.a, { title: 'Atrasada', dueDate: '2026-12-05' });
  f.accounts.saveTask(f.a, { title: 'Concluída', dueDate: '2026-12-05', status: 'done' });
  f.accounts.saveTask(f.b, { title: 'Privada de Bruno', dueDate: '2026-12-05' });
  const folder = f.accounts.createFolder(f.b, { name: 'Compartilhada', shared: true });
  f.accounts.saveTask(f.b, { title: 'Visível', dueDate: '2026-12-06', folderId: folder.id });
  f.setTime('2026-12-06T11:59:00Z'); await f.service.tick();
  assert.equal(f.calls.filter(call => call.method === 'sendMessage').length, 0);
  f.setTime('2026-12-06T12:00:00Z'); await f.service.tick();
  f.restart(); await f.service.tick();
  const sends = f.calls.filter(call => call.method === 'sendMessage'); assert.equal(sends.length, 1);
  assert.match(sends[0].payload.text, /Atrasadas: 1/); assert.match(sends[0].payload.text, /Para hoje: 2/);
  assert.ok(!sends[0].payload.text.includes('segredo')); assert.ok(!sends[0].payload.text.includes('Bruno'));
});
test('timeout permanece unknown e não repete automaticamente após reinício', async t => {
  const f = await fixture(t); await f.link(); f.service.savePreferences(f.a, { enabled: true, time: '09:00' });
  f.accounts.saveTask(f.a, { title: 'Task', dueDate: '2026-12-06' });
  f.setMode('timeout'); await f.service.tick(); f.restart(); await f.service.tick();
  assert.equal(f.calls.filter(call => call.method === 'sendMessage').length, 1);
  assert.equal(f.service.status(f.a).status.last, 'unknown');
  assert.ok(!JSON.stringify(f.service.status(f.a)).includes('secret'));
});
test('notificação de run vai somente ao solicitante e não inclui resultado', async t => {
  const f = await fixture(t); await f.link(); f.service.savePreferences(f.a, { enabled: true, time: '09:00' });
  const context = { project: { id: 'p1', ownerId: f.a.id }, store: { state: { tasks: [{ id: 'task', status: 'approval' }] } } };
  const run = { id: 'run', taskId: 'task', requestedBy: f.a.id, status: 'completed', result: 'SEGREDO', log: 'SEGREDO' };
  assert.equal((await f.service.notifyRun(f.b, context, run)).status, 'ignored');
  assert.equal((await f.service.notifyRun(f.a, context, run)).status, 'accepted');
  assert.equal((await f.service.notifyRun(f.a, context, run)).status, 'already-attempted');
  const text = f.calls.find(call => call.method === 'sendMessage').payload.text;
  assert.match(text, /aprovação/); assert.ok(!text.includes('SEGREDO'));
});
test('rotas de notificações são globais e exigem usuário', async t => {
  const f = await fixture(t); let result;
  const base = { res: {}, send: (_res, code, data) => { result = { code, data }; }, service: f.service };
  assert.equal(await handleNotifications({ ...base, req: { method: 'GET' }, url: new URL('http://localhost/api/notifications') }), true);
  assert.equal(result.code, 401);
  await handleNotifications({ ...base, user: f.a, req: { method: 'GET' }, url: new URL('http://localhost/api/notifications') });
  assert.equal(result.data.preferences.enabled, false);
  await handleNotifications({ ...base, user: f.a, req: { method: 'POST' }, url: new URL('http://localhost/api/notifications/preferences'), input: { enabled: false, time: '10:30' } });
  assert.equal(result.data.preferences.time, '10:30');
  assert.equal(await handleNotifications({ ...base, req: { method: 'GET' }, url: new URL('http://localhost/api/other') }), false);
});
test('pareamento percorre mais de cem updates e preserva outros usuários e cursor', async t => {
  const f = await fixture(t);
  const a = f.service.beginLink(f.a); const b = f.service.beginLink(f.b);
  const message = (command, id) => ({ text: command, date: Date.parse('2026-12-06T12:00:00Z') / 1000, chat: { id, type: 'private' }, from: { id } });
  const updates = Array.from({ length: 110 }, () => ({ message: { text: 'irrelevante' } }));
  updates[3] = { message: message(b.command, 87654321) }; updates.push({ message: message(a.command, 12345678) });
  f.setUpdates(updates);
  assert.equal((await f.service.checkLink(f.a)).linked, true);
  assert.equal(f.service.status(f.b).preferences.chatId, '87654321');
  assert.equal(f.calls.filter(call => call.method === 'getUpdates').length, 2);
  const cursor = f.accounts.db.prepare('SELECT update_offset FROM notification_cursor').get().update_offset;
  assert.equal(cursor, 112); f.restart();
  const again = f.service.beginLink(f.a); f.setUpdates([{ message: message(again.command, 12345678) }]);
  assert.equal((await f.service.checkLink(f.a)).linked, true);
  assert.equal(f.calls.at(-1).payload.offset, cursor);
});
test('encerramento aguarda envio e bloqueia novos ticks e avisos', async t => {
  const f = await fixture(t); await f.link();
  let release; let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const service = new Notifications(f.accounts, { ...f.options, fetchImpl: async () => { entered(); await gate; return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) }; } });
  const sending = service.test(f.a); await started;
  let closed = false; const closing = service.close().then(() => { closed = true; });
  await Promise.resolve(); assert.equal(closed, false);
  assert.equal((await service.tick()).status, 'closed');
  assert.equal((await service.notifyRun(f.a, {}, {})).status, 'closed');
  release(); assert.equal((await sending).status, 'accepted'); await closing; assert.equal(closed, true);
});
test('interrupção deixa ledger desconhecido e outcome bloqueado gera atenção', async t => {
  const f = await fixture(t); await f.link(); f.service.savePreferences(f.a, { enabled: true, time: '09:00' });
  f.accounts.db.prepare('INSERT INTO notification_ledger VALUES(?,?,?,?,?)').run(f.a.id, 'unfinished', 'sending', '2026-12-06T12:00:00Z', '2026-12-06T12:00:00Z');
  f.restart(); assert.equal(f.service.status(f.a).status.last, 'unknown');
  assert.equal(f.accounts.db.prepare('SELECT status FROM notification_ledger WHERE event_key=?').get('unfinished').status, 'unknown');
  const context = { project: { id: 'p1', ownerId: f.a.id }, store: { state: { tasks: [{ id: 'task', status: 'approval' }] } } };
  await f.service.notifyRun(f.a, context, { id: 'blocked', taskId: 'task', requestedBy: f.a.id, status: 'completed', result: { outcome: 'needs_changes' } });
  assert.match(f.calls.at(-1).payload.text, /atenção/);
});

test('admin conecta bot sem reinício, persiste e recarrega sem devolver segredo', async t => {
  const f = await fixture(t); const token = '987654:synthetic_private_key_never_returned';
  const fetchImpl = async (url, request) => url.endsWith('/getMe')
    ? { ok: true, status: 200, json: async () => ({ ok: true, result: { id: 987654, is_bot: true, username: 'orbit_test_bot', first_name: 'Orbit teste' } }) }
    : f.options.fetchImpl(url, request);
  const service = new Notifications(f.accounts, { ...f.options, env: {}, fetchImpl });
  await assert.rejects(service.configureBot(f.b, { token }), /administrador/);
  assert.equal(service.status(f.a).configured, false);
  const configured = await service.configureBot(f.a, { token });
  assert.equal(configured.configured, true); assert.equal(configured.configurationSource, 'local');
  assert.equal(configured.bot.url, 'https://t.me/orbit_test_bot');
  assert.equal(configured.canConfigure, true); assert.equal(service.status(f.b).canConfigure, false);
  assert.ok(!JSON.stringify(configured).includes(token));
  const saved = JSON.parse(await readFile(join(f.accounts.databasePath, '..', 'telegram-bot.json'), 'utf8'));
  assert.equal(saved.token, token);
  const restarted = new Notifications(f.accounts, { ...f.options, env: {}, fetchImpl });
  assert.equal(restarted.status(f.a).configured, true);
  assert.equal(restarted.status(f.a).bot.username, 'orbit_test_bot');
  assert.ok(!JSON.stringify(await restarted.checkBot(f.b)).includes(token));
  assert.equal(f.calls.filter(call => call.method === 'sendMessage').length, 0);
});

test('configuração recusa token inválido, erro do provedor e ambiente prioritário sem vazar segredo', async t => {
  const f = await fixture(t); const token = '999999:synthetic_private_key_never_returned';
  await assert.rejects(f.service.configureBot(f.a, { token }), /ORBIT_TELEGRAM_BOT_TOKEN/);
  const service = new Notifications(f.accounts, { ...f.options, env: {} });
  await assert.rejects(service.configureBot(f.a, { token: 'inválido' }), /token completo/);
  f.setMode('rejected');
  await assert.rejects(service.configureBot(f.a, { token }), error => !error.message.includes(token) && !error.message.includes('secret-not-returned'));
  assert.equal(service.status(f.a).configured, false);
  await assert.rejects(readFile(join(f.accounts.databasePath, '..', 'telegram-bot.json')), { code: 'ENOENT' });
  let result;
  await handleNotifications({ req: { method: 'POST' }, res: {}, url: new URL('http://localhost/api/notifications/bot'), user: f.b, input: { token }, service, send: (_res, code, data) => { result = { code, data }; } });
  assert.equal(result.code, 403); assert.ok(!JSON.stringify(result).includes(token));
});

test('rotação mantém vínculos e cursor do mesmo bot e bloqueia trocar seu ID', async t => {
  const f = await fixture(t); let botId = 987654;
  const fetchImpl = async (url, request) => url.endsWith('/getMe')
    ? { ok: true, status: 200, json: async () => ({ ok: true, result: { id: botId, is_bot: true, username: 'orbit_test_bot' } }) }
    : f.options.fetchImpl(url, request);
  let service = new Notifications(f.accounts, { ...f.options, env: {}, fetchImpl });
  await service.configureBot(f.a, { token: '987654:synthetic_initial_token_for_tests' });
  await f.link();
  service = new Notifications(f.accounts, { ...f.options, env: {}, fetchImpl });
  const cursor = f.accounts.db.prepare('SELECT update_offset FROM notification_cursor').get().update_offset;
  await service.configureBot(f.a, { token: '987654:synthetic_rotated_token_for_tests' });
  assert.equal(service.status(f.a).preferences.chatId, '12345678');
  assert.equal(f.accounts.db.prepare('SELECT update_offset FROM notification_cursor').get().update_offset, cursor);
  botId = 123456;
  await assert.rejects(service.configureBot(f.a, { token: '123456:synthetic_other_bot_for_tests' }), /outro bot/);
  const saved = JSON.parse(await readFile(join(f.accounts.databasePath, '..', 'telegram-bot.json'), 'utf8'));
  assert.equal(saved.bot.id, '987654'); assert.match(saved.token, /rotated/);
});

test('wizard diferencia variável presente de bot verificado e oferece configuração admin', async () => {
  const state = { configured: true, canConfigure: true, configurationSource: 'environment', bot: null, preferences: { chatId: '', enabled: false, time: '09:00' }, status: { last: 'never' } };
  const target = { innerHTML: '', addEventListener() {}, removeEventListener() {}, querySelector() { return null; } };
  const ui = createNotificationsUI({ apiFetch: async () => ({ ok: true, json: async () => state }), escape: value => String(value ?? ''), toast() {} });
  try {
    await ui.mount(target);
    assert.match(target.innerHTML, /Verifique o bot/);
    assert.match(target.innerHTML, /Verificar bot e mostrar contato/);
    assert.equal((target.innerHTML.match(/notifications-number/g) || []).length, 4);
    assert.ok(!target.innerHTML.includes('name="token"'));
    state.configured = false; state.configurationSource = 'none';
    ui.destroy(); await ui.mount(target);
    assert.match(target.innerHTML, /name="token" type="password"/);
    assert.match(target.innerHTML, /Salvar e conectar bot/);
    assert.match(target.innerHTML, /Copiar \/newbot/);
    assert.match(target.innerHTML, /sem criptografia própria/);
  } finally { ui.destroy(); }
});
