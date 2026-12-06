import test from 'node:test';
import assert from 'node:assert/strict';
import { AzureConnector, azureBase, plainDescription, htmlDescription, gitCredentialHeader } from '../lib/azure.mjs';
import { windowsAzureCommand, azureDeviceLoginArguments, verifyAzureLogin, AZURE_DEVOPS_RESOURCE } from '../lib/system-tools.mjs';
import { initialState, createTask } from '../lib/store.mjs';

test('Azure usa organização/projeto explícitos e não renderiza HTML remoto', () => {
  assert.equal(azureBase({ azureOrganization: 'empresa', azureProject: 'Meu Projeto' }), 'https://dev.azure.com/empresa/Meu%20Projeto');
  assert.throws(() => azureBase({ azureOrganization: 'evil.example/path', azureProject: 'P' }));
  assert.equal(plainDescription('<script>evil()</script><p>Olá &amp; mundo</p>'), 'Olá & mundo');
  assert.ok(htmlDescription('<script>x</script>').includes('&lt;script&gt;'));
});
test('sync Azure separa estado remoto de etapas e respeita categorias do processo', async () => {
  const connector = new AzureConnector();
  const state = initialState(); state.settings = { azureOrganization: 'empresa', azureProject: 'P' }; state.connection = {};
  connector.request = async (settings, path) => {
    if (path.startsWith('wiql')) { return { workItems: [{ id: 10 }] }; }
    if (path === 'workitemsbatch') { return { value: [{ id: 10, rev: 3, fields: { 'System.Title': 'Demanda Azure', 'System.Description': '<p>Descrição</p>', 'System.State': 'Finalizado', 'System.WorkItemType': 'Task', 'System.ChangedDate': '2026-12-06T15:00:00Z' } }] }; }
    return { value: [{ name: 'Finalizado', category: 'Completed' }] };
  };
  await connector.sync(state);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].status, 'done');
  assert.equal(state.tasks[0].issue.provider, 'azure-devops');
  assert.equal(state.tasks[0].issue.rev, 3);
});
test('publicação Azure verifica revisão com JSON Patch e preserva autorização do servidor', async () => {
  const connector = new AzureConnector(); const state = initialState();
  state.settings = { azureOrganization: 'empresa', azureProject: 'P' };
  const task = createTask(state, { title: 'Alteração', body: 'Texto' }); task.issue = { number: 10, rev: 7 };
  let patch;
  connector.request = async (settings, path, options) => { patch = JSON.parse(options.body); return { id: 10, rev: 8, fields: { 'System.State': 'Ativo', 'System.ChangedDate': 'agora' } }; };
  await connector.publish(state, task);
  assert.deepEqual(patch[0], { op: 'test', path: '/rev', value: 7 });
  assert.equal(task.issue.rev, 8);
  assert.equal(task.dirty, false);
});
test('Azure CLI Windows preserva aspas de caminhos com espaços sem executar shell injetado', () => {
  const command = windowsAzureCommand('C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd', ['version', '--output', 'json']);
  assert.equal(command.windowsVerbatimArguments, true);
  assert.equal(command.file, 'cmd.exe');
  assert.equal(command.args.at(-1), '""C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd" version --output json"');
  assert.throws(() => windowsAzureCommand('C:\\az.cmd', ['version', '&whoami']));
  assert.throws(() => windowsAzureCommand('C:\\bad"name.cmd', ['version']));
});
test('GCM distingue PAT de OAuth sem converter OAuth em Basic', () => {
  assert.equal(gitCredentialHeader({ username: 'org', password: 'test-pat' }), 'Basic ' + Buffer.from('org:test-pat').toString('base64'));
  assert.equal(gitCredentialHeader({ username: 'org', password: 'header.payload.signature' }), 'Bearer header.payload.signature');
});
test('login Git válido não aparece como Boards conectado quando falta acesso a Work Items', async () => {
  const state = { settings: { azureOrganization: 'empresa', azureProject: 'Produto' } };
  const connector = new AzureConnector({
    authorize: async () => ({ header: 'Basic teste', source: 'git-credential-manager' }),
    fetchImpl: async url => url.includes('/wit/') ? new Response('', { status: 401 }) : new Response(JSON.stringify({ name: 'Produto' }), { headers: { 'Content-Type': 'application/json' } })
  });
  await connector.connect(state);
  assert.equal(state.connection.connected, false);
  assert.equal(state.connection.organizationConnected, true);
  assert.equal(state.connection.boardsConnected, false);
  assert.match(state.connection.message, /não permite ler Azure Boards/);
  assert.match(state.connection.message, /escopo Work Items/);
  assert.match(state.connection.message, /login Microsoft não libera/);
});
test('conexão só é aprovada após leitura real do Boards', async () => {
  const state = { settings: { azureOrganization: 'empresa', azureProject: 'Produto' } };
  const connector = new AzureConnector({ authorize: async () => ({ header: 'Bearer teste', source: 'azure-cli' }),
    fetchImpl: async () => new Response(JSON.stringify({ workItems: [] }), { headers: { 'Content-Type': 'application/json' } }) });
  await connector.connect(state);
  assert.equal(state.connection.connected, true);
  assert.equal(state.connection.boardsConnected, true);
});

