// Validação manual: faz duas chamadas reais ao Codex em um repositório descartável.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Accounts } from '../lib/accounts.mjs';
import { ChatService } from '../lib/chat.mjs';
import { ManagementService } from '../lib/management.mjs';
import { AgentRunner } from '../lib/agents.mjs';
import { Store, createTask } from '../lib/store.mjs';
if (!process.argv.includes('--run-real-models')) throw new Error('Use --run-real-models para autorizar chamadas reais aos modelos.');
const directory = await mkdtemp(join(tmpdir(), 'orbit-live-manager-'));
let chat; let accounts; let context;
try {
  await promisify(execFile)('git', ['init', directory], { windowsHide: true });
  await writeFile(join(directory, 'README.md'), '# Projeto fictício de validação\nLista de tarefas em HTML/JS. Demanda: destacar labels por cor estável, com bom contraste e filtro existente preservado. Não há dados reais.');
  accounts = new Accounts(join(directory, 'data'));
  const user = accounts.createUser({ username: 'validacao', displayName: 'Validação', password: 'temporaria-sem-uso-real-123' }, true);
  const store = await new Store(join(directory, 'data', 'project')).open();
  Object.assign(store.state.settings, { projectName: 'Validação temporária', projectPath: directory });
  const task = createTask(store.state, { title: 'Labels coloridas', body: 'Exibir labels com cor estável, contraste acessível e preservar os filtros. Avaliação breve; não implementar.' });
  context = { project: { id: 'temporary' }, store, memory: { context: async () => '' } };
  context.runner = new AgentRunner(store, context.memory);
  const projects = { project: id => { if (id !== 'temporary') throw new Error('Projeto inválido'); }, hasActiveRun: () => Boolean(context.runner.active) };
  chat = new ChatService(accounts, join(directory, 'data'));
  chat.management = new ManagementService({ projects, mutate: action => action() });
  await chat.send(user, context, { message: 'Acione o Product Owner para avaliar brevemente a complexidade da primeira demanda. Quero o parecer do especialista nesta conversa; faça uma consulta, sem implementar.' });
  const request = chat.active;
  await request.done;
  const consultation = store.state.runs.find(run => run.purpose === 'consultation');
  if (!consultation) throw new Error('A coordenadora não delegou ao especialista: ' + chat.history(user, 'temporary').messages.at(-1)?.content);
  await consultation.completion;
  await new Promise(resolve => setImmediate(resolve));
  if (consultation.status !== 'completed') throw new Error('Consulta falhou: ' + consultation.error);
  const messages = chat.history(user, 'temporary').messages;
  if (!messages.at(-1).content.includes('Resultado recebido')) throw new Error('Parecer não chegou à conversa.');
  if (task.stage !== 0 || task.status !== 'backlog') throw new Error('Consulta alterou a etapa do card.');
  console.log(JSON.stringify({ delegated: true, role: consultation.role, providerCompleted: true, resultDelivered: true, stagePreserved: true, summary: consultation.result.summary }));
} finally {
  await chat?.close();
  if (context?.runner.active) await context.runner.stop('Validação encerrada.');
  accounts?.close(); await rm(directory, { recursive: true, force: true });
}
