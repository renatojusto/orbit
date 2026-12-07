import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const hashToken = token => createHash('sha256').update(token).digest('hex');
const stamp = () => new Date().toISOString();
export function normalizeLabels(value) {
  const input = Array.isArray(value) ? value : String(value || '').split(',');
  const values = [...new Map(input.map(label => String(label).normalize('NFC').trim().replace(/\s+/g, ' ')).filter(Boolean).map(label => [label.toLocaleLowerCase('pt-BR'), label])).values()];
  if (values.length > 12 || values.some(label => label.length > 40)) { throw new Error('Use até 12 labels de até 40 caracteres.'); }
  return values;
}
export class Accounts {
  constructor(directory) {
    mkdirSync(directory, { recursive: true });
    this.databasePath = join(directory, 'orbit.sqlite');
    this.db = new DatabaseSync(this.databasePath);
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL, admin INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, shared INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS personal_tasks(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), folder_id TEXT REFERENCES folders(id), project_id TEXT, title TEXT NOT NULL, notes TEXT NOT NULL, due_date TEXT, important INTEGER NOT NULL DEFAULT 0, priority TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS personal_task_owner ON personal_tasks(owner_id, due_date);
      CREATE INDEX IF NOT EXISTS personal_task_folder ON personal_tasks(folder_id);`);
    if (!this.db.prepare('PRAGMA table_info(personal_tasks)').all().some(column => column.name === 'labels_json')) {
      this.db.exec("ALTER TABLE personal_tasks ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'");
    }
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    this.failures = new Map();
  }
  hasUsers() { return this.db.prepare('SELECT count(*) AS n FROM users').get().n > 0; }
  safeUser(row) { return row ? { id: row.id, username: row.username, displayName: row.display_name, admin: Boolean(row.admin) } : null; }
  createUser(input, admin = false) {
    const username = String(input.username || '').trim().toLowerCase();
    const displayName = String(input.displayName || '').trim();
    const password = String(input.password || '');
    if (!/^[a-z0-9_.-]{3,60}$/.test(username) || !displayName || displayName.length > 80 || password.length < 10 || password.length > 200) { throw new Error('Informe nome, usuário (3–60 caracteres) e senha com 10–200 caracteres.'); }
    if (this.db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) { throw new Error('Este usuário já existe.'); }
    const salt = randomBytes(16).toString('hex');
    const row = { id: randomUUID(), username, display_name: displayName, salt, password_hash: scryptSync(password, salt, 64).toString('hex'), admin: admin ? 1 : 0 };
    this.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?)').run(row.id, username, displayName, salt, row.password_hash, row.admin, stamp());
    return this.safeUser(row);
  }
  authenticate(username, password, address = 'local') {
    const attempts = this.failures.get(address);
    if (attempts && attempts.count >= 10 && Date.now() - attempts.at < 300000) { throw new Error('Muitas tentativas. Aguarde cinco minutos.'); }
    const row = this.db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim().toLowerCase());
    const candidate = scryptSync(String(password || '').slice(0, 200), row?.salt || 'invalid-user-salt', 64);
    if (!row || !timingSafeEqual(candidate, Buffer.from(row.password_hash, 'hex'))) {
      const previous = attempts && Date.now() - attempts.at < 300000 ? attempts.count : 0;
      this.failures.set(address, { count: previous + 1, at: Date.now() });
      throw new Error('Usuário ou senha incorretos.');
    }
    this.failures.delete(address);
    return this.safeUser(row);
  }
  session(user) {
    const token = randomBytes(32).toString('hex');
    this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hashToken(token), user.id, Date.now() + 7 * 86400000);
    return token;
  }
  changePassword(user, input, currentToken, address = 'local') {
    const active = this.db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?').get(hashToken(currentToken), user.id, Date.now());
    if (!active) throw new Error('Sua sessão expirou. Entre novamente para alterar a senha.');
    const { currentPassword, newPassword, confirmPassword } = input;
    if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 200) throw new Error('Informe sua senha atual.');
    if (typeof newPassword !== 'string' || newPassword.length < 10 || newPassword.length > 200) throw new Error('A nova senha deve ter de 10 a 200 caracteres.');
    if (newPassword !== confirmPassword) throw new Error('A confirmação não corresponde à nova senha.');
    this.authenticate(user.username, currentPassword, `password-change:${user.id}:${address}`);
    if (newPassword === currentPassword) throw new Error('Escolha uma senha diferente da atual.');
    const salt = randomBytes(16).toString('hex');
    const passwordHash = scryptSync(newPassword, salt, 64).toString('hex');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE users SET salt=?,password_hash=? WHERE id=?').run(salt, passwordHash, user.id);
      this.db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(user.id, hashToken(currentToken));
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return { ok: true, message: 'Senha alterada. As outras sessões foram encerradas; você continua conectado neste navegador.' };
  }
  tokenFromRequest(req) { return req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('orbit_session='))?.slice(14) || ''; }
  current(req) {
    const token = this.tokenFromRequest(req);
    if (!/^[a-f0-9]{64}$/.test(token)) { return null; }
    return this.safeUser(this.db.prepare('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?').get(hashToken(token), Date.now()));
  }
  logout(req) { const token = this.tokenFromRequest(req); this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token)); }
  users() { return this.db.prepare('SELECT id, username, display_name, admin FROM users ORDER BY display_name').all().map(row => this.safeUser(row)); }
  folders(user) { return this.db.prepare('SELECT id, owner_id AS ownerId, name, shared FROM folders WHERE owner_id=? OR shared=1 ORDER BY name').all(user.id).map(folder => ({ ...folder, shared: Boolean(folder.shared) })); }
  createFolder(user, input) {
    const name = String(input.name || '').trim(); if (!name || name.length > 100) { throw new Error('Informe um nome de pasta com até 100 caracteres.'); }
    const id = randomUUID();
    this.db.prepare('INSERT INTO folders VALUES (?, ?, ?, ?, ?)').run(id, user.id, name, input.shared === true ? 1 : 0, stamp());
    return { id };
  }
  canUseFolder(user, id) { return !id || Boolean(this.db.prepare('SELECT 1 FROM folders WHERE id=? AND (owner_id=? OR shared=1)').get(id, user.id)); }
  tasks(user) {
    return this.db.prepare(`SELECT t.id, t.owner_id AS ownerId, t.folder_id AS folderId, t.project_id AS projectId, t.title, t.notes, t.due_date AS dueDate, t.important, t.priority, t.status, t.created_at AS createdAt, t.updated_at AS updatedAt, t.labels_json AS labelsJson,
      u.display_name AS ownerName, f.name AS folderName, f.shared AS shared
      FROM personal_tasks t JOIN users u ON u.id=t.owner_id LEFT JOIN folders f ON f.id=t.folder_id
      WHERE (t.folder_id IS NULL AND t.owner_id=?) OR (f.owner_id=? OR f.shared=1)
      ORDER BY t.status, t.important DESC, t.due_date IS NULL, t.due_date, t.created_at DESC`).all(user.id, user.id).map(({ labelsJson, ...task }) => ({ ...task, labels: JSON.parse(labelsJson), important: Boolean(task.important), shared: Boolean(task.shared) }));
  }
  saveTask(user, input, id = null) {
    const previous = id ? this.tasks(user).find(task => task.id === id) : null;
    if (id && !previous) { throw new Error('Tarefa não encontrada.'); }
    const value = { ...previous, ...input };
    const title = String(value.title || '').trim();
    const notes = String(value.notes || '').slice(0, 20000);
    const folderId = value.folderId || null;
    const dueDate = value.dueDate || null;
    if (!title || title.length > 200 || !this.canUseFolder(user, folderId)) { throw new Error('Título ou pasta inválidos.'); }
    if (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(new Date(dueDate).valueOf()) || new Date(dueDate).toISOString().slice(0, 10) !== dueDate)) { throw new Error('Data inválida.'); }
    if (previous && previous.ownerId !== user.id && previous.folderId !== folderId) { throw new Error('Somente o autor pode mover uma tarefa compartilhada.'); }
    const status = ['pending', 'done'].includes(value.status) ? value.status : 'pending';
    const priority = ['normal', 'high', 'low'].includes(value.priority) ? value.priority : 'normal';
    const taskId = id || randomUUID();
    const labels = JSON.stringify(normalizeLabels(value.labels));
    if (previous) {
      this.db.prepare('UPDATE personal_tasks SET folder_id=?,project_id=?,title=?,notes=?,due_date=?,important=?,priority=?,status=?,updated_at=?,labels_json=? WHERE id=?').run(folderId, value.projectId || null, title, notes, dueDate, value.important ? 1 : 0, priority, status, stamp(), labels, taskId);
    } else {
      this.db.prepare('INSERT INTO personal_tasks (id,owner_id,folder_id,project_id,title,notes,due_date,important,priority,status,created_at,updated_at,labels_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(taskId, user.id, folderId, value.projectId || null, title, notes, dueDate, value.important ? 1 : 0, priority, status, stamp(), stamp(), labels);
    }
    return this.tasks(user).find(task => task.id === taskId);
  }
  backup(destination) { this.db.prepare('VACUUM INTO ?').run(destination); }
  close() { this.db.close(); }
}
