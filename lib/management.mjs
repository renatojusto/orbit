import { createTask, event, now, roles } from './store.mjs';
import { connectorFor } from './connectors.mjs';
import { randomUUID } from 'node:crypto';

export const managementActions = ['consult_agent', 'start_agent', 'stop_agent', 'create_task', 'edit_task', 'set_priority', 'pause_team', 'resume_team', 'sync_backlog', 'remember', 'approve_step', 'request_changes', 'publish_task', 'coordinate_task', 'answer_decision'];
export const managementSchema = {
  type: 'object', additionalProperties: false, required: ['reply', 'actions'], properties: {
    reply: { type: 'string' }, actions: { type: 'array', maxItems: 5, items: {
      type: 'object', additionalProperties: false,
      required: ['type', 'taskId', 'role', 'title', 'body', 'priority', 'instructions'],
      properties: {
        type: { type: 'string', enum: managementActions },
        taskId: { type: ['string', 'null'] }, role: { type: ['string', 'null'], enum: [null, ...roles.map(role => role.id)] },
        title: { type: ['string', 'null'] }, body: { type: ['string', 'null'] },
        priority: { type: ['string', 'null'], enum: [null, 'high', 'normal', 'low'] }, instructions: { type: ['string', 'null'] }
      }
    } }
  }
};

export function parseManagementReply(text) {
  let value;
  try { value = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw new Error('A IA não retornou uma resposta gerencial válida. Nenhuma ação foi executada.'); }
  if (!value || typeof value.reply !== 'string' || !Array.isArray(value.actions) || value.actions.length > 5) throw new Error('Resposta gerencial inválida.');
  const fields = Object.keys(managementSchema.properties.actions.items.properties);
  for (const action of value.actions) {
    if (!action || !managementActions.includes(action.type) || Object.keys(action).some(key => !fields.includes(key))) throw new Error('Ação gerencial não permitida.');
    for (const key of fields.filter(key => key !== 'type')) {
      if (action[key] != null && (typeof action[key] !== 'string' || action[key].length > (key === 'body' ? 20000 : key === 'instructions' ? 10000 : 200))) throw new Error('Parâmetro gerencial inválido.');
    }
  }
  return value;
}

