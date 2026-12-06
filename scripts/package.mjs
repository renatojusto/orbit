import { readFile, writeFile, mkdir, mkdtemp, lstat, cp, rm } from 'node:fs/promises';
import { join, resolve, dirname, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(pkg.version)) { throw new Error('Versão inválida.'); }
const files = [...new Set(['package.json', ...pkg.files])].sort();
const forbidden = /(^|\/)(?:\.local|\.git|node_modules|output|dist|\.env[^/]*|telegram-bot\.json(?:\.tmp)?)(\/|$)|\.(?:sqlite|db|log|pem|pfx|key)$/i;
for (const file of files) {
  if (typeof file !== 'string' || isAbsolute(file) || file.includes('\\') || file.split('/').some(part => !part || part === '.' || part === '..') || /[*?\[\]{}]/.test(file) || forbidden.test(file)) { throw new Error('A whitelist deve conter somente arquivos explícitos de código/documentação.'); }
  const stat = await lstat(join(root, file));
  if (!stat.isFile() || stat.isSymbolicLink()) { throw new Error(`Arquivo da whitelist ausente ou inseguro: ${file}`); }
  let parent = dirname(file);
  while (parent !== '.') {
    if ((await lstat(join(root, parent))).isSymbolicLink()) { throw new Error('Diretório simbólico não permitido no pacote.'); }
    parent = dirname(parent);
  }
}
const output = join(root, 'output', 'packages'); await mkdir(output, { recursive: true });
const name = `orbit-${pkg.version}`;
const staging = await mkdtemp(join(tmpdir(), 'orbit-package-'));
const stagedRoot = join(staging, name); await mkdir(stagedRoot);
const checksum = data => createHash('sha256').update(data).digest('hex');
try {
  const manifest = [];
  for (const file of files) {
    const target = join(stagedRoot, file); await mkdir(dirname(target), { recursive: true });
    await cp(join(root, file), target);
    manifest.push(`${checksum(await readFile(target))}  ${file}`);
  }
  await writeFile(join(stagedRoot, 'MANIFEST.sha256'), manifest.join('\n') + '\n');
  const archive = join(output, `${name}.zip`);
  const temporary = join(staging, `${name}.zip`);
  if (process.platform !== 'win32') { throw new Error('O empacotador ZIP atual requer PowerShell no Windows.'); }
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const compression = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory(${quote(stagedRoot)}, ${quote(temporary)}, [IO.Compression.CompressionLevel]::Optimal, $true)`], { windowsHide: true, encoding: 'utf8' });
  if (compression.status !== 0) { throw new Error('Falha ao criar ZIP: ' + compression.stderr); }
  await cp(temporary, archive, { force: true });
  const artifacts = [`${checksum(await readFile(archive))}  ${name}.zip`];
  if (process.argv.includes('--tgz')) {
    const cli = process.env.npm_execpath;
    if (!cli) { throw new Error('Use npm run package:tgz para localizar o npm CLI.'); }
    const packed = spawnSync(process.execPath, [cli, 'pack', '--ignore-scripts', '--json', '--pack-destination', output], { cwd: root, windowsHide: true, encoding: 'utf8' });
    if (packed.status !== 0) { throw new Error('npm pack falhou: ' + packed.stderr); }
    const details = JSON.parse(packed.stdout)[0];
    if (details.files.some(item => !files.includes(item.path))) { throw new Error('npm pack incluiu arquivo fora da whitelist.'); }
    artifacts.push(`${checksum(await readFile(join(output, details.filename)))}  ${details.filename}`);
  }
  await writeFile(join(output, 'SHA256SUMS.txt'), artifacts.join('\n') + '\n');
  console.log(`Pacote: ${archive}\nArquivos fonte: ${files.length}\nSHA-256: ${artifacts[0].split('  ')[0]}\nSem runtime, contas, credenciais ou dados locais. Valide com npm run package:verify.`);
} finally {
  // Only this mkdtemp directory is removed; never a project/data directory.
  if (!resolve(staging).startsWith(resolve(tmpdir()) + sep)) { throw new Error('Diretório temporário fora do destino permitido.'); }
  await rm(staging, { recursive: true, force: true });
}
