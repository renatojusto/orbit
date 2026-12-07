import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { repositoryContext, projectInstructions } from '../lib/repository-context.mjs';
test('reaproveita instruções e skills locais e não inclui dados privados na amostra', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-repository-'));
  try {
    const git = args => promisify(execFile)('git', ['-C', directory, ...args], { windowsHide: true });
    await git(['init']); await mkdir(join(directory, '.agents', 'skills', 'java'), { recursive: true });
    await writeFile(join(directory, 'AGENTS.md'), 'CONVENCAO-LOCAL: usar Java.');
    await writeFile(join(directory, '.agents', 'skills', 'java', 'SKILL.md'), 'SKILL-JAVA-DO-PROJETO');
    await writeFile(join(directory, 'README.md'), 'CODIGO-LEGITIMO');
    await writeFile(join(directory, 'credentials.json'), 'DADO-PRIVADO-EXCLUIDO');
    await git(['add', 'README.md', 'credentials.json']);
    await git(['-c','user.name=Teste','-c','user.email=test@example.invalid','commit','-m','Fixture']);
    const instructions = await projectInstructions(directory); assert.ok(instructions.includes('CONVENCAO-LOCAL')); assert.ok(instructions.includes('SKILL-JAVA-DO-PROJETO'));
    const context = await repositoryContext(directory, { title: 'Ajustar README' });
    assert.ok(context.includes('CODIGO-LEGITIMO')); assert.ok(context.includes('SKILL-JAVA-DO-PROJETO')); assert.ok(!context.includes('DADO-PRIVADO-EXCLUIDO'));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
