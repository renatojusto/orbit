import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from './store.mjs';
import { MemoryService } from './memory.mjs';
import { AgentRunner } from './agents.mjs';

export function validateProject(input) {
  const name = String(input.name || '').trim();
  const projectPath = String(input.projectPath || '').trim();
  const connector = input.connector;
  if (!name || name.length > 80 || !isAbsolute(projectPath)) { throw new Error('Informe nome e caminho absoluto do projeto.'); }
  if (!['github', 'azure-devops'].includes(connector)) { throw new Error('Escolha GitHub ou Azure DevOps.'); }
  const project = { id: randomUUID(), name, projectPath, connector, shared: Boolean(input.shared) };
  if (connector === 'github') {
    if (!/^[\w.-]+\/[\w.-]+$/.test(input.repository || '') || input.repository.split('/').some(part => ['.', '..'].includes(part))) { throw new Error('Informe proprietário/repositório do GitHub.'); }
    project.repository = input.repository;
  } else {
    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(input.azureOrganization || '') || !String(input.azureProject || '').trim()) { throw new Error('Informe organização e projeto Azure.'); }
    project.azureOrganization = input.azureOrganization;
    project.azureProject = input.azureProject.trim().slice(0, 100);
    project.azureWorkItemType = String(input.azureWorkItemType || 'Task').trim().slice(0, 80);
  }
  return project;
}

export class ProjectManager {
  constructor(directory, root) { this.directory = directory; this.root = root; this.contexts = new Map(); this.pending = new Map(); this.queue = Promise.resolve(); }
  async open() {
    await mkdir(this.directory, { recursive: true });
    try { this.catalog = JSON.parse(await readFile(join(this.directory, 'projects.json'), 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') { throw error; }
      // Instalações novas começam vazias; apenas dados já existentes são migrados.
      this.catalog = { version: 1, defaultProjectId: null, projects: [] };
      let legacy;
      try { legacy = JSON.parse(await readFile(join(this.directory, 'state.json'), 'utf8')); }
      catch (legacyError) { if (legacyError.code !== 'ENOENT') throw legacyError; }
      if (legacy?.settings?.projectPath && legacy.settings.repository) {
        const settings = legacy.settings;
        const id = 'legacy';
        this.catalog.defaultProjectId = id;
        this.catalog.projects.push({ id, name: settings.projectName || 'Projeto existente', projectPath: settings.projectPath,
          connector: settings.connector || 'github', repository: settings.repository, storage: 'legacy',
          memoryNamespace: settings.memoryNamespace || settings.repository.toLowerCase().replace('/', '--'), ownerId: null, shared: false });
      }
      await this.save();
    }
    return this;
  }
  save() {
    const data = JSON.stringify(this.catalog, null, 2);
    this.queue = this.queue.catch(() => {}).then(async () => { const path = join(this.directory, 'projects.json'); await writeFile(path + '.tmp', data, { mode: 0o600 }); await rename(path + '.tmp', path); });
    return this.queue;
  }
  visible(user) { return this.catalog.projects.filter(project => project.ownerId === user.id || project.shared); }
  project(id, user) {
    const project = this.catalog.projects.find(project => project.id === id);
    if (!project || !(project.ownerId === user.id || project.shared)) { throw new Error('Projeto não encontrado ou sem acesso.'); }
    return project;
  }
  async claimInitial(user) {
    let changed = false;
    for (const project of this.catalog.projects) { if (!project.ownerId) { project.ownerId = user.id; changed = true; } }
    if (changed) { await this.save(); }
  }
  async create(input, user) {
    const project = { ...validateProject(input), ownerId: user.id };
    this.catalog.projects.push(project); await this.save();
    return project;
  }
  async context(project) {
    if (this.contexts.has(project.id)) { return this.contexts.get(project.id); }
    if (this.pending.has(project.id)) { return this.pending.get(project.id); }
    const operation = this.loadContext(project);
    this.pending.set(project.id, operation);
    try { return await operation; } finally { this.pending.delete(project.id); }
  }
  async loadContext(project) {
    const directory = project.storage === 'legacy' ? this.directory : join(this.directory, 'projects', project.id);
    const store = await new Store(directory).open();
    const settings = store.state.settings;
    Object.assign(settings, { projectId: project.id, projectName: project.name, projectPath: project.projectPath, connector: project.connector,
      repository: project.repository || '', azureOrganization: project.azureOrganization || '', azureProject: project.azureProject || '', azureWorkItemType: project.azureWorkItemType || 'Task',
      memoryNamespace: project.memoryNamespace || `project-${project.id}` });
    store.state.connection ||= project.connector === 'github' ? { ...store.state.github, provider: 'github' } : { connected: false, provider: 'azure-devops', message: 'Conecte a conta Azure DevOps para sincronizar.' };
    for (const task of store.state.tasks) { task.projectId = project.id; }
    const memory = new MemoryService(store, this.root);
    await memory.inspect();
    if (settings.memoryEnabled) { try { await memory.ensure(); } catch (error) { memory.info.message = error.message; } }
    const context = { project, store, memory, runner: new AgentRunner(store, memory), syncing: false };
    context.runner.onComplete = run => this.onRunComplete?.(context, run);
    this.contexts.set(project.id, context); await store.save(); await this.onContextReady?.(context);
    return context;
  }
  hasActiveRun() { return [...this.contexts.values()].some(context => context.runner.active || context.coordinationBusy || context.integrationBusy); }
  async close() {
    for (const context of this.contexts.values()) {
      if (context.runner.active?.child) { await context.runner.stop('Aplicação encerrada.'); }
      await context.memory.close(); await context.store.save();
    }
  }
}
