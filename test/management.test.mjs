import test from 'node:test';
import assert from 'node:assert/strict';
import { ManagementService, parseManagementReply } from '../lib/management.mjs';
import { initialState, createTask } from '../lib/store.mjs';
import { agentPrompt } from '../lib/agents.mjs';

function scenario() {
  const state = initialState();
  const task = createTask(state, { title: 'Primeira demanda' });
  const user = { id: 'owner', displayName: 'Gestor' };
  const calls = [];
  const context = { project: { id: 'p1' }, store: { state, save: async () => {} }, runner: {
    start: async (task, options) => { calls.push({ task, options }); return { id: 'run', role: options.role || 'po' }; },
    checkRevision: async () => { calls.push('revision'); }
  }, memory: { rememberApproval: async () => { calls.push('memory'); } } };
  const projects = { project: (id, requesting) => { if (id !== 'p1' || requesting.id !== 'owner') throw new Error('Sem acesso.'); }, hasActiveRun: () => false };
  const manager = new ManagementService({ projects, sync: async () => {}, mutate: operation => operation() });
  return { state, task, user, calls, context, projects, manager };
}

test('coordenação não anuncia encaminhamento de execução interrompida', async () => {
  const s = scenario(); let enqueued = false;
  s.manager.team = { enqueue: async () => { enqueued = true; } };
  s.state.runs.push({ id: 'interrupted', taskId: s.task.id, status: 'interrupted' });
  await assert.rejects(s.manager.execute(s.user, s.context, { type: 'coordinate_task', taskId: s.task.id }), /interrompida/);
  assert.equal(enqueued, false);
});

test('coordenadora delega complexidade ao PO sem avançar ou aprovar a demanda', async () => {
  const s = scenario(); s.task.stage = 3; s.task.status = 'approval'; s.task.approval = { runId: 'review' };
  const result = await s.manager.execute(s.user, s.context, { type: 'consult_agent', taskId: s.task.id, role: 'po', instructions: 'Avalie a complexidade.' });
  assert.equal(s.calls[0].options.consultation, true);
  assert.equal(s.calls[0].options.role, 'po');
  assert.equal(s.task.stage, 3); assert.equal(s.task.status, 'approval');
  assert.deepEqual(s.task.approval, { runId: 'review' });
  assert.equal(result.run.id, 'run');
  assert.ok(s.state.events.some(item => item.message.includes('Gestor')));
  const prompt = agentPrompt(s.task, s.state, '', s.calls[0].options);
  assert.ok(prompt.includes('produto e negócio')); assert.ok(prompt.includes('Avalie a complexidade.'));
});

test('ações só alcançam projeto autorizado e IDs exatos, sem shell ou salto de etapas', async () => {
  const s = scenario();
  await assert.rejects(s.manager.execute({ id: 'other' }, s.context, { type: 'pause_team' }), /Sem acesso/);
  await assert.rejects(s.manager.execute(s.user, s.context, { type: 'set_priority', taskId: 'card-outro-projeto', priority: 'high' }), /neste projeto/);
  await assert.rejects(s.manager.execute(s.user, s.context, { type: 'start_agent', taskId: s.task.id, role: 'developer' }), /etapa atual/);
  await assert.rejects(s.manager.execute(s.user, s.context, { type: 'shell', command: 'anything' }), /não permitida/);
  assert.equal(s.calls.length, 0);
});

test('gestão cria, prioriza, edita, pausa e retoma com estado persistido', async () => {
  const s = scenario();
  await s.manager.execute(s.user, s.context, { type: 'create_task', title: 'Nova demanda', body: 'Critérios' });
  const created = s.state.tasks[0]; assert.equal(created.projectId, 'p1');
  await s.manager.execute(s.user, s.context, { type: 'set_priority', taskId: created.id, priority: 'high' });
  assert.equal(created.priority, 'high');
  await s.manager.execute(s.user, s.context, { type: 'edit_task', taskId: created.id, title: 'Revisada' });
  assert.equal(created.body, 'Critérios'); assert.equal(created.title, 'Revisada');
  await s.manager.execute(s.user, s.context, { type: 'pause_team' }); assert.equal(s.state.settings.paused, true);
  await s.manager.execute(s.user, s.context, { type: 'resume_team' }); assert.equal(s.state.settings.paused, false);
});

test('aprovação via chat preserva gates de resultado, revisão e memória e identifica usuário', async () => {
  const s = scenario();
  await assert.rejects(s.manager.execute(s.user, s.context, { type: 'approve_step', taskId: s.task.id }), /pendente/);
  s.task.status = 'approval'; s.task.approval = { runId: 'r' };
  const run = { id: 'r', result: { outcome: 'blocked' } }; s.state.runs.push(run);
  await assert.rejects(s.manager.execute(s.user, s.context, { type: 'approve_step', taskId: s.task.id }), /impedimentos/);
  run.result.outcome = 'pass';
  await s.manager.execute(s.user, s.context, { type: 'approve_step', taskId: s.task.id });
  assert.deepEqual(s.calls, ['revision', 'memory']);
  assert.equal(run.approvedBy, 'owner'); assert.equal(s.task.stage, 1); assert.equal(s.task.approval, null);
});

test('contrato rejeita resposta inválida, ação desconhecida e parâmetros adicionais', () => {
  assert.throws(() => parseManagementReply('Executei tudo!'));
  assert.throws(() => parseManagementReply(JSON.stringify({ reply: '', actions: [{ type: 'shell' }] })));
  assert.throws(() => parseManagementReply(JSON.stringify({ reply: '', actions: [{ type: 'pause_team', command: 'x' }] })));
  assert.equal(parseManagementReply('{"reply":"Olá","actions":[]}').reply, 'Olá');
});
