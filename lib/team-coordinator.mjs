import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { event, now, roles } from './store.mjs';
import { specialistProfile, projectExpertise } from './specialists.mjs';
import { repositoryContext } from './repository-context.mjs';
import { codexPermissions, independentAgentEnvironment } from './codex-runtime.mjs';
import { sanitizeMemory } from './memory.mjs';

export const teamDecisionSchema = { type: 'object', additionalProperties: false,
  required: ['action', 'summary', 'instructions', 'role', 'question', 'options', 'recommendedIndex', 'delegation'], properties: {
    delegation: { type: 'string', enum: ['reversible', 'human_required'] },
    action: { type: 'string', enum: ['advance', 'consult', 'revise', 'retry', 'human', 'blocked'] }, summary: { type: 'string' }, instructions: { type: 'string' },
    role: { type: ['string','null'], enum: [null, 'po', 'lead', 'review', 'qa', 'deploy'] }, question: { type: 'string' },
    options: { type: 'array', maxItems: 3, items: { type: 'string' } }, recommendedIndex: { type: 'integer', minimum: -1, maximum: 2 }
  } };
export function parseTeamDecision(text) {
  const value = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  if (!teamDecisionSchema.properties.action.enum.includes(value.action) || typeof value.summary !== 'string' || value.summary.length > 2000 || typeof value.instructions !== 'string' || value.instructions.length > 10000) throw new Error('Decisão inválida da coordenadora.');
  if (value.action === 'consult' && !['po','lead','review','qa','deploy'].includes(value.role)) throw new Error('Especialista inválido.');
  if (value.action === 'human' && (typeof value.question !== 'string' || !value.question.trim() || value.question.length > 500 || !Array.isArray(value.options) || value.options.length < 2 || value.options.length > 3 || value.options.some(option => typeof option !== 'string' || !option.trim() || option.length > 200))) throw new Error('A decisão humana precisa de uma pergunta curta e duas ou três opções.');
  return value;
}

export async function assessTeam({ context, task, run, consultations, directory, spawnProcess = spawn }) {
  const path = join(directory, 'coordination', randomUUID()); await mkdir(path, { recursive: true });
  const schema = join(path, 'schema.json'); const output = join(path, 'result.json'); await writeFile(schema, JSON.stringify(teamDecisionSchema));
  const source = await repositoryContext(task.worktree || context.store.state.settings.projectPath, task, 22000);
  const settings = context.store.state.settings;
  const prompt = [specialistProfile(settings, 'coordinator'), projectExpertise(settings),
    'Você é a coordenadora deste fluxo. Resolva dúvidas técnicas e ambiguidades reversíveis com os especialistas e o contexto existente. Não peça ao humano para aprovar toda etapa. Decida pelo contrato JSON fornecido.',
    'advance: somente se o resultado da etapa for pass e não houver impedimento. consult: escolha um especialista para discutir uma dúvida concreta; receberá o parecer numa nova rodada. revise: devolva orientações claras para corrigir o produto (review/QA voltam ao desenvolvedor). retry: repita a etapa atual quando um impedimento de ambiente foi resolvido ou quando falta completar uma verificação, sem voltar para implementação. human: apenas decisão real de produto/negócio, custo ou mudança de escopo que o usuário não definiu; faça UMA pergunta curta com 2 ou 3 opções e recomendação. blocked: impedimento técnico, acesso, ambiente, credenciais ou evidência impossível de verificar. Falha de terminal não é pergunta de negócio. Nunca converta falha ou needs_changes em aprovação.',
    'Não autorize push, merge, publicação externa ou produção. Não execute ferramentas: a amostra abaixo e os pareceres são as evidências disponíveis. Não afirme testes executados sem resultados comprovados. Se uma consulta já respondeu à dúvida, tome uma decisão em vez de repetir a pergunta.',
    `Demanda:\n${JSON.stringify({ title: task.title, body: task.body, stage: roles[task.stage]?.name, feedback: task.feedback })}`,
    `Delegação configurada no card: ${task.followCoordinatorSuggestions === true ? 'seguir recomendação da coordenadora para escolhas reversíveis' : 'pedir decisão ao usuário'}. Classifique delegation=reversible somente para escolhas de produto locais, reversíveis e dentro do escopo aprovado. Custos, credenciais, permissões, exposição de dados, exclusão irreversível, publicação, produção e ampliação material de escopo exigem delegation=human_required. Na dúvida use human_required. A delegação não autoriza aprovar resultados inválidos nem remover gates de qualidade.`,
    `Resultado da etapa:\n${JSON.stringify({ role: run.role, status: run.status, result: run.result, error: run.error })}`,
    `Discussão entre especialistas:\n${JSON.stringify(consultations.map(item => ({ role: item.role, result: item.result, error: item.error })))}`,
    source, `Retorne somente JSON conforme:\n${JSON.stringify(teamDecisionSchema)}`].join('\n\n');
  const provider = settings.chatProvider === 'claude' ? 'claude' : 'codex';
  const args = provider === 'codex' ? ['exec', '-C', task.worktree || settings.projectPath, ...codexPermissions('read-only'), '--json', '--output-schema', schema, '-o', output, '-'] : ['-p', '--output-format', 'text', '--permission-mode', 'plan', '--tools', '', '--no-session-persistence'];
  const child = spawnProcess(provider, args, { cwd: task.worktree || settings.projectPath, env: independentAgentEnvironment(), windowsHide: true, stdio: ['pipe','pipe','pipe'], shell: false });
  context.coordinationChild = child;
  let stdout = ''; child.stdout.on('data', data => { stdout = (stdout + data).slice(-200000); }); child.stderr.on('data', () => {});
  const timer = setTimeout(() => child.kill(), 180000);
  try {
    const finished = new Promise((resolve,reject) => { child.on('error', () => reject(new Error('Não foi possível iniciar a IA coordenadora.'))); child.on('close', code => code === 0 ? resolve() : reject(new Error('A avaliação da coordenadora não foi concluída.'))); });
    child.stdin.on('error', () => {}); child.stdin.end(prompt); await finished;
    return parseTeamDecision(provider === 'codex' ? await readFile(output, 'utf8') : stdout);
  } finally { clearTimeout(timer); context.coordinationChild = null; }
}

