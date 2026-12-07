import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../lib/accounts.mjs';

function scenario(action) {
  const directory = mkdtempSync(join(tmpdir(), 'orbit-accounts-'));
  const accounts = new Accounts(directory);
  try {
    const a = accounts.createUser({ username: 'alice', displayName: 'Alice', password: 'teste-alice-123' }, true);
    const b = accounts.createUser({ username: 'bruno', displayName: 'Bruno', password: 'teste-bruno-123' });
    action(accounts, a, b, directory);
  } finally { accounts.close(); rmSync(directory, { recursive: true, force: true }); }
}

test('troca de senha valida senha atual e confirmação sem alterar a conta em falhas', () => scenario((accounts, user) => {
  const token = accounts.session(user), previous = accounts.db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  const valid = { currentPassword: 'teste-alice-123', newPassword: 'senha-nova-teste-456', confirmPassword: 'senha-nova-teste-456' };
  assert.throws(() => accounts.changePassword(user, { ...valid, currentPassword: 'incorreta' }, token));
  assert.throws(() => accounts.changePassword(user, { ...valid, confirmPassword: 'diferente' }, token));
  assert.throws(() => accounts.changePassword(user, { ...valid, newPassword: 'curta' }, token));
  assert.throws(() => accounts.changePassword(user, valid, 'token-invalido'));
  assert.equal(accounts.db.prepare('SELECT password_hash FROM users WHERE id=?').get(user.id).password_hash, previous.password_hash);
}));

test('troca preserva sessão atual, revoga outras só da própria conta e persiste hash com novo salt', () => scenario((accounts, user, other, directory) => {
  const current = accounts.session(user), another = accounts.session(user), otherToken = accounts.session(other);
  const req = token => ({ headers: { cookie: 'orbit_session=' + token } });
  const previous = accounts.db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  const result = accounts.changePassword(user, { currentPassword: 'teste-alice-123', newPassword: 'senha-nova-teste-456', confirmPassword: 'senha-nova-teste-456' }, current);
  assert.equal(result.ok, true); assert.equal(accounts.current(req(current)).id, user.id);
  assert.equal(accounts.current(req(another)), null); assert.equal(accounts.current(req(otherToken)).id, other.id);
  const updated = accounts.db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  assert.notEqual(updated.salt, previous.salt); assert.notEqual(updated.password_hash, previous.password_hash);
  assert.notEqual(updated.password_hash, 'senha-nova-teste-456');
  assert.throws(() => accounts.authenticate(user.username, 'teste-alice-123'));
  const reopened = new Accounts(directory);
  try { assert.equal(reopened.authenticate(user.username, 'senha-nova-teste-456').id, user.id); } finally { reopened.close(); }
}));

test('falha ao revogar sessões desfaz a troca de senha inteira', () => scenario((accounts, user) => {
  const token = accounts.session(user), another = accounts.session(user);
  accounts.db.exec("CREATE TRIGGER simulate_session_failure BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT,'Simulated failure'); END");
  assert.throws(() => accounts.changePassword(user, { currentPassword: 'teste-alice-123', newPassword: 'senha-nova-teste-456', confirmPassword: 'senha-nova-teste-456' }, token));
  assert.equal(accounts.authenticate(user.username, 'teste-alice-123').id, user.id);
  assert.ok(accounts.current({ headers: { cookie: 'orbit_session=' + another } }));
}));

test('edição somente de título preserva labels, data e importante', () => scenario((accounts, user) => {
  const task = accounts.saveTask(user, { title: 'Inicial', labels: ['Cliente: ACME', 'financeiro', 'Cliente: ACME'], dueDate: '2026-12-10', important: true });
  const edited = accounts.saveTask(user, { title: 'Editado na linha' }, task.id);
  assert.deepEqual(edited.labels, ['Cliente: ACME', 'financeiro']);
  assert.equal(edited.dueDate, '2026-12-10');
  assert.equal(edited.important, true);
}));
test('nem administrador recebe tarefas privadas de outra pessoa', () => scenario((accounts, admin, member) => {
  accounts.saveTask(member, { title: 'Só do membro', important: true, dueDate: '2026-12-08' });
  assert.equal(accounts.tasks(admin).length, 0);
  assert.equal(accounts.tasks(member).length, 1);
  assert.throws(() => accounts.authenticate('bruno', 'incorreta'));
  assert.equal(accounts.authenticate('BRUNO', 'teste-bruno-123').id, member.id);
}));
test('pastas privadas ficam isoladas e compartilhadas permitem colaboração', () => scenario((accounts, a, b) => {
  const privateFolder = accounts.createFolder(a, { name: 'Pessoal' });
  const sharedFolder = accounts.createFolder(a, { name: 'Equipe', shared: true });
  assert.equal(accounts.folders(b).length, 1);
  assert.throws(() => accounts.saveTask(b, { title: 'Não pode', folderId: privateFolder.id }));
  const shared = accounts.saveTask(a, { title: 'Colaboração', folderId: sharedFolder.id });
  assert.equal(accounts.tasks(b).length, 1);
  accounts.saveTask(b, { status: 'done' }, shared.id);
  assert.equal(accounts.tasks(a)[0].status, 'done');
  assert.throws(() => accounts.saveTask(b, { folderId: null }, shared.id));
  accounts.saveTask(a, { folderId: privateFolder.id }, shared.id);
  assert.equal(accounts.tasks(b).length, 0);
}));
test('data, importante, sessão e armazenamento persistem com segurança', () => scenario((accounts, a) => {
  assert.throws(() => accounts.saveTask(a, { title: 'Data impossível', dueDate: '2026-02-31' }));
  const task = accounts.saveTask(a, { title: 'Prioridade', important: true, priority: 'high', dueDate: '2026-12-12' });
  assert.equal(task.important, true);
  const token = accounts.session(a);
  const request = { headers: { cookie: 'orbit_session=' + token } };
  assert.equal(accounts.current(request).id, a.id);
  const stored = accounts.db.prepare('SELECT * FROM sessions').get();
  assert.notEqual(stored.token_hash, token);
  assert.notEqual(accounts.db.prepare('SELECT password_hash FROM users WHERE id=?').get(a.id).password_hash, 'teste-alice-123');
  accounts.logout(request);
  assert.equal(accounts.current(request), null);
}));
