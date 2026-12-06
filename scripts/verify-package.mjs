import { readFile, readdir, mkdtemp, rm, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const archive = resolve(process.argv[2] || join(root, 'output', 'packages', `orbit-${pkg.version}.zip`));
const temporary = await mkdtemp(join(tmpdir(), 'orbit-package-verify-'));
const quote = value => "'" + value.replaceAll("'", "''") + "'";
try {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory(${quote(archive)}, ${quote(temporary)})`], { windowsHide: true, encoding: 'utf8' });
  if (result.status !== 0) { throw new Error('Não foi possível extrair o pacote.'); }
  const extracted = join(temporary, `orbit-${pkg.version}`);
  const expected = [...new Set(['package.json', ...pkg.files, 'MANIFEST.sha256'])].sort();
  async function walk(directory) {
    const items = [];
    for (const name of await readdir(directory)) {
      const path = join(directory, name); const stat = await lstat(path);
      if (stat.isSymbolicLink()) { throw new Error('Link inesperado no pacote.'); }
      if (stat.isDirectory()) { items.push(...await walk(path)); } else { items.push(relative(extracted, path).replaceAll('\\', '/')); }
    }
    return items;
  }
  const actual = (await walk(extracted)).sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual)) { throw new Error('Conteúdo extraído diverge da whitelist.'); }
  for (const line of (await readFile(join(extracted, 'MANIFEST.sha256'), 'utf8')).trim().split('\n')) {
    const [hash, file] = line.split('  ');
    if (!expected.includes(file) || createHash('sha256').update(await readFile(join(extracted, file))).digest('hex') !== hash) { throw new Error('Checksum do arquivo não confere.'); }
  }
  const env = { ...process.env };
  for (const key of Object.keys(env)) { if (/^(?:GESTOR_|ORBIT_|AZURE_DEVOPS_EXT_PAT$)/.test(key)) { delete env[key]; } }
  for (const args of [['scripts/check.mjs'], ['--test', 'test/*.test.mjs']]) {
    const check = spawnSync(process.execPath, args, { cwd: extracted, env, stdio: 'inherit', windowsHide: true });
    if (check.status !== 0) { throw new Error('Verificação do pacote extraído falhou.'); }
  }
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  const server = spawn(process.execPath, ['scripts/start.mjs'], { cwd: extracted, env: { ...env, PORT: String(port), GESTOR_DATA_DIR: join(temporary, 'first-use-data') }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = new Promise(resolve => server.once('close', resolve));
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Launcher não iniciou dentro do prazo.')), 10000);
      server.stdout.once('data', () => { clearTimeout(timer); resolve(); });
      server.once('error', error => { clearTimeout(timer); reject(error); });
      server.once('exit', () => { clearTimeout(timer); reject(new Error('Launcher encerrou antes de iniciar.')); });
    });
    const url = `http://127.0.0.1:${port}`;
    const initial = await (await fetch(url + '/api/auth/status')).json();
    if (!initial.setupRequired || initial.user) { throw new Error('Pacote não iniciou com dados vazios.'); }
    const setup = await fetch(url + '/api/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gestor-Request': '1' }, body: JSON.stringify({ username: 'package-test', displayName: 'Teste de pacote', password: 'temporario-teste-123' }) });
    if (setup.status !== 200) { throw new Error('Primeiro acesso do launcher falhou.'); }
    const cookie = setup.headers.get('set-cookie').split(';')[0];
    const state = await (await fetch(url + '/api/state', { headers: { Cookie: cookie } })).json();
    if (state.projects?.length !== 0 || state.tasks?.length !== 0) { throw new Error('Instalação nova contém projetos ou demandas inesperados.'); }
  } finally { server.kill(); await closed; }
  console.log(`ZIP extraído validado: ${actual.length} arquivos; hashes, sintaxe, suíte e setup/API isolados aprovados. Nenhum dado de produção foi incluído.`);
} finally {
  if (!resolve(temporary).startsWith(resolve(tmpdir()) + sep)) { throw new Error('Diretório temporário fora do destino permitido.'); }
  await rm(temporary, { recursive: true, force: true });
}
