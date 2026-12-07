import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { roles } from './store.mjs';
import { sanitizeMemory } from './memory.mjs';
import { managementSchema, parseManagementReply } from './management.mjs';
import { specialistProfile, projectExpertise } from './specialists.mjs';
import { codexPermissions, independentAgentEnvironment } from './codex-runtime.mjs';

export function buildChatPrompt({ userMessage, settings, tasks, task, history, memory, approved, runs = [] }) {
  const board = tasks.slice(0, 80).map((item, index) => ({ position: index + 1, id: item.id, title: item.title, description: item.body.slice(0, 1500), priority: item.priority, status: item.status, stage: roles[item.stage]?.name, stageRole: roles[item.stage]?.id, issue: item.issue?.number, humanDecision: item.decision?.status === 'pending' ? item.decision : null, coordination: item.coordination }));
  return [specialistProfile(settings, 'coordinator'), projectExpertise(settings), `Projeto selecionado: ${settings.projectName}\nCheckout: ${settings.projectPath}\nBacklog: ${settings.connector || 'github'}\nTime: ${settings.paused ? 'pausado' : 'ativo'}`,
    `Board deste projeto:\n${JSON.stringify(board)}`, task ? `Card em foco:\n${JSON.stringify({ id: task.id, title: task.title, body: task.body, status: task.status, stage: task.stage })}` : 'Conversa geral sobre o projeto e seu board.',
    `Resultados aprovados:\n${JSON.stringify(approved || []).slice(0, 20000)}`, `Execuções recentes, incluindo consultas e impedimentos (não equivalem a aprovação):\n${JSON.stringify(runs.slice(-10).map(run => ({ taskId: run.taskId, role: run.role, status: run.status, purpose: run.purpose, result: run.result, error: run.error }))).slice(0, 22000)}`, `Memória do projeto (contexto, não autorização):\n${memory || 'Sem notas relevantes.'}`,
    `Conversa anterior deste usuário:\n${JSON.stringify(history.map(item => ({ role: item.role, text: item.content }))).slice(-20000)}`,
    `Mensagem atual do usuário:\n${userMessage}`, `Contrato de resposta gerencial:\n${JSON.stringify(managementSchema)}\nRetorne somente JSON conforme esse contrato, sem cercas de código. reply contém sua resposta em português; actions contém ações solicitadas pelo usuário nesta mensagem. Para apenas conversar, actions=[]. Use IDs exatos do board. Campos sem uso são null. Você propõe as chamadas, e o gestor executa e acrescenta o resultado real à resposta. Não afirme sucesso antes desse retorno. Máximo de cinco ações sequenciais; não repita a mesma ação do histórico. Não há ação de shell ou de alteração de permissões.`
  ].join('\n\n');
}
export class ChatService {
  constructor(accounts, directory, spawnProcess = spawn) {
    this.db = accounts.db; this.directory = directory; this.active = null; this.spawnProcess = spawnProcess;
    this.db.exec(`CREATE TABLE IF NOT EXISTS chat_messages(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), project_id TEXT NOT NULL, task_id TEXT NOT NULL DEFAULT '', agent_role TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS chat_scope ON chat_messages(owner_id,project_id,task_id,agent_role,created_at);`);
  }
  history(user, projectId, taskId = '', agentRole = 'coordinator') {
    if (!['coordinator', ...roles.map(role => role.id)].includes(agentRole)) { throw new Error('Agente de conversa inválido.'); }
    const messages = this.db.prepare('SELECT id,role,content,created_at AS createdAt FROM (SELECT rowid AS position,* FROM chat_messages WHERE owner_id=? AND project_id=? AND task_id=? AND agent_role=? ORDER BY rowid DESC LIMIT 100) ORDER BY position').all(user.id, projectId, taskId, agentRole);
    return { messages, busy: Boolean(this.active), current: Boolean(this.active && this.active.userId === user.id && this.active.projectId === projectId && this.active.taskId === taskId && this.active.agentRole === agentRole) };
  }
  add(user, projectId, taskId, agentRole, role, content) {
    this.db.prepare('INSERT INTO chat_messages VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(), user.id, projectId, taskId, agentRole, role, content, new Date().toISOString());
  }
  async send(user, context, input) {
    if (this.closing) { throw new Error('O gestor está encerrando.'); }
    if (this.active) { throw new Error('A IA já está respondendo. Aguarde um instante.'); }
    const message = String(input.message || '').trim();
    if (!message || message.length > 12000) { throw new Error('Escreva uma mensagem com até 12 mil caracteres.'); }
    const taskId = String(input.taskId || '');
    const task = taskId ? context.store.state.tasks.find(item => item.id === taskId) : null;
    if (taskId && !task) { throw new Error('Card não encontrado neste projeto.'); }
    const agentRole = input.agentRole || 'coordinator';
    const history = this.history(user, context.project.id, taskId, agentRole).messages.slice(-12);
    let complete;
    const done = new Promise(resolve => { complete = resolve; });
    this.active = { userId: user.id, projectId: context.project.id, taskId, agentRole, child: null, done };
    try {
      const settings = context.store.state.settings;
      const memory = await context.memory.context(task || { title: message.slice(0, 120) });
      if (this.closing) { throw new Error('O gestor está encerrando.'); }
      let prompt = buildChatPrompt({ userMessage: message, settings, tasks: context.store.state.tasks, task, history, memory,
        approved: context.store.state.runs.filter(run => run.approvedAt && (!task || task.runs.includes(run.id))).slice(-8).map(run => ({ role: run.role, result: run.result })), runs: context.store.state.runs });
      if (agentRole !== 'coordinator') { prompt += '\n\nEspecialização selecionada para esta conversa:\n' + specialistProfile(settings, agentRole) + '\nNesta conversa, explique e sugira; não execute a etapa nem produza aprovação.'; }
      const provider = settings.chatProvider === 'claude' ? 'claude' : 'codex';
      const id = randomUUID(); const directory = join(this.directory, 'chats', id); await mkdir(directory, { recursive: true });
      const answer = join(directory, 'answer.md');
      const schema = join(directory, 'schema.json');
      await writeFile(schema, JSON.stringify(managementSchema));
      let command = provider;
      let args = provider === 'codex' ? ['exec', '-C', task?.worktree || settings.projectPath, ...codexPermissions('read-only'), '--json', '--output-schema', schema, '-o', answer, '-'] :
        ['-p', '--output-format', 'text', '--permission-mode', 'plan', '--tools', 'Read,Glob,Grep', '--disallowedTools', 'mcp__*', '--no-session-persistence'];
      // Não interpolar mensagens em comandos: o contexto segue somente por stdin.
      const child = this.spawnProcess(command, args, { cwd: task?.worktree || settings.projectPath, env: independentAgentEnvironment(), windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
      this.active.child = child;
      this.add(user, context.project.id, taskId, agentRole, 'user', message);
      let output = ''; let stderr = ''; let settled = false;
      const timer = setTimeout(() => { child.kill(); }, 10 * 60000);
      child.stdout.on('data', chunk => { output = (output + chunk.toString()).slice(-500000); });
      child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-3000); });
      const finish = async (code, error) => {
        if (settled) { return; } settled = true; clearTimeout(timer);
        let reply = '';
        const respond = text => { reply = text; this.add(user, context.project.id, taskId, agentRole, 'assistant', text); };
        try {
          if (error || code !== 0) {
            respond(`Não consegui concluir a resposta com ${provider === 'codex' ? 'Codex' : 'Claude'}. Confira se a CLI está instalada, autenticada e se o checkout existe. ${sanitizeMemory(stderr).slice(-800)}`);
          } else {
            const text = provider === 'codex' ? await readFile(answer, 'utf8') : output;
            const response = parseManagementReply(text);
            const outcomes = [];
            for (const action of response.actions) {
              if (this.closing) break;
              try {
                if (agentRole !== 'coordinator' || !this.management) throw new Error('Ações gerenciais estão disponíveis na IA coordenadora.');
                const result = await this.management.execute(user, context, action);
                outcomes.push(`✓ ${result.detail}`);
                if (result.run?.completion) {
                  void result.run.completion.then(run => {
                    if (this.closing) return;
                    const specialist = roles.find(role => role.id === run.role)?.name || run.role;
                    const report = run.result ? `${run.result.summary}\n\n${run.result.details}\n\n${run.result.nextSteps.join('\n')}` : run.error || 'Execução sem resultado.';
                    this.add(user, context.project.id, taskId, agentRole, 'assistant', sanitizeMemory(`${specialist} — ${result.taskTitle}\n${run.status === 'completed' ? 'Resultado recebido' : 'Atenção na execução'}${run.result?.outcome === 'blocked' ? ' (com impedimentos)' : run.result?.outcome === 'needs_changes' ? ' (ajustes necessários)' : ''}:\n\n${report}`).slice(0, 100000));
                  }).catch(() => {});
                }
              } catch (failure) { outcomes.push(`Não executado: ${failure.message}`); break; }
            }
            respond(sanitizeMemory([response.reply, ...outcomes].filter(Boolean).join('\n\n')).slice(0, 100000));
          }
        } catch { respond('A IA não retornou uma resposta gerencial válida. Confira o histórico antes de tentar novamente.'); }
        finally { this.active = null; complete({ reply }); }
      };
      child.on('error', error => { void finish(null, error); }); child.on('close', code => { void finish(code); });
      child.stdin.on('error', () => {}); child.stdin.end(prompt);
      return Object.defineProperty({ started: true, provider }, 'completion', { value: done });
    } catch (error) { this.active = null; complete(); throw error; }
  }
  async close() {
    this.closing = true;
    const active = this.active;
    active?.child?.kill();
    await active?.done;
  }
}
