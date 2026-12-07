import { sanitizeMemory } from './memory.mjs';

const help = 'Orbit IA • Telegram\n/projetos — listar projetos\n/projeto N — selecionar pelo número da lista\n/status — consultar o board\n/tarefas — suas tarefas pessoais\n/ajuda — ver comandos\n\nDepois de selecionar o projeto, converse normalmente: “Acione o PO na primeira demanda” ou “Crie uma demanda para revisar o cadastro”. A conversa usa a coordenadora, o provedor e as permissões do Orbit e aparece também no chat lateral. Comandos gerenciais podem alterar o board. O servidor precisa estar ligado.';

export class TelegramChat {
  constructor({ notifications, accounts, projects, chats }) {
    Object.assign(this, { notifications, accounts, projects, chats }); this.db = accounts.db;
  }
  async tick() {
    if (this.closing || this.busy || !this.notifications.configured()) return;
    this.busy = true;
    try {
      if (!this.notifications.pairingBusy) await this.notifications.pollUpdates();
      // The native chat harness remains the single entry point for managerial actions.
      if (this.chats.active) return;
      const row = this.db.prepare("SELECT * FROM telegram_inbox WHERE status='queued' ORDER BY update_id LIMIT 1").get();
      if (!row) return;
      this.db.prepare("UPDATE telegram_inbox SET status='processing' WHERE update_id=?").run(row.update_id);
      try {
        const user = this.accounts.safeUser(this.db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id));
        if (!user || this.notifications.preference(user).chat_id !== row.chat_id) { this.finish(row, 'ignored'); return; }
        if (Date.now() - Date.parse(row.created_at) > 10 * 60000) { await this.reply(user, row, 'Esta mensagem aguardou mais de dez minutos e não foi executada. Confira o board e envie um novo pedido.', 'expired'); return; }
        const text = await this.handle(user, row);
        await this.reply(user, row, text);
      } catch {
        // Do not leak provider errors, local paths or credentials into Telegram.
        const user = this.accounts.safeUser(this.db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id));
        if (user && this.notifications.preference(user).chat_id === row.chat_id) await this.reply(user, row, 'Não consegui concluir este pedido. Confira o chat do Orbit e o estado do board antes de tentar novamente.', 'failed');
        else this.finish(row, 'ignored');
      }
    } finally { this.busy = false; }
  }
  finish(row, status) { this.db.prepare('UPDATE telegram_inbox SET status=?,text=? WHERE update_id=?').run(status, '', row.update_id); }
  async reply(user, row, text, status = 'completed') {
    const safe = sanitizeMemory(String(text || 'Pedido concluído.')).slice(0, 24000);
    for (let offset = 0; offset < safe.length; offset += 3500) {
      if (this.notifications.preference(user).chat_id !== row.chat_id) break;
      const delivery = await this.notifications.deliver(user, `telegram-reply:${row.update_id}:${offset}`, safe.slice(offset, offset + 3500), { explicit: true });
      if (delivery.status !== 'accepted') break; // Uncertain sends are never replayed.
    }
    this.finish(row, status);
  }
  async handle(user, row) {
    const text = row.text;
    const match = text.match(/^\/(\w+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/);
    const command = match?.[1]?.toLowerCase(); const arg = match?.[2]?.trim();
    const visible = this.projects.visible(user);
    if (['start', 'ajuda', 'help'].includes(command)) return help;
    if (command === 'projetos') return visible.length ? 'Seus projetos:\n' + visible.map((p, i) => `${i + 1}. ${p.name}`).join('\n') + '\n\nUse /projeto N para selecionar.' : 'Você ainda não tem projetos disponíveis no Orbit.';
    if (command === 'projeto') {
      const project = /^\d+$/.test(arg || '') ? visible[Number(arg) - 1] : visible.find(p => p.id === arg || p.name.toLowerCase() === arg?.toLowerCase());
      if (!project) return 'Projeto não encontrado. Use /projetos e depois /projeto N.';
      this.projects.project(project.id, user);
      this.db.prepare('INSERT INTO telegram_context VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET project_id=excluded.project_id').run(user.id, project.id);
      return `Projeto selecionado: ${project.name}.\nConverse com a Orbit IA ou use /status. As ações seguem o mesmo fluxo da interface.`;
    }
    if (command === 'tarefas') {
      const tasks = this.accounts.tasks(user).filter(task => task.status !== 'done');
      return tasks.length ? 'Suas tarefas abertas:\n' + tasks.slice(0, 30).map(task => `${task.important ? '★ ' : '• '}${task.title}${task.dueDate ? ' · ' + task.dueDate : ''}`).join('\n') : 'Você não tem tarefas pessoais abertas.';
    }
    if (command && command !== 'status') return 'Comando desconhecido. Use /ajuda ou envie sua mensagem em texto.';
    const selected = this.db.prepare('SELECT project_id FROM telegram_context WHERE user_id=?').get(user.id)?.project_id;
    const project = visible.find(p => p.id === selected);
    if (!project) return 'Selecione o projeto primeiro com /projetos e /projeto N.';
    // Revalidate ownership/sharing for every incoming message, including after a queued wait.
    const context = await this.projects.context(this.projects.project(project.id, user));
    this.projects.project(project.id, user);
    if (command === 'status') {
      const tasks = context.store.state.tasks;
      return `Orbit • ${project.name}\nTime ${context.store.state.settings.paused ? 'pausado' : 'ativo'}\n${tasks.length} demandas\n` + tasks.slice(0, 30).map((task, i) => `${i + 1}. ${task.title} · ${task.status}`).join('\n');
    }
    await this.notifications.deliver(user, `telegram-received:${row.update_id}`, `Orbit IA • ${project.name}\nRecebi sua mensagem. Vou consultar o contexto do projeto.`, { explicit: true });
    const result = await this.chats.send(user, context, { message: text, agentRole: 'coordinator' });
    const answer = await result.completion;
    this.projects.project(project.id, user);
    return `Orbit IA • ${project.name}\n${answer?.reply || 'Confira o resultado no chat do Orbit.'}`;
  }
  async close() { this.closing = true; await this.operation; }
  startTick() { if (!this.operation && !this.closing) this.operation = this.tick().finally(() => { this.operation = null; }); return this.operation; }
}
