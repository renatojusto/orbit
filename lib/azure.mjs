import { execFile } from 'node:child_process';
import { event, now } from './store.mjs';
import { mergeIssues } from './github.mjs';
import { executeAzure } from './system-tools.mjs';

function run(file, args, input = '') {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' }
    }, (error, stdout) => error ? reject(new Error('Credencial não disponível.')) : resolve(stdout));
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}
export function azureBase(settings) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(settings.azureOrganization || '') || !String(settings.azureProject || '').trim()) { throw new Error('Configure organização e projeto Azure DevOps.'); }
  return `https://dev.azure.com/${encodeURIComponent(settings.azureOrganization)}/${encodeURIComponent(settings.azureProject)}`;
}
async function authorization(settings, { skipAzureCli = false } = {}) {
  if (process.env.AZURE_DEVOPS_EXT_PAT) { return { header: 'Basic ' + Buffer.from(':' + process.env.AZURE_DEVOPS_EXT_PAT).toString('base64'), source: 'environment-pat' }; }
  if (!skipAzureCli) {
    try {
      const output = await executeAzure(['account', 'get-access-token', '--resource', '499b84ac-1321-427f-aa17-267ca6975798', '--query', 'accessToken', '-o', 'tsv']);
      if (output.trim()) { return { header: 'Bearer ' + output.trim(), source: 'azure-cli' }; }
    } catch { /* Tentar a credencial Git já existente, sem abrir login interativo. */ }
  }
  try {
    const output = await run('git', ['-c', 'credential.interactive=never', 'credential', 'fill'], `protocol=https\nhost=dev.azure.com\npath=${settings.azureOrganization}\nusername=${settings.azureOrganization}\n\n`);
    const credentials = Object.fromEntries(output.trim().split(/\r?\n/).map(line => { const split = line.indexOf('='); return [line.slice(0, split), line.slice(split + 1)]; }));
    if (credentials.password) { return { header: gitCredentialHeader(credentials), source: 'git-credential-manager' }; }
  } catch { /* A interface deve explicar como conectar, sem pedir tokens no navegador. */ }
  throw new Error('Azure não autenticado. Use az login ou defina AZURE_DEVOPS_EXT_PAT no ambiente do servidor com acesso a Work Items.');
}
export function gitCredentialHeader(credentials) {
  const token = String(credentials.password || '');
  // O GCM pode fornecer PAT ou token OAuth. OAuth usa Bearer; PAT usa Basic.
  if (token.split('.').length === 3) { return 'Bearer ' + token; }
  return 'Basic ' + Buffer.from(`${credentials.username || ''}:${token}`).toString('base64');
}
export function plainDescription(html) {
  return String(html || '').replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, '').replace(/<br\s*\/?\s*>|<\/p>|<\/div>|<\/li>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
}
export function htmlDescription(text) { return '<div>' + String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]).replace(/\n/g, '<br>') + '</div>'; }
export class AzureConnector {
  constructor({ fetchImpl = fetch, authorize = authorization, fallbackAuthorize = authorize === authorization ? settings => authorization(settings, { skipAzureCli: true }) : null } = {}) {
    this.fetch = fetchImpl; this.authorize = authorize; this.fallbackAuthorize = fallbackAuthorize;
  }
  async perform(settings, url, options = {}) {
    let credential = await this.authorize(settings);
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await this.fetch(url, {
          ...options, headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...options.headers, Authorization: credential.header, 'X-TFS-FedAuthRedirect': 'Suppress' }, signal: AbortSignal.timeout(30000), redirect: 'manual'
        });
      } catch (cause) {
        const code = cause.cause?.code || cause.code || cause.name;
        const certificate = /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code || '');
        const error = new Error(certificate
          ? 'A conexão segura com Azure DevOps não pôde validar o certificado. Confira o certificado da rede/proxy e a configuração de certificados confiáveis do Node.js.'
          : 'Não foi possível alcançar o Azure DevOps. Confira rede, DNS, proxy e firewall; a sessão Microsoft não precisa ser refeita por este erro de transporte.');
        error.code = certificate ? 'AZURE_TLS_ERROR' : 'AZURE_NETWORK_ERROR'; throw error;
      }
      const authRedirect = response.status >= 300 && response.status < 400;
      if (!authRedirect && ![401, 403].includes(response.status)) { break; }
      // Um token Entra existente pode não ter acesso à organização. Só então
      // reutilizamos a credencial Git já salva, sem login interativo ou novo PAT.
      if (attempt === 0 && credential.source === 'azure-cli' && this.fallbackAuthorize) {
        try {
          const fallback = await this.fallbackAuthorize(settings);
          if (fallback && fallback.source !== credential.source) { credential = fallback; continue; }
        } catch { /* Preservar o erro de autorização original. */ }
      }
      const error = new Error(credential.source === 'azure-cli'
        ? 'O login Microsoft foi concluído, mas essa conta não foi autorizada no Azure DevOps. Confira a conta/tenant da organização e o acesso ao projeto e a Work Items.'
        : 'Azure DevOps não autorizou a leitura de Work Items. Confira a conta, a permissão do projeto e o escopo Work Items da credencial.');
      error.status = authRedirect ? 401 : response.status; error.authSource = credential.source;
      if (authRedirect) { error.code = 'AZURE_AUTH_REDIRECT'; }
      throw error;
    }
    if (response.status === 412) { throw new Error('O work item mudou no Azure DevOps. Sincronize antes de publicar novamente.'); }
    if (!response.ok) { throw new Error(`Azure DevOps retornou HTTP ${response.status}. Confira projeto, tipo de item e permissões.`); }
    const type = response.headers.get('content-type') || '';
    if (!type.includes('application/json')) {
      const error = new Error('Azure DevOps devolveu uma página de autenticação em vez da API. Confira a conta/tenant e as permissões de Work Items.');
      error.status = 401; error.authSource = credential.source; throw error;
    }
    this.lastAuthSource = credential.source;
    return response.json();
  }
  async request(settings, path, options = {}) {
    return this.perform(settings, azureBase(settings) + '/_apis/wit/' + path + (path.includes('?') ? '&' : '?') + 'api-version=7.1', options);
  }
  async connect(state) {
    try {
      const result = await this.request(state.settings, 'wiql?$top=1', { method: 'POST', body: JSON.stringify({ query: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.Id] ASC' }) });
      if (!Array.isArray(result?.workItems)) { throw new Error('Azure DevOps não confirmou a consulta de Work Items. A conexão com Boards continua pendente.'); }
      state.connection = { connected: true, organizationConnected: true, boardsConnected: true, authMethod: this.lastAuthSource || null, message: `Azure Boards conectado a ${state.settings.azureOrganization}/${state.settings.azureProject}. Leitura de demandas confirmada.`, provider: 'azure-devops' };
    } catch (error) {
      let organizationConnected = false;
      if ([401, 403].includes(error.status)) {
        try {
          const url = `https://dev.azure.com/${encodeURIComponent(state.settings.azureOrganization)}/_apis/projects/${encodeURIComponent(state.settings.azureProject)}?api-version=7.1`;
          await this.perform(state.settings, url); organizationConnected = true;
        } catch { /* Entrar na organização não implica acesso ao Boards. */ }
      }
      const message = organizationConnected
        ? error.authSource === 'environment-pat'
          ? `O PAT de AZURE_DEVOPS_EXT_PAT acessa ${state.settings.azureOrganization}/${state.settings.azureProject}, mas não permite ler Azure Boards. Atualize esse PAT com Work Items ou remova a variável do ambiente do servidor para usar a conta Azure conectada.`
          : error.authSource === 'git-credential-manager'
          ? `A credencial Git existente acessa ${state.settings.azureOrganization}/${state.settings.azureProject}, mas não permite ler Azure Boards. Revise a permissão de visualizar work items e o escopo Work Items do PAT (Read para consultar; Read & Write para publicar). Concluir o login Microsoft não libera essas permissões automaticamente.`
          : `A conta Microsoft está autenticada, mas não recebeu acesso ao Boards de ${state.settings.azureProject}. Confira a conta/tenant e a permissão para visualizar work items no projeto.`
        : error.message;
      state.connection = { connected: false, organizationConnected, boardsConnected: false, authMethod: error.authSource || null, message, provider: 'azure-devops' };
    }
    return state.connection;
  }
  async sync(state) {
    // Paginação por ID evita o limite de 20 mil resultados de uma única WIQL.
    const items = []; let lastId = 0;
    for (;;) {
      const query = await this.request(state.settings, 'wiql?$top=200', { method: 'POST', body: JSON.stringify({ query: `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] > ${lastId} ORDER BY [System.Id] ASC` }) });
      const ids = (query.workItems || []).map(item => item.id);
      if (!ids.length) { break; }
      const batch = await this.request(state.settings, 'workitemsbatch', { method: 'POST', body: JSON.stringify({ ids, fields: ['System.Title', 'System.Description', 'System.State', 'System.ChangedDate', 'System.WorkItemType', 'System.Tags'] }) });
      items.push(...batch.value); lastId = ids.at(-1);
      if (ids.length < 200) { break; }
    }
    const types = [...new Set(items.map(item => item.fields['System.WorkItemType']))];
    const closedStates = new Map();
    for (const type of types) {
      const states = await this.request(state.settings, `workitemtypes/${encodeURIComponent(type)}/states`);
      closedStates.set(type, new Set(states.value.filter(item => ['Completed', 'Removed'].includes(item.category)).map(item => item.name)));
    }
    const normalized = items.map(item => ({ number: item.id, title: item.fields['System.Title'], body: plainDescription(item.fields['System.Description']), state: closedStates.get(item.fields['System.WorkItemType']).has(item.fields['System.State']) ? 'closed' : 'open',
      html_url: `${azureBase(state.settings)}/_workitems/edit/${item.id}`, updated_at: item.fields['System.ChangedDate'], labels: (item.fields['System.Tags'] || '').split(';').filter(Boolean).map(name => ({ name: name.trim() })) }));
    const imported = mergeIssues(state, normalized);
    for (const item of items) { const task = state.tasks.find(task => task.issue?.number === item.id); task.issue.provider = 'azure-devops'; task.issue.rev = item.rev; task.issue.remoteState = item.fields['System.State']; }
    state.lastSync = now(); state.connection.connected = true;
    event(state, `Azure DevOps sincronizado. ${imported} nova(s) demanda(s).`);
    return imported;
  }
  async publish(state, task) {
    if (task.syncConflict || task.status === 'running') { throw new Error('Resolva conflitos e aguarde a execução antes de publicar.'); }
    const patch = [];
    if (task.issue) {
      if (!task.issue.rev) { throw new Error('Sincronize o work item antes de publicar.'); }
      patch.push({ op: 'test', path: '/rev', value: task.issue.rev });
    }
    patch.push({ op: 'add', path: '/fields/System.Title', value: task.title }, { op: 'add', path: '/fields/System.Description', value: htmlDescription(task.body) });
    const item = await this.request(state.settings, task.issue ? `workitems/${task.issue.number}` : `workitems/$${encodeURIComponent(state.settings.azureWorkItemType || 'Task')}`, { method: task.issue ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json-patch+json' }, body: JSON.stringify(patch) });
    task.issue = { number: item.id, provider: 'azure-devops', rev: item.rev, state: task.issue?.state || 'open', remoteState: item.fields['System.State'], updatedAt: item.fields['System.ChangedDate'], url: `${azureBase(state.settings)}/_workitems/edit/${item.id}`, labels: [] };
    task.dirty = false;
    event(state, `Demanda publicada no work item #${item.id}.`, task.id, 'success');
    return task;
  }
}
