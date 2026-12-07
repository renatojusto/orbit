import test from 'node:test';
import assert from 'node:assert/strict';
import { TeamCoordinator, parseTeamDecision } from '../lib/team-coordinator.mjs';
import { initialState, createTask } from '../lib/store.mjs';

function fixture(decisions, outcome = 'pass') {
  const state = initialState(); const task = createTask(state, { title: 'Demanda' });
  const run = { id: 'r1', taskId: task.id, role: 'po', requestedBy: 'owner', status: 'completed', result: { outcome, summary: 'Resultado', details: 'Evidências', nextSteps: [] } };
  state.runs.push(run); task.runs.push(run.id); task.status = 'approval'; task.approval = { runId: run.id };
  const starts = []; const reports = []; const consulted = [];
  const context = { project: { id: 'p' }, store: { state, save: async () => {} }, memory: { rememberApproval: async () => {} }, runner: {
    checkRevision: async () => {}, start: async (target, options) => {
      starts.push({ stage: target.stage, options });
      if (options.consultation) return { role: options.role, completion: Promise.resolve({ role: options.role, status: 'completed', result: { summary: 'Parecer técnico', outcome: 'pass', details: 'Causa identificada', nextSteps: [] } }) };
      return { id: 'next', role: 'lead' };
    }
  } };
  const user = { id: 'owner' };
  const team = new TeamCoordinator({ projects: { project: (id, user) => { if (user.id !== 'owner') throw new Error('Sem acesso'); }, hasActiveRun: () => false }, directory: '', accounts: {}, mutate: action => action(), report: async (...args) => reports.push(args.at(-1)), decide: async ({ consultations }) => { consulted.push([...consultations]); return decisions.shift(); } });
  return { team, context, state, task, run, user, starts, reports, consulted, async execute() { await team.enqueue(context, run, user); await team.operation; } };
}
const decision = (action, extra = {}) => ({ action, summary: 'Decisão com evidência', instructions: 'Completar a validação', role: null, question: '', options: [], recommendedIndex: -1, ...extra });

test('card pode delegar recomendação reversível sem simular resposta humana ou aprovação', async () => {
  const s = fixture([decision('human', { question: 'Como começar?', options: ['Local', 'Integração completa'], recommendedIndex: 0, delegation: 'reversible' })], 'blocked');
  s.task.followCoordinatorSuggestions = true; s.task.suggestionsDelegatedBy = s.user.id;
  await s.execute();
  assert.equal(s.task.decision.status, 'delegated'); assert.equal(s.task.decision.answeredBy, 'coordinator');
  assert.equal(s.task.decision.answer, 'Local'); assert.equal(s.starts.length, 1);
  assert.equal(s.run.approvedAt, undefined); assert.match(s.task.feedback, /Escolha delegada/);
});

test('delegação preserva decisão humana para risco, ausência de recomendação e limite de tentativas', async () => {
  for (const extra of [{ delegation: 'human_required' }, { recommendedIndex: -1 }, { attempts: 5 }]) {
    const s = fixture([decision('human', { question: 'Escolha?', options: ['A', 'B'], recommendedIndex: 0, delegation: 'reversible', ...extra })]);
    s.task.followCoordinatorSuggestions = true; s.task.automaticSuggestions = extra.attempts || 0;
    await s.execute(); assert.equal(s.task.decision.status, 'pending'); assert.equal(s.starts.length, 0);
  }
});

