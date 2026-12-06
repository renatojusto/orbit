import { execFile, spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';

function execute(file, args, timeout = 15000, windowsVerbatimArguments = false) {
  return new Promise((resolve, reject) => execFile(file, args, { windowsHide: true, windowsVerbatimArguments, timeout, maxBuffer: 1024 * 1024 }, (error, stdout) => error ? reject(new Error('Ferramenta indisponível.')) : resolve(stdout.trim())));
}
export async function azureCommand(args) {
  if (process.platform !== 'win32') { return { file: 'az', args }; }
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
  const candidates = roots.map(root => join(root, 'Microsoft SDKs', 'Azure', 'CLI2', 'wbin', 'az.cmd'));
  try { candidates.unshift(...(await execute('where.exe', ['az'])).split(/\r?\n/)); } catch { /* O PATH do processo pode anteceder a instalação. */ }
  for (const candidate of candidates) {
    try {
      await access(candidate);
      if (/\.cmd$/i.test(candidate)) {
        return windowsAzureCommand(candidate, args);
      }
      return { file: candidate, args };
    } catch (error) { if (error.message === 'Argumento Azure CLI inválido.') { throw error; } }
  }
  throw new Error('Azure CLI não instalado. Use Instalar Azure CLI na configuração do projeto.');
}
export function windowsAzureCommand(path, args) {
  // A linha para cmd já é escapada aqui; o Node não deve escapá-la novamente.
  if (/["\r\n]/.test(path) || args.some(argument => !/^[\w.{}@:/=-]+$/.test(argument))) { throw new Error('Argumento Azure CLI inválido.'); }
  return { file: 'cmd.exe', args: ['/d', '/s', '/c', `""${path}" ${args.join(' ')}"`], windowsVerbatimArguments: true };
}
export async function executeAzure(args) { const command = await azureCommand(args); return execute(command.file, command.args, 20000, command.windowsVerbatimArguments); }
export const AZURE_DEVOPS_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';
export function azureDeviceLoginArguments() {
  return ['login', '--use-device-code', '--allow-no-subscriptions', '--scope', `${AZURE_DEVOPS_RESOURCE}/.default`, '--output', 'none'];
}
export async function verifyAzureLogin(log, getToken = () => executeAzure(['account', 'get-access-token', '--resource', AZURE_DEVOPS_RESOURCE, '--query', 'accessToken', '-o', 'tsv'])) {
  try {
    const token = await getToken();
    if (!String(token || '').trim()) { throw new Error('Token ausente.'); }
    return { status: 'completed', code: null, message: null };
  } catch {
    const mfa = log.includes('AADSTS50076') || log.includes('AADSTS50079');
    return {
      status: 'failed', code: mfa ? 'MFA_REQUIRED' : 'AUTHENTICATION_INCOMPLETE',
      message: mfa
        ? 'O login não forneceu acesso ao Azure DevOps: a conta exige concluir a autenticação multifator (MFA). Inicie uma nova conexão e conclua todas as etapas no navegador.'
        : 'O processo terminou sem uma sessão válida para Azure DevOps. Conecte novamente e conclua as etapas no navegador; depois verifique o acesso ao Boards.'
    };
  }
}

export class SystemTools {
  constructor() { this.status = { azureInstalled: false, wingetAvailable: false, job: null }; this.checkedAt = 0; this.child = null; }
  async inspect(force = false) {
    if (!force && Date.now() - this.checkedAt < 30000) { return this.status; }
    try { await executeAzure(['version', '--output', 'json']); this.status.azureInstalled = true; } catch { this.status.azureInstalled = false; }
    try { await execute('winget.exe', ['--version']); this.status.wingetAvailable = true; } catch { this.status.wingetAvailable = false; }
    this.checkedAt = Date.now(); return this.status;
  }
  async start(kind) {
    if (this.child) { throw new Error('Já existe uma instalação ou login em andamento.'); }
    const info = await this.inspect(true);
    let command;
    if (kind === 'install') {
      if (info.azureInstalled) { return info; }
      if (process.platform !== 'win32' || !info.wingetAvailable) { throw new Error('Winget não está disponível. Instale o Azure CLI pelo instalador oficial indicado na tela.'); }
      command = { file: 'winget.exe', args: ['install', '--exact', '--id', 'Microsoft.AzureCLI', '--source', 'winget', '--accept-package-agreements', '--accept-source-agreements'] };
    } else if (kind === 'login') {
      command = await azureCommand(azureDeviceLoginArguments());
    } else { throw new Error('Operação desconhecida.'); }
    const job = { kind, status: 'running', log: '', startedAt: new Date().toISOString() };
    this.status.job = job;
    const child = spawn(command.file, command.args, { windowsHide: true, windowsVerbatimArguments: Boolean(command.windowsVerbatimArguments), shell: false, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...(kind === 'login' ? { AZURE_CORE_LOGIN_EXPERIENCE_V2: 'off' } : {}) }
    });
    this.child = child;
    const capture = data => { job.log = (job.log + data.toString()).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').slice(-12000); };
    child.stdout.on('data', capture); child.stderr.on('data', capture);
    let finished = false;
    const timer = setTimeout(() => { child.kill(); job.log += '\nLimite de 15 minutos atingido. Confira o instalador/login antes de tentar novamente.'; }, 15 * 60000);
    const finish = async (code, error) => {
      if (finished) { return; } finished = true; clearTimeout(timer);
      const exitedSuccessfully = !error && code === 0;
      job.status = exitedSuccessfully && kind === 'login' ? 'running' : exitedSuccessfully ? 'completed' : 'failed';
      if (error) { job.log += '\nNão foi possível iniciar a ferramenta.'; }
      if (kind === 'login' && exitedSuccessfully) {
        const result = await verifyAzureLogin(job.log);
        job.status = result.status; job.errorCode = result.code;
        if (result.message) { job.log += '\n' + result.message; }
      }
      job.endedAt = new Date().toISOString();
      this.child = null; this.checkedAt = 0; await this.inspect(true);
    };
    child.on('error', error => { void finish(null, error); }); child.on('close', code => { void finish(code); });
    return this.status;
  }
}
