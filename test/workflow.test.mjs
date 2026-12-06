import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, initialState, createTask, roles } from '../lib/store.mjs';
import { mergeIssues } from '../lib/github.mjs';
import { agentPrompt, AgentRunner } from '../lib/agents.mjs';

const issue = (extra = {}) => ({ number: 12, title: 'Cadastro de grupos', body: 'Critérios do cadastro', state: 'open', html_url: 'https://github.com/renatojusto/jextor/issues/12', updated_at: '2026-12-06T12:00:00Z', labels: [{ name: 'feature' }], ...extra });

test('criação valida título e começa no PO sem disparar agentes', () => {
  const state = initialState();
  assert.throws(() => createTask(state, { title: '  ' }));
  assert.throws(() => createTask(state, { title: 'x'.repeat(201) }));
  const task = createTask(state, { title: '  Nova demanda  ', priority: 'invalid' });
  assert.equal(task.title, 'Nova demanda');
  assert.equal(task.stage, 0);
  assert.equal(task.status, 'backlog');
  assert.equal(task.priority, 'normal');
  assert.equal(state.runs.length, 0);
});

test('sincronização repetida não duplica issues e preserva estágio local', () => {
  const state = initialState();
  assert.equal(mergeIssues(state, [issue()]), 1);
  state.tasks[0].stage = 3;
  assert.equal(mergeIssues(state, [issue()]), 0);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].stage, 3);
});

test('atualização remota é importada se não há edição local ou execução', () => {
  const state = initialState(); mergeIssues(state, [issue()]);
  mergeIssues(state, [issue({ title: 'Título atualizado', updated_at: '2026-12-06T13:00:00Z' })]);
  assert.equal(state.tasks[0].title, 'Título atualizado');
  assert.equal(state.tasks[0].syncConflict, undefined);
});

test('conflito não sobrescreve rascunho local e mantém versão remota para decisão', () => {
  const state = initialState(); mergeIssues(state, [issue()]);
  const task = state.tasks[0]; task.title = 'Minha edição'; task.dirty = true;
  mergeIssues(state, [issue({ title: 'Outra edição', updated_at: '2026-12-06T13:00:00Z' })]);
  assert.equal(task.title, 'Minha edição');
  assert.equal(task.syncConflict, true);
  assert.equal(task.remoteVersion.title, 'Outra edição');
});

test('alteração de requisito remoto não muda silenciosamente uma execução aprovada', () => {
  const state = initialState(); mergeIssues(state, [issue()]);
  const task = state.tasks[0]; task.runs.push('run-anterior'); task.status = 'approval';
  mergeIssues(state, [issue({ body: 'Novo escopo', updated_at: '2026-12-06T13:00:00Z' })]);
  assert.equal(task.body, 'Critérios do cadastro');
  assert.equal(task.syncConflict, true);
});

test('fechar e reabrir uma issue acompanha o backlog sem executar agentes', () => {
  const state = initialState(); mergeIssues(state, [issue({ state: 'closed' })]);
  assert.equal(state.tasks[0].status, 'done');
  mergeIssues(state, [issue({ state: 'open' })]);
  assert.equal(state.tasks[0].status, 'backlog');
  assert.equal(state.runs.length, 0);
});

test('persistência sobrevive ao reinício e marca execução pendente como interrompida', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-store-'));
  try {
    const store = await new Store(directory).open();
    const task = createTask(store.state, { title: 'Tarefa persistida' });
    task.status = 'running';
    store.state.runs.push({ id: 'run-1', status: 'running' });
    await store.save();
    const restored = await new Store(directory).open();
    assert.equal(restored.state.tasks[0].title, 'Tarefa persistida');
    assert.equal(restored.state.tasks[0].status, 'blocked');
    assert.equal(restored.state.runs[0].status, 'interrupted');
    assert.equal(JSON.parse(await readFile(join(directory, 'state.json'), 'utf8')).version, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('estado corrompido não é substituído por um backlog vazio', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-corrupt-'));
  try {
    await writeFile(join(directory, 'state.json'), '{invalid');
    await assert.rejects(() => new Store(directory).open(), SyntaxError);
    assert.equal(await readFile(join(directory, 'state.json'), 'utf8'), '{invalid');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('cada papel carrega sua especialização e apenas resultados aprovados', () => {
  const state = initialState(); const task = createTask(state, { title: 'Demanda' });
  state.runs.push({ id: 'approved', role: 'po', approvedAt: 'agora', result: { summary: 'ACEITE-APROVADO' } }, { id: 'unapproved', role: 'lead', result: { summary: 'PLANO-NAO-APROVADO' } });
  task.runs = ['approved', 'unapproved'];
  const prompts = roles.map((role, stage) => { task.stage = stage; return agentPrompt(task, state); });
  assert.equal(new Set(prompts).size, 6);
  assert.ok(prompts[0].includes('produto e negócio'));
  assert.ok(prompts[1].includes('arquitetura e contratos'));
  assert.ok(prompts[2].includes('engenharia full stack'));
  assert.ok(prompts[3].includes('revisor independente'));
  assert.ok(prompts[4].includes('matriz de cenários'));
  assert.ok(prompts[5].includes('NÃO publica'));
  for (const prompt of prompts) {
    assert.ok(prompt.includes('ACEITE-APROVADO'));
    assert.ok(!prompt.includes('PLANO-NAO-APROVADO'));
  }
});

test('runner bloqueia conflito, entrega pronta, pausa e concorrência sem chamar o Codex', async () => {
  const state = initialState(); const task = createTask(state, { title: 'Demanda' });
  const runner = new AgentRunner({ state, save: async () => {} });
  task.syncConflict = true;
  await assert.rejects(() => runner.start(task), /Resolva a alteração/);
  task.syncConflict = false; task.status = 'ready';
  await assert.rejects(() => runner.start(task), /decisão pendente/);
  task.status = 'backlog'; state.settings.paused = true;
  await assert.rejects(() => runner.start(task), /pausado/);
  state.settings.paused = false; runner.active = {};
  await assert.rejects(() => runner.start(task), /já está executando/);
});