test('JSON HTTP200 de outro serviço não comprova acesso ao Boards', async () => {
  const connector = new AzureConnector({ authorize: async () => ({ header: 'Bearer teste', source: 'azure-cli' }), fetchImpl: async () => Response.json({ name: 'Produto' }) });
  const state = { settings: { azureOrganization: 'empresa', azureProject: 'Produto' } };
  await connector.connect(state);
  assert.equal(state.connection.connected, false);
  assert.match(state.connection.message, /não confirmou a consulta/);
});
test('login solicita Azure DevOps e não fixa tenant de outra organização', () => {
  const args = azureDeviceLoginArguments();
  assert.ok(args.includes('--use-device-code'));
  assert.ok(args.includes(`${AZURE_DEVOPS_RESOURCE}/.default`));
  assert.ok(args.includes('--allow-no-subscriptions'));
  assert.ok(!args.includes('--tenant'));
  assert.equal(args.at(-1), 'none');
});
test('exit zero com MFA pendente não é login concluído', async () => {
  const result = await verifyAzureLogin('WARNING: AADSTS50076', async () => { throw new Error('Sem token.'); });
  assert.equal(result.status, 'failed');
  assert.equal(result.code, 'MFA_REQUIRED');
  assert.match(result.message, /multifator/);
});
test('sem token Entra não há confirmação falsa e token válido nunca é devolvido ao frontend', async () => {
  assert.equal((await verifyAzureLogin('', async () => '')).status, 'failed');
  const result = await verifyAzureLogin('', async () => 'token-sintetico-de-teste');
  assert.equal(result.status, 'completed');
  assert.ok(!JSON.stringify(result).includes('token-sintetico-de-teste'));
});

test('redirecionamento federado é erro de autorização claro, sem seguir host ou vazar token', async () => {
  let request;
  const connector = new AzureConnector({ authorize: async () => ({ header: 'Bearer segredo-fixture', source: 'azure-cli' }),
    fetchImpl: async (url, options) => { request = options; return new Response('', { status: 302, headers: { Location: 'https://signin.example.test/?secret=fixture' } }); } });
  await assert.rejects(connector.request({ azureOrganization: 'empresa', azureProject: 'P' }, 'workitemtypes'), error => {
    assert.equal(error.status, 401); assert.equal(error.code, 'AZURE_AUTH_REDIRECT');
    assert.match(error.message, /conta\/tenant/); assert.doesNotMatch(error.message, /fetch failed|segredo-fixture|signin\.example/); return true;
  });
  assert.equal(request.redirect, 'manual');
  assert.equal(request.headers['X-TFS-FedAuthRedirect'], 'Suppress');
});

test('token CLI recusado reutiliza GCM existente e só confirma após WIQL real', async () => {
  const attempts = [];
  const connector = new AzureConnector({
    authorize: async () => ({ header: 'Bearer cli-fixture', source: 'azure-cli' }),
    fallbackAuthorize: async () => ({ header: 'Basic git-fixture', source: 'git-credential-manager' }),
    fetchImpl: async (url, options) => {
      attempts.push(options.headers.Authorization);
      return options.headers.Authorization.startsWith('Bearer') ? new Response('', { status: 401 }) : Response.json({ workItems: [] });
    }
  });
  const state = { settings: { azureOrganization: 'empresa', azureProject: 'P' } };
  await connector.connect(state);
  assert.deepEqual(attempts, ['Bearer cli-fixture', 'Basic git-fixture']);
  assert.equal(state.connection.connected, true);
  assert.equal(state.connection.authMethod, 'git-credential-manager');
});

test('sem permissão Work Items, fallback não transforma acesso ao projeto em Boards conectado', async () => {
  const connector = new AzureConnector({
    authorize: async () => ({ header: 'Bearer cli-fixture', source: 'azure-cli' }),
    fallbackAuthorize: async () => ({ header: 'Basic git-fixture', source: 'git-credential-manager' }),
    fetchImpl: async (url, options) => options.headers.Authorization.startsWith('Basic') && !url.includes('/wit/')
      ? Response.json({ name: 'P' }) : new Response('', { status: 401 })
  });
  const state = { settings: { azureOrganization: 'empresa', azureProject: 'P' } };
  await connector.connect(state);
  assert.equal(state.connection.connected, false);
  assert.equal(state.connection.organizationConnected, true);
  assert.equal(state.connection.boardsConnected, false);
  assert.match(state.connection.message, /escopo Work Items/);
});

test('PAT explícito não é trocado silenciosamente por outra conta', async () => {
  let fallback = false;
  const connector = new AzureConnector({
    authorize: async () => ({ header: 'Basic pat-fixture', source: 'environment-pat' }),
    fallbackAuthorize: async () => { fallback = true; return { header: 'Basic git-fixture', source: 'git-credential-manager' }; },
    fetchImpl: async () => new Response('', { status: 401 })
  });
  await assert.rejects(connector.request({ azureOrganization: 'empresa', azureProject: 'P' }, 'workitemtypes'));
  assert.equal(fallback, false);
});

test('falhas de certificado e rede têm diagnóstico seguro sem sugerir novo login ou desativar TLS', async () => {
  for (const [code, expected] of [['SELF_SIGNED_CERT_IN_CHAIN', 'AZURE_TLS_ERROR'], ['ENOTFOUND', 'AZURE_NETWORK_ERROR']]) {
    const connector = new AzureConnector({ authorize: async () => ({ header: 'Bearer segredo-fixture', source: 'azure-cli' }),
      fetchImpl: async () => { throw new TypeError('fetch failed senha-fixture', { cause: { code } }); } });
    await assert.rejects(connector.request({ azureOrganization: 'empresa', azureProject: 'P' }, 'workitemtypes'), error => {
      assert.equal(error.code, expected); assert.doesNotMatch(error.message, /senha-fixture|segredo-fixture|fetch failed|NODE_TLS_REJECT_UNAUTHORIZED/); return true;
    });
  }
});
