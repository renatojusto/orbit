import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import { Store, createTask } from '../lib/store.mjs';
import { AgentRunner } from '../lib/agents.mjs';

test('runner de consulta PO preserva etapa e aprovação, sem worktree ou escrita no checkout', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-consultation-'));
  try {
    await promisify(execFile)('git', ['init', directory], { windowsHide: true });
    const store = await new Store(join(directory, 'state')).open();
    store.state.settings.projectPath = directory;
    const task = createTask(store.state, { title: 'Estimar complexidade' });
    task.stage = 3; task.status = 'approval'; task.approval = { runId: 'old-review' };
    const spawn = (command, args) => {
      assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
      child.stdin.end = prompt => {
        assert.ok(prompt.includes('produto e negócio'));
        assert.ok(prompt.includes('Não implemente'));
        void writeFile(args[args.indexOf('-o') + 1], JSON.stringify({ summary: 'Média', outcome: 'pass', details: 'Riscos conhecidos.', nextSteps: [] })).then(() => child.emit('close', 0));
      };
      return child;
    };
    const runner = new AgentRunner(store, null, spawn);
    const run = await runner.start(task, { consultation: true, role: 'po', instructions: 'Avalie complexidade.' });
    assert.equal(run.purpose, 'consultation');
    assert.equal(JSON.stringify(run).includes('completion'), false);
    await run.completion;
    assert.equal(run.status, 'completed'); assert.equal(run.role, 'po');
    assert.equal(task.stage, 3); assert.equal(task.status, 'approval');
    assert.deepEqual(task.approval, { runId: 'old-review' });
    assert.equal(task.worktree, null); assert.equal(run.approvedAt, undefined);
    assert.equal(runner.active, null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