export class ManagementService {
  constructor({ projects, sync, mutate, team }) { this.projects = projects; this.sync = sync; this.mutate = mutate; this.team = team; }
  async execute(user, context, action) {
    if (!managementActions.includes(action.type)) throw new Error('Ação gerencial não permitida.');
    // Revalidar acesso no momento da ação, inclusive se a resposta demorou.
    this.projects.project(context.project.id, user);
    return this.mutate(async () => {
      const { store, runner, memory } = context;
      const state = store.state;
      const taskActions = ['consult_agent', 'start_agent', 'edit_task', 'set_priority', 'approve_step', 'request_changes', 'publish_task', 'coordinate_task', 'answer_decision'];
      const task = taskActions.includes(action.type) ? state.tasks.find(item => item.id === action.taskId) : null;
      if (taskActions.includes(action.type) && !task) throw new Error('Demanda não encontrada neste projeto.');
      if (context.coordinationBusy && ['edit_task','approve_step','request_changes','publish_task','coordinate_task','answer_decision'].includes(action.type)) throw new Error('Aguarde a coordenadora terminar ou interrompa a avaliação.');
      let run;
      let detail;
      if (action.type === 'coordinate_task') {
        if (!this.team) throw new Error('Coordenação automática indisponível.');
        const previous = [...state.runs].reverse().find(item => item.taskId === task.id && item.purpose !== 'consultation');
        if (!previous) throw new Error('Execute uma etapa antes de chamar a coordenação.');
        if (['cancelled', 'interrupted', 'running'].includes(previous.status)) throw new Error('A última execução não tem resultado para avaliar. Retome a etapa interrompida pelo card antes de chamar a coordenação.');
        await this.team.enqueue(context, previous, user); detail = 'Demanda encaminhada à coordenadora para resolver com o time.';
      } else if (action.type === 'answer_decision') {
        if (!this.team) throw new Error('Coordenação automática indisponível.');
        await this.team.answer(context, task, user, { decisionId: action.instructions, answer: action.body }); detail = 'Sua resposta foi enviada ao time.';
      } else if (action.type === 'consult_agent' || action.type === 'start_agent') {
        if (this.projects.hasActiveRun()) throw new Error('Já existe um agente trabalhando. Aguarde ou solicite interrupção.');
        if (action.type === 'start_agent' && action.role && roles[task.stage]?.id !== action.role) throw new Error('O papel solicitado não corresponde à etapa atual; consulte o especialista ou conclua a etapa pendente.');
        run = await runner.start(task, action.type === 'consult_agent' ? { consultation: true, role: action.role, instructions: action.instructions, userId: user.id } : { instructions: action.instructions, userId: user.id });
        detail = `${roles.find(role => role.id === run.role).name} acionado para “${task.title}”. ${action.type === 'consult_agent' ? 'O parecer será enviado nesta conversa.' : 'A etapa será acompanhada pelo board e nesta conversa.'}`;
      } else if (action.type === 'stop_agent') {
        if (action.taskId && runner.active?.taskId !== action.taskId) throw new Error('A execução ativa não corresponde à demanda solicitada.');
        if (context.coordinationBusy || this.team?.queue.some(job => job.context === context)) await this.team.cancel(context); else await runner.stop('Execução interrompida pela IA coordenadora a pedido do usuário.'); detail = 'Execução interrompida.';
      } else if (action.type === 'create_task') {
        const created = createTask(state, action); created.projectId = context.project.id;
        detail = `Demanda criada: “${created.title}” (ID ${created.id}).`;
      } else if (action.type === 'set_priority') {
        if (!['high', 'normal', 'low'].includes(action.priority)) throw new Error('Prioridade inválida.');
        task.priority = action.priority; task.updatedAt = now(); detail = `Prioridade de “${task.title}” atualizada.`;
      } else if (action.type === 'edit_task') {
        if (['running', 'approval', 'coordinating', 'done'].includes(task.status) || runner.active?.taskId === task.id) throw new Error('Finalize a execução ou solicite ajustes antes de alterar o escopo.');
        const title = String(action.title ?? task.title).trim();
        if (!title || title.length > 200) throw new Error('Título inválido.');
        task.title = title; task.body = action.body ?? task.body;
        task.dirty = Boolean(task.issue); task.stage = 0; task.status = 'backlog'; task.updatedAt = now();
        if (task.decision?.status === 'pending') task.decision.status = 'superseded';
        for (const previous of state.runs.filter(item => task.runs.includes(item.id))) delete previous.approvedAt;
        detail = `Escopo de “${task.title}” atualizado; planejamento reiniciado.`;
      } else if (action.type === 'pause_team' || action.type === 'resume_team') {
        state.settings.paused = action.type === 'pause_team'; detail = state.settings.paused ? 'Time pausado. A execução atual continua até terminar ou ser interrompida.' : 'Time retomado.';
      } else if (action.type === 'sync_backlog') {
        if (this.projects.hasActiveRun()) throw new Error('Aguarde o agente terminar antes de sincronizar.');
        await this.sync(context); detail = 'Backlog sincronizado com o conector do projeto.';
      } else if (action.type === 'remember') {
        if (!state.settings.memoryEnabled) throw new Error('Ative a memória persistente do projeto primeiro.');
        if (!action.title?.trim() || !action.body?.trim()) throw new Error('Informe título e conteúdo da memória.');
        await memory.remember({ path: `decisions/${randomUUID()}.md`, title: action.title, content: action.body, kind: 'decision' }); detail = 'Decisão registrada na memória do projeto.';
      } else if (action.type === 'publish_task') {
        if (runner.active?.taskId === task.id) throw new Error('Aguarde o agente terminar antes de publicar.');
        await connectorFor(state.settings).publish(state, task); detail = `Demanda “${task.title}” publicada no conector do projeto.`;
      } else if (action.type === 'request_changes') {
        if (['running', 'coordinating', 'done'].includes(task.status) || runner.active?.taskId === task.id) throw new Error('Interrompa a execução antes de solicitar ajustes.');
        if (!action.instructions?.trim()) throw new Error('Descreva os ajustes necessários.');
        task.feedback = action.instructions; task.approval = null;
        task.stage = task.stage >= 3 ? 2 : task.stage; task.status = 'backlog'; task.updatedAt = now();
        if (task.decision?.status === 'pending') task.decision.status = 'superseded';
        for (const previous of state.runs.filter(item => task.runs.includes(item.id) && roles.findIndex(role => role.id === item.role) >= task.stage)) delete previous.approvedAt;
        detail = `Ajustes registrados para “${task.title}”.`;
      } else if (action.type === 'approve_step') {
        if (runner.active?.taskId === task.id) throw new Error('Aguarde a consulta ou execução terminar.');
        if (task.status !== 'approval' || !task.approval) throw new Error('Não há aprovação pendente.');
        if (task.syncConflict || task.issue?.state === 'closed') throw new Error('Resolva o estado remoto antes de aprovar.');
        const approved = state.runs.find(item => item.id === task.approval.runId);
        if (approved?.result?.outcome !== 'pass') throw new Error('Resolva os impedimentos antes de aprovar.');
        await runner.checkRevision(task); await memory.rememberApproval(task, approved);
        approved.approvedAt = now(); approved.approvedBy = user.id; task.approval = null;
        if (task.stage === roles.length - 1) task.status = 'ready';
        else { task.stage++; task.status = 'backlog'; }
        task.updatedAt = now();
        detail = `Etapa de “${task.title}” aprovada em nome de ${user.displayName}. ${task.status === 'ready' ? 'Entrega pronta.' : 'Próxima etapa liberada.'}`;
      }
      event(state, `IA coordenadora (${user.displayName}): ${detail}`, task?.id || null, 'info');
      await store.save();
      return { detail, run, taskTitle: task?.title };
    });
  }
}
