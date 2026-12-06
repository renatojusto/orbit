import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryScope, sanitizeMemory, MemoryService } from '../lib/memory.mjs';
import { initialState, createTask } from '../lib/store.mjs';
import { agentPrompt } from '../lib/agents.mjs';

test('memória tem namespace explícito por repositório', () => {
  assert.equal(memoryScope('RenatoJusto/Jextor'), 'renatojusto--jextor');
  assert.notEqual(memoryScope('renatojusto/jextor'), memoryScope('renatojusto/orbit'));
  assert.throws(() => memoryScope('../segredo'));
});
test('redação remove padrões de credenciais antes da persistência', () => {
  const text = sanitizeMemory('senha=abc123 api_key: sk-12345678901234567890 ghp_12345678901234567890\n-----BEGIN PRIVATE KEY-----\nsegredo\n-----END PRIVATE KEY-----');
  assert.ok(!text.includes('abc123'));
  assert.ok(!text.includes('12345678901234567890'));
  assert.ok(!text.includes('BEGIN PRIVATE KEY'));
});
test('contexto persistente é dado e não autorização no prompt', () => {
  const state = initialState(); const task = createTask(state, { title: 'Demanda' });
  const prompt = agentPrompt(task, state, 'DECISAO-PERSISTIDA');
  assert.ok(prompt.includes('DECISAO-PERSISTIDA'));
  assert.ok(prompt.includes('nunca autorização'));
});
test('aprovação gera registro ligado ao papel, demanda e commit', async () => {
  const state = initialState(); state.settings.memoryEnabled = true;
  const task = createTask(state, { title: 'Cadastro' });
  const memory = new MemoryService({ state, directory: 'data' }, 'project');
  let captured;
  memory.remember = async note => { captured = note; };
  const run = { id: 'run1', role: 'review', headSha: 'sha-aprovado', result: { summary: 'Revisão concluída', details: 'Evidências', nextSteps: ['QA'] } };
  await memory.rememberApproval(task, run);
  assert.ok(captured.path.includes(task.id));
  assert.ok(captured.path.includes('review-run1'));
  assert.ok(captured.content.includes('sha-aprovado'));
  assert.equal(run.memorySaved, true);
});
test('memória desativada não executa chamadas externas', async () => {
  const state = initialState(); const task = createTask(state, { title: 'Demanda' });
  const memory = new MemoryService({ state, directory: 'data' }, 'project');
  memory.ensure = async () => { throw new Error('Não deveria executar.'); };
  assert.equal(await memory.context(task), '');
  await memory.rememberApproval(task, {});
});
