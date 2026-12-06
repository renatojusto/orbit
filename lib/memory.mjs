import { execFile, spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export function memoryScope(repository) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || repository.split('/').some(part => part === '.' || part === '..')) { throw new Error('Repositório inválido para memória.'); }
  return repository.toLowerCase().replace('/', '--');
}

export function sanitizeMemory(text) {
  return String(text)
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|sk-[A-Za-z0-9_-]{12,})\b/g, '[SEGREDO REMOVIDO]')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[CHAVE PRIVADA REMOVIDA]')
    .replace(/((?:password|senha|api[_-]?key|auth[_-]?token|bearer[_-]?token)\s*[:=]\s*)[^\s,;]+/gi, '$1[SEGREDO REMOVIDO]');
}

export class MemoryService {
  constructor(store, projectRoot) {
    this.store = store;
    this.binary = join(projectRoot, '.local', 'tools', 'ai-memory', process.platform === 'win32' ? 'ai-memory.exe' : 'ai-memory');
    this.directory = resolve(process.env.GESTOR_MEMORY_DATA_DIR || join(projectRoot, '.local', 'memory'));
    this.url = 'http://127.0.0.1:49375';
    this.child = null; this.starting = null;
    this.info = { installed: false, enabled: Boolean(store.state.settings.memoryEnabled), connected: false, directory: this.directory, pages: 0, message: 'Memória ainda não ativada.' };
  }
  async inspect() {
    try { await access(this.binary); this.info.installed = true; }
    catch { this.info.installed = false; this.info.message = 'Execute scripts/install-memory.ps1 para instalar neste projeto.'; }
    return this.info;
  }
  command(args, input) {
    return new Promise((resolveResult, reject) => {
      const child = execFile(this.binary, ['--data-dir', this.directory, ...args], {
        cwd: this.store.directory, windowsHide: true, timeout: 25000, maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, AI_MEMORY_SERVER_URL: this.url }
      }, (error, stdout, stderr) => {
        if (error) { reject(new Error(sanitizeMemory(stderr || error.message).slice(0, 700))); }
        else { resolveResult(stdout); }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(input || '');
    });
  }
  async ensure() {
    if (this.starting) { return this.starting; }
    this.starting = this.start();
    try { return await this.starting; } finally { this.starting = null; }
  }
  async start() {
    await this.inspect();
    if (!this.info.installed) { throw new Error(this.info.message); }
    try { await access(join(this.directory, 'config.toml')); }
    catch { await this.command(['init']); }
    let healthy = false;
    try { healthy = (await fetch(this.url + '/healthz', { signal: AbortSignal.timeout(1000) })).ok; } catch { /* Iniciar somente quando não houver serviço disponível. */ }
    if (!healthy) {
      const child = spawn(this.binary, ['--data-dir', this.directory, 'serve', '--transport', 'http', '--bind', '127.0.0.1:49375', '--workspace', 'orbit', '--project', this.namespace()], {
        windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, AI_MEMORY_SERVER_URL: this.url }
      });
      this.child = child;
      let startupError = '';
      child.stderr.on('data', data => { startupError = (startupError + data.toString()).slice(-1000); });
      child.on('error', error => { startupError = error.message; });
      child.on('exit', () => { if (this.child === child) { this.child = null; this.info.connected = false; } });
      for (let attempt = 0; attempt < 30; attempt++) {
        try { healthy = (await fetch(this.url + '/healthz', { signal: AbortSignal.timeout(500) })).ok; } catch { healthy = false; }
        if (healthy) { break; }
        if (child.exitCode !== null) { throw new Error('O serviço de memória não iniciou: ' + sanitizeMemory(startupError)); }
        await new Promise(resolveDelay => setTimeout(resolveDelay, 200));
      }
      if (!healthy) { throw new Error('O serviço de memória não respondeu. Confira a porta 49375 e a pasta sincronizada.'); }
    }
    // Uma operação autenticada confirma a conexão com o armazenamento correto.
    await this.command(['status', '--json']);
    this.info.connected = true;
    this.info.message = 'Memória persistente conectada. Sem provedor LLM adicional.';
    return this.info;
  }
  namespace() { return this.store.state.settings.memoryNamespace || memoryScope(this.store.state.settings.repository); }
  scopeArgs() { return ['--workspace', 'orbit', '--project', this.namespace()]; }
  async recentRaw(limit = 30) {
    return JSON.parse(await this.command(['recent', ...this.scopeArgs(), '--limit', String(limit), '--json']));
  }
  async pages(query = '') {
    await this.ensure();
    const result = query.trim() ? JSON.parse(await this.command(['search', query.slice(0, 300), ...this.scopeArgs(), '--limit', '30', '--json'])) : await this.recentRaw();
    const pages = Array.isArray(result) ? result : result.results || result.pages || result.hits || [];
    if (!query) { this.info.pages = pages.length; }
    return pages;
  }
  async read(path) {
    if (typeof path !== 'string' || path.includes('..') || !/^[\w/.-]+\.md$/.test(path)) { throw new Error('Caminho de memória inválido.'); }
    await this.ensure();
    return JSON.parse(await this.command(['read-page', '--path', path, ...this.scopeArgs(), '--json']));
  }
  async remember({ path, title, content, kind = 'decision', tier = 'semantic', pinned = false }) {
    await this.ensure();
    const args = ['write-page', '--path', path, '--body', '-', '--title', String(title).slice(0, 200), '--kind', kind, '--tier', tier, ...this.scopeArgs()];
    if (pinned) { args.push('--pinned'); }
    await this.command(args, sanitizeMemory(content).slice(0, 60000));
    // O ai-memory mantém o Git da wiki, independente dos dois repositórios de código.
    await this.command(['commit', '-m', 'Memória do time: ' + String(title).slice(0, 100)]);
    this.info.lastSavedAt = new Date().toISOString();
    return { saved: true, path };
  }
  async context(task) {
    if (!this.store.state.settings.memoryEnabled) { return ''; }
    await this.ensure();
    const words = task.title.match(/[\p{L}\p{N}_]{3,}/gu)?.slice(0, 8) || [];
    const query = words.map(word => `"${word}"`).join(' OR ');
    const recent = await this.pages();
    const matching = query ? await this.pages(query) : [];
    const unique = [...new Map([...matching, ...recent].map(page => [page.path, page])).values()].slice(0, 6);
    const notes = [];
    for (const page of unique) {
      if (!page.path) { continue; }
      const data = await this.read(page.path);
      notes.push(sanitizeMemory(JSON.stringify(data)).slice(0, 6000));
    }
    return notes.join('\n\n').slice(0, 18000);
  }
  async rememberApproval(task, run) {
    if (!this.store.state.settings.memoryEnabled) { return; }
    await this.remember({
      path: `deliveries/${task.id}/${run.role}-${run.id}.md`, title: `${run.role}: ${task.title}`, kind: 'decision', tier: 'episodic',
      content: `# ${task.title}\n\nEtapa: ${run.role}\nIssue: ${task.issue ? '#' + task.issue.number : 'Rascunho local'}\nCommit: ${run.headSha || task.baseSha || 'Sem alteração'}\nAprovado pelo responsável em ${new Date().toISOString()}\n\n## Resultado\n${run.result.summary}\n\n${run.result.details}\n\n## Próximos passos\n${run.result.nextSteps.join('\n')}`
    });
    run.memorySaved = true;
  }
  async close() {
    if (this.child) {
      const child = this.child;
      const closed = new Promise(resolveClosed => child.once('exit', resolveClosed));
      child.kill(); await closed;
    }
    this.info.connected = false;
  }
}
