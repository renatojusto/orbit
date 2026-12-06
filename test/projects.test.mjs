import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectManager, validateProject } from '../lib/projects.mjs';
import { createTask, Store } from '../lib/store.mjs';

test('projetos isolam backlog, dono, conector e namespace da memória', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-projects-'));
  const root = join(directory, 'application');
  const manager = await new ProjectManager(directory, root).open();
  try {
    const owner = { id: 'alice' }; const other = { id: 'bruno' };
    await manager.claimInitial(owner);
    assert.equal(manager.visible(owner).length, 0);
    const projectA = await manager.create({ name: 'Projeto A', projectPath: directory, connector: 'github', repository: 'example/project-a' }, owner);
    const projectB = await manager.create({ name: 'Projeto B', projectPath: directory, connector: 'azure-devops', azureOrganization: 'example', azureProject: 'ProjectB' }, owner);
    assert.equal(manager.visible(owner).length, 2);
    assert.equal(manager.visible(other).length, 0);
    assert.throws(() => manager.project(projectA.id, other));
    const jextor = await manager.context(manager.project(projectA.id, owner));
    const genesis = await manager.context(manager.project(projectB.id, owner));
    createTask(jextor.store.state, { title: 'Só Jextor' }).issue = { number: 1 };
    createTask(genesis.store.state, { title: 'Só Genesis' }).issue = { number: 1 };
    assert.equal(jextor.store.state.tasks.length, 1);
    assert.equal(genesis.store.state.tasks[0].title, 'Só Genesis');
    assert.equal(genesis.store.state.settings.azureOrganization, 'example');
    assert.notEqual(jextor.memory.namespace(), genesis.memory.namespace());
    const shared = await manager.create({ name: 'Compartilhado', projectPath: directory, connector: 'github', repository: 'teste/compartilhado', shared: true }, owner);
    assert.equal(manager.project(shared.id, other).id, shared.id);
    assert.equal(manager.visible(other).length, 1);
  } finally { await manager.close(); await rm(directory, { recursive: true, force: true }); }
});

test('migração de instalação anterior preserva backlog e namespace sem criar exemplos', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-legacy-'));
  let manager;
  try {
    const legacy = await new Store(directory).open();
    Object.assign(legacy.state.settings, { projectName: 'Existente', projectPath: directory, repository: 'example/existing', memoryNamespace: 'old-namespace' });
    createTask(legacy.state, { title: 'Preservada' }); await legacy.save();
    manager = await new ProjectManager(directory, join(directory, 'application')).open();
    const owner = { id: 'owner' }; await manager.claimInitial(owner);
    assert.equal(manager.visible(owner).length, 1);
    const context = await manager.context(manager.visible(owner)[0]);
    assert.equal(context.store.state.tasks[0].title, 'Preservada');
    assert.equal(context.store.state.settings.memoryNamespace, 'old-namespace');
  } finally { await manager?.close(); await rm(directory, { recursive: true, force: true }); }
});
test('criação de projeto exige configuração válida do conector', () => {
  assert.throws(() => validateProject({ name: 'Teste', projectPath: 'relativo', connector: 'github', repository: 'a/b' }));
  assert.throws(() => validateProject({ name: 'Teste', projectPath: process.cwd(), connector: 'azure-devops', azureOrganization: '../host', azureProject: 'P' }));
  assert.equal(validateProject({ name: 'Teste', projectPath: process.cwd(), connector: 'azure-devops', azureOrganization: 'empresa', azureProject: 'Produto' }).azureWorkItemType, 'Task');
});
