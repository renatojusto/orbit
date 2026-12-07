import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

const timezone = 'America/Sao_Paulo';
const hash = value => createHash('sha256').update(value).digest('hex');
const privateId = value => typeof value === 'string' && /^[1-9]\d{3,15}$/.test(value);
function localDate(now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now)).map(part => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export class Notifications {
  #token; #fetch; #now; #secretPath; #source; #bot = null;
  constructor(accounts, { env = process.env, fetchImpl = fetch, now = Date.now } = {}) {
    this.accounts = accounts; this.db = accounts.db; this.#token = env.ORBIT_TELEGRAM_BOT_TOKEN; this.#fetch = fetchImpl; this.#now = now; this.busy = false; this.closing = false; this.pending = new Set();
    this.#secretPath = join(dirname(accounts.databasePath), 'telegram-bot.json');
    this.#source = this.#token ? 'environment' : 'none';
    if (!this.#token) {
      try { const saved = JSON.parse(readFileSync(this.#secretPath, 'utf8')); this.#token = saved.token; this.#source = 'local'; if (saved.bot?.id && /^[A-Za-z0-9_]{5,32}$/.test(saved.bot.username || '')) { this.#bot = { id: String(saved.bot.id), username: saved.bot.username, name: String(saved.bot.name || '').slice(0, 100), url: `https://t.me/${saved.bot.username}` }; } } catch { /* Primeira configuração acontece pela interface. */ }
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS notification_preferences(
      user_id TEXT PRIMARY KEY REFERENCES users(id), chat_id TEXT UNIQUE, enabled INTEGER NOT NULL DEFAULT 0,
      digest_time TEXT NOT NULL DEFAULT '09:00', timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
      last_status TEXT NOT NULL DEFAULT '', last_at TEXT, link_hash TEXT, link_expires INTEGER, link_started INTEGER);
      CREATE TABLE IF NOT EXISTS notification_ledger(
      user_id TEXT NOT NULL REFERENCES users(id), event_key TEXT NOT NULL, status TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id,event_key));
      CREATE TABLE IF NOT EXISTS notification_cursor(id INTEGER PRIMARY KEY CHECK(id=1), update_offset INTEGER NOT NULL);
      INSERT OR IGNORE INTO notification_cursor VALUES(1,0);`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS telegram_inbox(update_id INTEGER PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),chat_id TEXT NOT NULL,text TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS telegram_context(user_id TEXT PRIMARY KEY REFERENCES users(id),project_id TEXT NOT NULL);`);
    // Never replay a managerial command whose execution may have completed before a crash.
    this.db.prepare("UPDATE telegram_inbox SET status='interrupted' WHERE status='processing'").run();
    // A process interruption can happen after the provider accepted a message.
    this.db.prepare("UPDATE notification_preferences SET last_status='unknown',last_at=? WHERE user_id IN (SELECT user_id FROM notification_ledger WHERE status='sending')").run(new Date(this.#now()).toISOString());
    this.db.prepare("UPDATE notification_ledger SET status='unknown' WHERE status='sending'").run();
    // Track entire public operations, including their post-network SQLite writes.
    for (const name of ['configureBot', 'checkBot', 'checkLink', 'pollUpdates', 'deliver', 'test', 'tick', 'notifyRun']) {
      const action = this[name].bind(this);
      this[name] = (...args) => {
        if (this.closing) { return Promise.resolve({ status: 'closed' }); }
        const pending = Promise.resolve().then(() => action(...args));
        this.pending.add(pending);
        pending.then(() => this.pending.delete(pending), () => this.pending.delete(pending));
        return pending;
      };
    }
  }
  configured() { return typeof this.#token === 'string' && /^\d+:[A-Za-z0-9_-]{20,}$/.test(this.#token); }
  preference(user) {
    this.db.prepare('INSERT OR IGNORE INTO notification_preferences(user_id) VALUES (?)').run(user.id);
    return this.db.prepare('SELECT * FROM notification_preferences WHERE user_id=?').get(user.id);
  }
  status(user) {
    const row = this.preference(user);
    return { configured: this.configured(), canConfigure: Boolean(user.admin), configurationSource: this.#source, bot: this.#bot, preferences: { chatId: row.chat_id || '', enabled: Boolean(row.enabled), time: row.digest_time, timezone }, status: { last: row.last_status || 'never', at: row.last_at || null, linked: Boolean(row.chat_id) } };
  }
  async botIdentity(token = this.#token) {
    const reply = await this.telegram('getMe', {}, token);
    if (reply.status !== 'accepted' || reply.result?.is_bot !== true || !Number.isSafeInteger(reply.result.id) || !/^[A-Za-z0-9_]{5,32}$/.test(reply.result.username || '')) { throw new Error('Não foi possível validar o bot. Confira o token enviado pelo BotFather e a conexão com a internet.'); }
    return { id: String(reply.result.id), username: reply.result.username, name: String(reply.result.first_name || '').slice(0, 100), url: `https://t.me/${reply.result.username}` };
  }
  async checkBot(user) {
    if (!this.configured()) { throw new Error('Configure o bot na etapa 2 primeiro.'); }
    this.#bot = await this.botIdentity();
    return { ...this.status(user), message: `Bot @${this.#bot.username} verificado. Agora vincule seu Telegram na etapa 3.` };
  }
  async configureBot(user, input) {
    if (!user.admin) { throw new Error('Somente um administrador pode configurar o bot do Orbit.'); }
    if (this.#source === 'environment') { throw new Error('O bot é gerenciado por ORBIT_TELEGRAM_BOT_TOKEN no servidor. Use Verificar bot ou peça ao administrador para alterar essa variável.'); }
    if (this.configuring || this.pairingBusy) { throw new Error('Há uma configuração ou vínculo em andamento. Aguarde um instante.'); }
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token) || token.length > 256) { throw new Error('Cole o token completo fornecido pelo BotFather.'); }
    this.configuring = true;
    try {
      const bot = await this.botIdentity(token);
      const hasLinks = Boolean(this.db.prepare('SELECT 1 FROM notification_preferences WHERE chat_id IS NOT NULL LIMIT 1').get());
      const previousBot = this.#bot || (hasLinks ? await this.botIdentity() : null);
      if (hasLinks && previousBot?.id !== bot.id) { throw new Error('Já existem chats vinculados a outro bot. A troca de bot precisa ser coordenada pelo administrador para preservar os destinatários.'); }
      try { writeFileSync(this.#secretPath + '.tmp', JSON.stringify({ token, bot }), { mode: 0o600 }); renameSync(this.#secretPath + '.tmp', this.#secretPath); } catch { throw new Error('Não foi possível salvar a configuração privada do bot no diretório de dados do Orbit.'); }
      this.#token = token; this.#source = 'local'; this.#bot = bot;
      if (previousBot?.id !== bot.id) {
        this.db.prepare('UPDATE notification_preferences SET link_hash=NULL,link_expires=NULL,link_started=NULL').run();
        this.db.prepare('UPDATE notification_cursor SET update_offset=0 WHERE id=1').run();
      }
      return { ...this.status(user), message: `Bot @${bot.username} conectado. Continue na etapa 3; não precisa reiniciar o Orbit.` };
    } finally { this.configuring = false; }
  }
  savePreferences(user, input) {
    const row = this.preference(user);
    if (typeof input.enabled !== 'boolean' || typeof input.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.time)) { throw new Error('Informe autorização e horário válido.'); }
    if (input.timezone && input.timezone !== timezone) { throw new Error('O fuso disponível é America/Sao_Paulo.'); }
    if (input.chatId && input.chatId !== row.chat_id) { throw new Error('Vincule seu chat privado pelo código antes de alterar o destino.'); }
    if (input.enabled && (!row.chat_id || !this.configured())) { throw new Error('Configure o bot e vincule seu chat antes de ativar.'); }
    this.db.prepare('UPDATE notification_preferences SET enabled=?,digest_time=? WHERE user_id=?').run(input.enabled ? 1 : 0, input.time, user.id);
    return this.status(user);
  }
  async telegram(method, payload, token = this.#token) {
    if (!token) { throw new Error('Configure o bot na etapa 2 primeiro.'); }
    let response;
    try {
      response = await this.#fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    } catch { return { status: 'unknown' }; }
    let body;
    try { body = await response.json(); } catch { return { status: 'unknown' }; }
    if (!response.ok || body?.ok !== true) { return { status: response.status >= 500 ? 'unknown' : 'rejected' }; }
    return { status: 'accepted', result: body.result };
  }
  beginLink(user) {
    if (this.configuring) { throw new Error('Aguarde a configuração do bot terminar.'); }
    if (this.closing) { throw new Error('O gestor está encerrando.'); }
    if (!this.configured()) { throw new Error('Configure o bot no servidor primeiro.'); }
    this.preference(user);
    const code = `orbit_${randomBytes(18).toString('hex')}`;
    const now = this.#now();
    this.db.prepare('UPDATE notification_preferences SET link_hash=?,link_expires=?,link_started=? WHERE user_id=?').run(hash(code), now + 10 * 60000, now, user.id);
    return { command: `/start ${code}`, expiresAt: new Date(now + 10 * 60000).toISOString() };
  }
  async checkLink(user) {
    const row = this.preference(user);
    if (row.chat_id && !row.link_hash) return { linked: true, ...this.status(user) };
    if (!row.link_hash || row.link_expires <= this.#now()) { throw new Error('Gere um novo código de vínculo; o anterior expirou.'); }
    const duplicate = await this.pollUpdates(user);
    if (duplicate) { throw new Error('Este chat já está vinculado a outra conta do gestor.'); }
    const current = this.preference(user);
    if (current.chat_id && !current.link_hash) { return { linked: true, ...this.status(user) }; }
    return { linked: false, message: 'Envie o comando ao seu bot em conversa privada e confira novamente.' };
  }
  async pollUpdates(user = null) {
    if (!this.configured() || this.configuring) return false;
    if (this.pairingBusy) { throw new Error('Outra consulta de vínculo está em andamento. Aguarde um instante.'); }
    this.pairingBusy = true;
    let duplicate = false;
    try {
      // Process all pending users in every page before advancing the durable cursor.
      // Five pages bound each request; a later check resumes if the queue is larger.
      for (let page = 0; page < 5 && !this.closing; page++) {
        const offset = this.db.prepare('SELECT update_offset FROM notification_cursor WHERE id=1').get().update_offset;
        const reply = await this.telegram('getUpdates', { offset, limit: 100, timeout: 0, allowed_updates: ['message'] });
        if (reply.status !== 'accepted' || !Array.isArray(reply.result)) { throw new Error('Não foi possível consultar o vínculo. Confira o bot e se outro serviço usa webhook/polling.'); }
        this.db.exec('BEGIN IMMEDIATE');
        try {
          let next = offset;
          for (const update of reply.result) {
            if (!Number.isSafeInteger(update.update_id) || update.update_id < offset) { continue; }
            next = Math.max(next, update.update_id + 1);
            const message = update.message;
            const code = message?.text?.match(/^\/start(?:@[A-Za-z0-9_]+)? (orbit_[a-f0-9]{36})$/)?.[1];
            if (message?.chat?.type !== 'private' || !privateId(String(message.chat.id)) || message.from?.is_bot || String(message.from?.id) !== String(message.chat.id)) { continue; }
            if (!code) {
              const linked = this.db.prepare('SELECT user_id FROM notification_preferences WHERE chat_id=?').get(String(message.chat.id));
              if (linked && typeof message.text === 'string' && message.text.trim() && message.text.length <= 12000 && message.date * 1000 >= this.#now() - 10 * 60000 && message.date * 1000 <= this.#now() + 1000) {
                this.db.prepare('INSERT OR IGNORE INTO telegram_inbox(update_id,user_id,chat_id,text,created_at) VALUES (?,?,?,?,?)').run(update.update_id, linked.user_id, String(message.chat.id), message.text.trim(), new Date(this.#now()).toISOString());
              }
              continue;
            }
            const pending = this.db.prepare('SELECT * FROM notification_preferences WHERE link_hash=? AND link_expires>?').get(hash(code), this.#now());
            if (!pending || message.date * 1000 < pending.link_started - 1000 || message.date * 1000 > this.#now() + 1000) { continue; }
            const chat = String(message.chat.id);
            if (this.db.prepare('SELECT user_id FROM notification_preferences WHERE chat_id=? AND user_id<>?').get(chat, pending.user_id)) { if (pending.user_id === user?.id) { duplicate = true; } continue; }
            this.db.prepare("UPDATE notification_preferences SET chat_id=?,enabled=0,link_hash=NULL,link_expires=NULL,link_started=NULL,last_status='linked',last_at=? WHERE user_id=? AND link_hash=?").run(chat, new Date(this.#now()).toISOString(), pending.user_id, pending.link_hash);
          }
          this.db.prepare('UPDATE notification_cursor SET update_offset=? WHERE id=1').run(next);
          this.db.exec('COMMIT');
        } catch (error) { this.db.exec('ROLLBACK'); throw error; }
        if (reply.result.length < 100) { break; }
      }
    } finally { this.pairingBusy = false; }
    return duplicate;
  }
  async deliver(user, key, text, { explicit = false } = {}) {
    const row = this.preference(user);
    if ((!explicit && !row.enabled) || !privateId(row.chat_id) || !this.configured()) { return { status: 'disabled' }; }
    const stamp = new Date(this.#now()).toISOString();
    const claimed = this.db.prepare("INSERT OR IGNORE INTO notification_ledger VALUES (?,?,'sending',?,?)").run(user.id, key, stamp, stamp);
    if (!claimed.changes) { return { status: 'already-attempted' }; }
    const reply = await this.telegram('sendMessage', { chat_id: row.chat_id, text, protect_content: true, link_preview_options: { is_disabled: true } });
    // A successful Bot API call is not proof that a person read the notification.
    const status = reply.status === 'accepted' && !Number.isSafeInteger(reply.result?.message_id) ? 'unknown' : reply.status;
    this.db.prepare('UPDATE notification_ledger SET status=?,updated_at=? WHERE user_id=? AND event_key=?').run(status, new Date(this.#now()).toISOString(), user.id, key);
    this.db.prepare('UPDATE notification_preferences SET last_status=?,last_at=? WHERE user_id=?').run(status, stamp, user.id);
    return { status };
  }
  async test(user) {
    const row = this.preference(user);
    if (!row.chat_id || !this.configured()) { throw new Error('Configure o bot e vincule seu chat antes do teste.'); }
    // At most one explicit test attempt per minute, including unknown outcomes.
    return this.deliver(user, `test:${Math.floor(this.#now() / 60000)}`, 'Orbit: teste de notificações solicitado por você. A configuração está pronta para receber avisos de tarefas.', { explicit: true });
  }
  async tick() {
    if (this.busy || !this.configured()) { return; }
    this.busy = true;
    try {
      const date = localDate(this.#now());
      const users = this.db.prepare('SELECT user_id FROM notification_preferences WHERE enabled=1').all();
      for (const item of users) {
        const user = this.accounts.safeUser(this.db.prepare('SELECT * FROM users WHERE id=?').get(item.user_id));
        if (!user) { continue; }
        const row = this.preference(user);
        if (date.time < row.digest_time) { continue; }
        const tasks = this.accounts.tasks(user).filter(task => task.status !== 'done' && task.dueDate && task.dueDate <= date.day);
        if (!tasks.length) { continue; }
        const overdue = tasks.filter(task => task.dueDate < date.day).length;
        await this.deliver(user, `digest:${date.day}`, `Orbit • resumo de tarefas\nData: ${date.day.split('-').reverse().join('/')}\nAtrasadas: ${overdue}\nPara hoje: ${tasks.length - overdue}\nImportantes nesse grupo: ${tasks.filter(task => task.important).length}\nAbra Minhas tarefas no gestor para conferir.`);
      }
    } finally { this.busy = false; }
  }
  async notifyRun(user, context, run) {
    if (!user || !run?.id || run.requestedBy !== user.id || !context?.project || !['completed', 'failed', 'cancelled'].includes(run.status)) { return { status: 'ignored' }; }
    if (context.project.ownerId !== user.id && !context.project.shared) { return { status: 'ignored' }; }
    const task = context.store.state.tasks.find(item => item.id === run.taskId);
    if (!task) { return { status: 'ignored' }; }
    const outcome = task.status === 'blocked' || run.status === 'failed' || ['blocked', 'needs_changes'].includes(run.result?.outcome) ? 'Uma execução precisa da sua atenção.' : task.status === 'approval' ? 'Uma etapa está aguardando sua aprovação.' : run.status === 'cancelled' ? 'Uma execução foi interrompida.' : 'Uma execução foi concluída.';
    return this.deliver(user, `run:${context.project.id}:${run.id}`, `Orbit • atualização do time\n${outcome}\nAbra o projeto no gestor para conferir o card e o resultado.`);
  }
  async close() {
    this.closing = true;
    await Promise.allSettled([...this.pending]);
  }
}
