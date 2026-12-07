import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const roles = [
  { id: 'po', name: 'Product Owner', short: 'PO', color: 'violet', description: 'Transforma a demanda em critérios claros de aceite.' },
  { id: 'lead', name: 'Líder técnico', short: 'LT', color: 'blue', description: 'Define a solução e verifica impactos e dependências.' },
  { id: 'developer', name: 'Desenvolvedor', short: 'DV', color: 'cyan', description: 'Implementa e testa em uma branch isolada.' },
  { id: 'review', name: 'Code Review', short: 'CR', color: 'amber', description: 'Revisa o código, a segurança e os critérios de aceite.' },
  { id: 'qa', name: 'Quality Assurance', short: 'QA', color: 'pink', description: 'Executa verificações e reúne evidências da entrega.' },
  { id: 'deploy', name: 'Deploy', short: 'DP', color: 'green', description: 'Prepara o plano de publicação e rollback, sem executar o deploy.' }
];

export const now = () => new Date().toISOString();
export function initialState() {
  return {
    version: 1,
    settings: { projectName: 'Meu projeto', repository: '', projectPath: '', monthlyBudget: 50, paused: false },
    tasks: [], runs: [], events: [], lastSync: null,
    github: { connected: false, message: 'Conecte o GitHub CLI para sincronizar as issues.' }
  };
}

export function event(state, message, taskId = null, kind = 'info') {
  state.events.unshift({ id: randomUUID(), at: now(), message, taskId, kind });
  state.events = state.events.slice(0, 500);
}

export function createTask(state, input) {
  const title = String(input.title || '').trim();
  if (!title || title.length > 200) {
    throw new Error('Informe um título com até 200 caracteres.');
  }
  const task = {
    id: randomUUID(), title, body: String(input.body || '').slice(0, 20000),
    priority: ['high', 'normal', 'low'].includes(input.priority) ? input.priority : 'normal',
    status: 'backlog', stage: 0, issue: null, runs: [], approval: null, followCoordinatorSuggestions: false,
    createdAt: now(), updatedAt: now(), feedback: '', worktree: null, branch: null
  };
  state.tasks.unshift(task);
  event(state, 'Demanda criada: ' + title, task.id);
  return task;
}

export class Store {
  constructor(directory) { this.directory = directory; this.queue = Promise.resolve(); }
  async open() {
    await mkdir(this.directory, { recursive: true });
    try {
      this.state = JSON.parse(await readFile(join(this.directory, 'state.json'), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') { throw error; }
      this.state = initialState();
    }
    for (const task of this.state.tasks) {
      if (task.status === 'running') {
        task.status = 'blocked';
        task.approval = null;
        event(this.state, 'Execução interrompida. Confira o histórico antes de tentar novamente.', task.id, 'warning');
      }
    }
    for (const run of this.state.runs) {
      if (run.status === 'running') { run.status = 'interrupted'; run.endedAt = now(); }
    }
    await this.save();
    return this;
  }
  save() {
    const content = JSON.stringify(this.state, null, 2);
    this.queue = this.queue.catch(() => {}).then(async () => {
      const path = join(this.directory, 'state.json');
      await writeFile(path + '.tmp', content, { mode: 0o600 });
      await rename(path + '.tmp', path);
    });
    return this.queue;
  }
}
