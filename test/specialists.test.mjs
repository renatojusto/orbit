import test from 'node:test';
import assert from 'node:assert/strict';
import { saveExpertise, saveProfile, specialistProfile, specialistSettings, defaultProfiles } from '../lib/specialists.mjs';
import { agentPrompt } from '../lib/agents.mjs';
import { buildChatPrompt } from '../lib/chat.mjs';
import { initialState, createTask } from '../lib/store.mjs';
import { codexPermissions, independentAgentEnvironment, specialistSandbox } from '../lib/codex-runtime.mjs';

test('perfil e stack são explícitos por projeto sem modificar padrões ou outros projetos', () => {
  const java = initialState(); const node = initialState();
  saveExpertise(java.settings, { primaryLanguage: 'Java', techStack: 'Spring Boot', projectDescription: 'ERP da equipe', autonomy: 'coordinator' });
  saveProfile(java.settings, 'po', { instructions: 'Especialista no domínio de ERP Java.' });
  const task = createTask(java, { title: 'Requisito' });
  const prompt = agentPrompt(task, java);
  assert.ok(prompt.includes('Linguagem principal: Java')); assert.ok(prompt.includes('ERP Java')); assert.ok(prompt.includes('subagente especialista'));
  assert.equal(specialistProfile(node.settings, 'po'), defaultProfiles.po);
  const chat = buildChatPrompt({ userMessage: 'Oi', settings: java.settings, tasks: [task], history: [], memory: '' });
  assert.ok(chat.includes('Java')); assert.ok(chat.includes('Spring Boot'));
  saveProfile(java.settings, 'po', { reset: true }); assert.equal(specialistProfile(java.settings, 'po'), defaultProfiles.po);
  assert.equal(specialistSettings(java.settings).profiles.length, 7);
});
test('configuração rejeita perfis desconhecidos e valores fora dos limites', () => {
  const settings = initialState().settings;
  assert.throws(() => saveProfile(settings, '__proto__', { instructions: 'x' }));
  assert.throws(() => saveProfile(settings, 'qa', { instructions: 'x'.repeat(16001) }));
  assert.throws(() => saveExpertise(settings, { primaryLanguage: 'Java', techStack: '', projectDescription: '', autonomy: 'full-access' }));
});
test('subagentes não herdam IPC da sessão pai mas preservam autenticação e políticas', () => {
  const env = independentAgentEnvironment({ PATH: 'path', CODEX_HOME: 'home', CODEX_WINDOWS_REGISTERED_CORE: 'parent', CODEX_APP_TOOLS_PIPE_PATH: 'pipe', CODEX_THREAD_ID: 'parent-thread', CODEX_PERMISSION_PROFILE: 'policy', CODEX_SANDBOX_NETWORK_DISABLED: '1', OPENAI_API_KEY: 'fake' });
  assert.equal(env.CODEX_THREAD_ID, undefined); assert.equal(env.CODEX_WINDOWS_REGISTERED_CORE, undefined);
  assert.equal(env.CODEX_PERMISSION_PROFILE, 'policy'); assert.equal(env.CODEX_SANDBOX_NETWORK_DISABLED, '1'); assert.equal(env.CODEX_HOME, 'home'); assert.equal(env.OPENAI_API_KEY, 'fake');
  const args = codexPermissions('read-only', 'win32');
  assert.ok(args.includes('read-only')); assert.ok(args.includes('approvals_reviewer="auto_review"'));
  assert.ok(!args.includes('--ignore-rules')); assert.ok(!args.includes('danger-full-access'));
  assert.equal(specialistSandbox('qa'), 'workspace-write'); assert.equal(specialistSandbox('review'), 'read-only'); assert.equal(specialistSandbox('qa', true), 'read-only');
});
