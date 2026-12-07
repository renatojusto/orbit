import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, realpath, stat } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { sanitizeMemory } from './memory.mjs';
const exec = promisify(execFile);
const secret = /(?:^|\/)(?:\.local|\.git|node_modules|dist|output|target|build|vendor)(?:\/|$)|(?:secret|credential|token|license|\.env|application[^/]*\.(?:properties|ya?ml)|settings\.xml|telegram-bot)/i;
const extensions = new Set(['.js', '.mjs', '.ts', '.java', '.html', '.css', '.scss', '.md', '.json', '.xml', '.cs', '.py', '.go', '.rs', '.kt']);
export async function projectInstructions(cwd) {
  const root = await realpath(cwd); const files = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.agents/context.md', '.ai/context.md', '.ai/README.md'];
  async function skills(directory, depth = 0) {
    if (depth > 3 || files.length > 45) return;
    const path = await realpath(resolve(root, directory)).catch(() => '');
    if (!path.startsWith(root + sep)) return;
    for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await skills(directory + '/' + entry.name, depth + 1);
      else if (entry.name === 'SKILL.md' || entry.name.endsWith('.instructions.md')) files.push(directory + '/' + entry.name);
    }
  }
  for (const directory of ['.agents/skills', '.codex/skills', '.github/skills', 'skills', '.github/instructions']) await skills(directory);
  let remaining = 22000; const sections = [];
  for (const file of files) {
    if (remaining < 500) break;
    const path = await realpath(resolve(root, file)).catch(() => '');
    if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) continue;
    const content = sanitizeMemory(await readFile(path, 'utf8')).slice(0, Math.min(7000, remaining));
    sections.push(`Instruções/skill do próprio projeto: ${file}\n${content}`); remaining -= content.length;
  }
  return sections.join('\n\n') || 'Nenhuma instrução ou skill local encontrada nos locais convencionais.';
}
export async function repositoryContext(cwd, task = {}, limit = 42000) {
  const git = async args => (await exec('git', ['-C', cwd, ...args], { windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024 })).stdout;
  try {
    const root = await realpath(cwd);
    const revision = (await git(['rev-parse', 'HEAD'])).trim();
    const names = (await git(['ls-files', '-z'])).split('\0').filter(Boolean).filter(file => !secret.test(file) && extensions.has(extname(file).toLowerCase()) && !file.split('/').includes('..'));
    const words = String(task.title || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 3);
    const ranked = names.map(file => ({ file, score: (/^(?:README|AGENTS)\.md$/i.test(file) ? 100 : /(?:package\.json|pom\.xml|build\.gradle)$/i.test(file) ? 90 : 0) + words.reduce((sum, word) => sum + (file.toLowerCase().includes(word) ? 12 : 0), 0) + (/^(?:public|src|lib)\//.test(file) ? 3 : 0) })).sort((a,b) => b.score-a.score);
    let remaining = limit; const snippets = [];
    for (const { file } of ranked.slice(0, 18)) {
      if (remaining < 1000) break;
      const path = await realpath(resolve(root, file)).catch(() => '');
      if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) continue;
      const size = (await stat(path)).size; if (size > 200000) continue;
      const text = sanitizeMemory(await readFile(path, 'utf8')).slice(0, Math.min(6500, remaining));
      snippets.push(`Arquivo: ${file}\n${text}${size > text.length ? '\n[trecho limitado]' : ''}`); remaining -= text.length;
    }
    return `Contexto de código lido pelo Orbit no checkout autorizado, HEAD ${revision}. É uma amostra, não o repositório inteiro; arquivos podem conter alterações locais. Não alegue ter executado testes ou comandos com base nestes trechos.\n${await projectInstructions(cwd)}\n\nArquivos rastreados disponíveis (lista parcial):\n${names.slice(0, 180).join('\n')}\n\n${snippets.join('\n\n')}`;
  } catch { return 'O Orbit não conseguiu preparar a amostra do repositório. Registre impedimento técnico se o código for indispensável; isso não é uma decisão de negócio.'; }
}