export class TeamCoordinator {
  constructor({ projects, accounts, directory, mutate, chatBusy = () => false, decide = assessTeam, report = () => {} }) {
    Object.assign(this, { projects, accounts, directory, mutate, chatBusy, decide, report }); this.queue = []; this.active = null; this.closing = false;
  }
  async enqueue(context, run, user, retry = false) {
    if (this.closing || context.store.state.settings.autonomy === 'manual' || run.purpose === 'consultation' || ['cancelled','interrupted'].includes(run.status)) return;
    if (this.queue.some(job => job.run.id === run.id) || this.active?.run.id === run.id) return;
    const task = context.store.state.tasks.find(item => item.id === run.taskId); if (!task) return;
    task.coordination = { sourceRunId: run.id, status: 'queued', retry, at: now() }; task.status = 'coordinating';
    await context.store.save(); this.queue.push({ context, run, task, user, retry }); void this.pump();
  }
  async pump() {
    for (const job of this.queue.filter(item => item.context.store.state.settings.autonomy === 'manual')) {
      job.task.status = job.run.result?.outcome === 'pass' ? 'approval' : 'blocked'; job.task.coordination.status = 'manual';
      this.queue = this.queue.filter(item => item !== job); await job.context.store.save();
    }
    if (this.closing || this.active || this.projects.hasActiveRun() || this.chatBusy()) return;
    const index = this.queue.findIndex(job => !job.context.store.state.settings.paused); if (index < 0) return;
    const job = this.queue.splice(index, 1)[0]; this.active = job; job.context.coordinationBusy = true;
    const operation = this.work(job).catch(async error => {
      job.task.status = 'blocked'; job.task.coordination.status = 'blocked'; job.task.coordination.summary = error.message;
      event(job.context.store.state, 'Coordenação: ' + error.message, job.task.id, 'warning'); await job.context.store.save();
    }).finally(() => { job.context.coordinationBusy = false; this.active = null; void this.pump(); });
    this.operation = operation; await operation;
  }
  async observe(context) {
    if (context.coordinationBusy || this.queue.some(job => job.context === context)) return;
    for (const task of [...context.store.state.tasks].sort((a, b) => Number(b.coordination?.retry === true) - Number(a.coordination?.retry === true))) {
      if (task.status === 'approval' && task.approval && context.store.state.runs.find(run => run.id === task.approval.runId)?.result?.outcome !== 'pass') task.status = 'blocked';
      if (task.status !== 'coordinating' || !task.coordination) continue;
      const run = context.store.state.runs.find(item => item.id === task.coordination.sourceRunId);
      const user = run?.requestedBy && this.accounts.safeUser(this.accounts.db.prepare('SELECT * FROM users WHERE id=?').get(run.requestedBy));
      if (task.coordination.status === 'queued' && run && user) { await this.enqueue(context, run, user, task.coordination.retry === true); }
      else { task.status = 'blocked'; task.coordination.status = 'paused'; task.coordination.summary = 'A coordenação foi interrompida. Retome pelo botão Resolver com a coordenadora.'; }
    }
    await context.store.save();
  }
  async work({ context, run, task, user, retry }) {
    this.projects.project(context.project.id, user);
    const state = context.store.state;
    if (retry) { await this.restart(context, task, user, task.feedback); return; }
    const consultations = [];
    for (let round = 0; round < 3 && !this.closing; round++) {
      const decision = await this.decide({ context, task, run, consultations, directory: this.directory });
      if (this.closing || task.coordination?.cancelled) throw new Error('Coordenação interrompida.');
      if (state.settings.paused) { task.status = 'coordinating'; task.coordination.status = 'queued'; this.queue.push(this.active); await context.store.save(); return; }
      if (state.settings.autonomy === 'manual') { task.status = run.result?.outcome === 'pass' ? 'approval' : 'blocked'; task.coordination.status = 'manual'; await context.store.save(); return; }
      this.projects.project(context.project.id, user);
      await this.mutate(async () => {
        if (task.coordination?.sourceRunId !== run.id || !task.runs.includes(run.id)) throw new Error('A demanda mudou durante a coordenação.');
        task.coordination.summary = sanitizeMemory(decision.summary); task.coordination.status = decision.action;
        event(state, `Coordenadora: ${decision.summary}`, task.id);
        await context.store.save();
      });
      if (decision.action === 'consult') {
        if (round === 2) throw new Error('O time não resolveu a dúvida após duas consultas. Confira a discussão e tente novamente.');
        const consultation = await context.runner.start(task, { consultation: true, role: decision.role, instructions: `${decision.instructions}\n\nDiscussão atual:\n${JSON.stringify(consultations.map(item => ({ role: item.role, result: item.result })))}`, userId: user.id });
        consultations.push(await consultation.completion);
        await this.report(user, context, task, `Conversa do time · ${roles.find(role => role.id === consultation.role)?.name}\n${consultation.result?.summary || consultation.error || 'Consulta sem parecer.'}`);
        continue;
      }
      await this.mutate(async () => {
        if (decision.action === 'advance') {
          if (run.status !== 'completed' || run.result?.outcome !== 'pass' || task.approval?.runId !== run.id || task.syncConflict || task.issue?.state === 'closed') throw new Error('A etapa não pode avançar sem resultado válido e evidências.');
          await context.runner.checkRevision(task); await context.memory.rememberApproval(task, run);
          run.approvedAt = now(); run.approvedBy = 'coordinator'; run.approvedFor = user.id; task.approval = null; task.automaticRevisions = 0; task.automaticSuggestions = 0;
          task.stage++; task.status = task.stage >= roles.length ? 'ready' : 'backlog'; if (task.stage >= roles.length) task.stage = roles.length - 1;
          task.coordination.status = 'completed';
        } else if (decision.action === 'human') {
          task.status = 'decision'; task.decision = { id: randomUUID(), status: 'pending', sourceRunId: run.id, question: decision.question, options: decision.options, recommendedIndex: Number.isInteger(decision.recommendedIndex) && decision.recommendedIndex >= 0 && decision.recommendedIndex < decision.options.length ? decision.recommendedIndex : -1, reason: decision.summary, delegation: decision.delegation || 'human_required', createdAt: now() };
          if (task.followCoordinatorSuggestions === true && decision.delegation === 'reversible' && task.decision.recommendedIndex >= 0 && (task.automaticSuggestions || 0) < 5) {
            const answer = task.decision.options[task.decision.recommendedIndex];
            Object.assign(task.decision, { status: 'delegated', answer, answeredBy: 'coordinator', delegatedBy: task.suggestionsDelegatedBy, answeredAt: now() });
            task.feedback = `${task.feedback || ''}\nEscolha delegada à coordenadora: ${decision.question}\nRecomendação adotada: ${answer}`.slice(-10000);
            task.status = 'backlog'; task.approval = null; task.automaticSuggestions = (task.automaticSuggestions || 0) + 1;
            event(state, `Sugestão seguida pela coordenadora: ${decision.question} → ${answer}`, task.id);
          }
        } else if (decision.action === 'blocked') { task.status = 'blocked'; }
        else if (['revise','retry'].includes(decision.action)) { task.status = 'backlog'; task.approval = null; }
        task.updatedAt = now(); await context.store.save();
      });
      const delegated = decision.action === 'human' && task.decision?.status === 'delegated';
      await this.report(user, context, task, delegated ? `Sugestão seguida automaticamente · ${task.decision.answer}\n${decision.summary}\nA escolha foi registrada conforme a configuração deste card. O time continuará a etapa.` : decision.action === 'human' ? `Preciso da sua decisão: ${decision.question}\n${decision.options.map((option,i) => `${i+1}. ${option}`).join('\n')}\nResponda pelo card.` : `Coordenadora · ${decision.summary}`);
      if (delegated) { await this.restart(context, task, user, task.feedback); return; }
      if (['revise','retry'].includes(decision.action)) {
        if ((task.automaticRevisions || 0) >= 2) throw new Error('O limite de duas tentativas automáticas de correção foi atingido. O card guarda o histórico para revisão.');
        task.automaticRevisions = (task.automaticRevisions || 0) + 1;
        if (decision.action === 'revise' && task.stage >= 3) task.stage = 2;
        await this.restart(context, task, user, decision.instructions);
      } else if (decision.action === 'advance' && task.status === 'backlog') await context.runner.start(task, { userId: user.id });
      return;
    }
  }
  async restart(context, task, user, feedback) {
    task.feedback = String(feedback === task.feedback ? feedback : `${task.feedback || ''}\nCoordenação: ${feedback || ''}`).slice(-10000); task.approval = null; task.status = 'backlog';
    for (const previous of context.store.state.runs.filter(item => task.runs.includes(item.id) && roles.findIndex(role => role.id === item.role) >= task.stage)) delete previous.approvedAt;
    await context.store.save(); await context.runner.start(task, { userId: user.id });
  }
  async answer(context, task, user, input) {
    const decision = task.decision;
    if (task.status !== 'decision' || !decision || decision.status !== 'pending' || decision.id !== input.decisionId) throw new Error('Esta decisão já foi respondida ou mudou. Atualize o card.');
    const answer = Number.isInteger(input.optionIndex) ? decision.options[input.optionIndex] : String(input.answer || '').trim();
    if (!answer || answer.length > 3000) throw new Error('Escolha uma opção ou escreva uma resposta de até 3 mil caracteres.');
    const run = context.store.state.runs.find(item => item.id === decision.sourceRunId); if (!run) throw new Error('Resultado original não encontrado.');
    decision.status = 'answered'; decision.answer = answer; decision.answeredBy = user.id; decision.answeredAt = now();
    task.feedback = `${task.feedback || ''}\nDecisão humana: ${decision.question}\nResposta: ${answer}`.slice(-10000);
    event(context.store.state, `Decisão respondida: ${answer}`, task.id);
    if (context.store.state.settings.autonomy === 'manual') { task.status = 'backlog'; task.approval = null; await context.store.save(); return; }
    await this.enqueue(context, run, user, true);
  }
  async cancel(context) {
    const job = this.active?.context === context ? this.active : this.queue.find(item => item.context === context);
    if (!job) throw new Error('Não há coordenação ativa neste projeto.');
    job.task.coordination.cancelled = true; job.task.status = 'blocked';
    this.queue = this.queue.filter(item => item !== job);
    context.coordinationChild?.kill();
    if (context.runner.active) await context.runner.stop('Coordenação interrompida pelo usuário.');
    await context.store.save();
  }
  async close() {
    this.closing = true; const active = this.active;
    active?.context.coordinationChild?.kill();
    if (active?.context.runner.active?.child) await active.context.runner.stop('Coordenação encerrada com a aplicação.');
    await this.operation;
    if (active?.task.status === 'coordinating') { active.task.status = 'blocked'; active.task.coordination.status = 'paused'; await active.context.store.save(); }
  }
}