test('etapa válida avança pela coordenadora com identidade própria e inicia próximo subagente', async () => {
  const s = fixture([decision('advance')]); await s.execute();
  assert.equal(s.run.approvedBy, 'coordinator'); assert.equal(s.run.approvedFor, 'owner');
  assert.equal(s.task.stage, 1); assert.equal(s.task.approval, null); assert.equal(s.starts[0].stage, 1);
  assert.equal(s.task.decision, undefined);
});
test('coordenadora não pode aprovar resultado bloqueado ou revisão alterada', async () => {
  const blocked = fixture([decision('advance')], 'blocked'); await blocked.execute();
  assert.equal(blocked.task.status, 'blocked'); assert.equal(blocked.task.stage, 0); assert.equal(blocked.starts.length, 0); assert.equal(blocked.run.approvedAt, undefined);
  const changed = fixture([decision('advance')]); changed.context.runner.checkRevision = async () => { throw new Error('Código mudou'); }; await changed.execute();
  assert.equal(changed.task.status, 'blocked'); assert.equal(changed.run.approvedAt, undefined);
});
test('dúvida passa por especialista isolado e parecer volta à coordenadora antes da decisão', async () => {
  const s = fixture([decision('consult', { role: 'lead' }), decision('revise')], 'blocked'); await s.execute();
  assert.equal(s.starts[0].options.consultation, true); assert.equal(s.starts[0].options.role, 'lead');
  assert.equal(s.consulted[1][0].result.summary, 'Parecer técnico');
  assert.equal(s.starts.length, 2); assert.equal(s.task.stage, 0); assert.ok(s.task.feedback.includes('Completar a validação'));
  assert.equal(s.run.approvedAt, undefined); assert.equal(s.task.decision, undefined);
});
test('pergunta humana tem opções, rejeita resposta antiga e retoma após escolha atual', async () => {
  const s = fixture([decision('human', { question: 'O recurso vale para todos?', options: ['Todos os projetos', 'Somente este projeto'], recommendedIndex: 1 })], 'blocked'); await s.execute();
  assert.equal(s.task.status, 'decision'); assert.equal(s.task.decision.recommendedIndex, 1);
  const id = s.task.decision.id;
  await assert.rejects(s.team.answer(s.context, s.task, s.user, { decisionId: 'antiga', optionIndex: 0 }), /mudou/);
  await assert.rejects(s.team.answer(s.context, s.task, s.user, { decisionId: id, optionIndex: 9 }), /Escolha/);
  await s.team.answer(s.context, s.task, s.user, { decisionId: id, optionIndex: 1 }); await s.team.operation;
  assert.equal(s.task.decision.status, 'answered'); assert.ok(s.task.feedback.includes('Somente este projeto')); assert.equal(s.starts.length, 1);
  await assert.rejects(s.team.answer(s.context, s.task, s.user, { decisionId: id, optionIndex: 0 }), /respondida/);
});
test('impedimento técnico não vira decisão humana e correções têm limite', async () => {
  const s = fixture([decision('blocked')], 'blocked'); await s.execute();
  assert.equal(s.task.status, 'blocked'); assert.equal(s.task.decision, undefined);
  const retry = fixture([decision('revise')], 'needs_changes'); retry.task.automaticRevisions = 2; await retry.execute();
  assert.equal(retry.starts.length, 0); assert.equal(retry.task.status, 'blocked');
});
test('pausa impede novas avaliações, manual e cancelamento não reiniciam sozinhos', async () => {
  const s = fixture([decision('advance')]); s.state.settings.paused = true; await s.execute(); assert.equal(s.team.active, null); assert.equal(s.starts.length, 0);
  const manual = fixture([decision('advance')]); manual.state.settings.autonomy = 'manual'; await manual.execute(); assert.equal(manual.task.status, 'approval'); assert.equal(manual.starts.length, 0);
  const cancelled = fixture([decision('revise')]); cancelled.run.status = 'cancelled'; await cancelled.execute(); assert.equal(cancelled.starts.length, 0);
});
test('contrato humano exige pergunta útil e opções válidas', () => {
  assert.throws(() => parseTeamDecision(JSON.stringify(decision('human'))));
  assert.throws(() => parseTeamDecision(JSON.stringify(decision('consult', { role: 'developer' }))));
  assert.equal(parseTeamDecision(JSON.stringify(decision('blocked'))).action, 'blocked');
});
test('trocar para modo manual remove avaliação enfileirada e preserva aprovação humana', async () => {
  const s = fixture([decision('advance')]); s.state.settings.paused = true; await s.execute();
  s.state.settings.autonomy = 'manual'; s.state.settings.paused = false; await s.team.pump();
  assert.equal(s.team.queue.length, 0); assert.equal(s.task.status, 'approval'); assert.equal(s.starts.length, 0);
});
test('retry resolve impedimento de ambiente no QA sem voltar para implementação', async () => {
  const s = fixture([decision('retry')], 'blocked'); s.task.stage = 4; s.run.role = 'qa'; await s.execute();
  assert.equal(s.starts.length, 1); assert.equal(s.starts[0].stage, 4); assert.equal(s.run.approvedAt, undefined);
});
test('retomada persistida preserva retry do QA após reiniciar o processo', async () => {
  const s = fixture([], 'blocked'); s.task.stage = 4; s.run.role = 'qa';
  s.task.status = 'coordinating'; s.task.coordination = { sourceRunId: s.run.id, status: 'queued', retry: true };
  s.team.accounts = { safeUser: row => row, db: { prepare: () => ({ get: () => s.user }) } };
  await s.team.observe(s.context); await s.team.operation;
  assert.equal(s.starts.length, 1); assert.equal(s.starts[0].stage, 4); assert.equal(s.consulted.length, 0);
});
