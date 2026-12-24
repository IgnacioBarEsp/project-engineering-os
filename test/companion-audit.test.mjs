import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { changedAppFiles, decideCompanionAudit } from '../scripts/check-companion-audit.mjs';

test('un aviso del Companion frena los cambios de la app y solo avisa en los demás', () => {
  const blocked = decideCompanionAudit({ auditStatus: 1, changedFiles: ['apps/companion/package.json'] });
  assert.equal(blocked.exitCode, 1);
  assert.match(blocked.message, /^::error::.*apps\/companion\/package\.json/);

  const visible = decideCompanionAudit({ auditStatus: 1, changedFiles: [] });
  assert.equal(visible.exitCode, 0);
  assert.match(visible.message, /^::warning::/);
  assert.doesNotMatch(visible.message, /PASS/);

  // npm sin código de salida (no arrancó) no cuenta como auditoría limpia.
  assert.equal(decideCompanionAudit({ auditStatus: null, changedFiles: ['apps/companion/x'] }).exitCode, 1);
  assert.equal(decideCompanionAudit({ auditStatus: 0, changedFiles: ['apps/companion/x'] }).exitCode, 0);
});

test('el alcance sale del diff real y falla cerrado si no se puede calcular', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'peos-companion-audit-'));
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args,
  ], { cwd: root, stdio: 'ignore' });
  const commit = async (file) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), file);
    git('add', '-A');
    git('commit', '-qm', file);
  };
  try {
    git('init', '-q');
    await commit('src/a.mjs');
    assert.throws(() => changedAppFiles(root), /cannot tell what changed/);
    await commit('src/b.mjs');
    assert.deepEqual(changedAppFiles(root), []);
    await commit('apps/companion/main.mjs');
    assert.deepEqual(changedAppFiles(root), ['apps/companion/main.mjs']);
    await commit('.github/workflows/companion-release.yml');
    assert.deepEqual(changedAppFiles(root), ['.github/workflows/companion-release.yml']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
