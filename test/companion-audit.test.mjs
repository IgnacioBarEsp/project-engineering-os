import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { changedAppFiles, companionAudit } from '../scripts/check-companion-audit.mjs';
import { checkCompanionReleaseAudit } from '../scripts/release-workflow-policy.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const audit = ({ status, changed = '', baseRef = 'main' }) => companionAudit({
  root: packageRoot,
  baseRef,
  spawn: (command) => (command === 'git' ? { status: 0, stdout: changed } : { status }),
});

test('un aviso del Companion frena los cambios de la app y solo avisa en los demás', () => {
  const blocked = audit({ status: 1, changed: 'apps/companion/package.json\n' });
  assert.equal(blocked.exitCode, 1);
  assert.match(blocked.message, /^::error::.*apps\/companion\/package\.json/);

  for (const baseRef of ['main', '', undefined]) {
    const visible = audit({ status: 1, baseRef });
    assert.equal(visible.exitCode, 0);
    assert.match(visible.message, /^::warning::/);
    assert.doesNotMatch(visible.message, /PASS/);
  }

  // npm sin código de salida (no arrancó) no cuenta como auditoría limpia.
  assert.equal(audit({ status: null, changed: 'apps/companion/x\n' }).exitCode, 1);
  assert.equal(audit({ status: 0, changed: 'apps/companion/x\n' }).exitCode, 0);
});

test('un PR apilado no obtiene el aviso en lugar del bloqueo', () => {
  const stacked = audit({ status: 1, baseRef: 'codex/other' });
  assert.equal(stacked.exitCode, 1);
  assert.match(stacked.message, /^::error::.*codex\/other/);
  assert.equal(audit({ status: 0, baseRef: 'codex/other' }).exitCode, 0);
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
    for (const file of ['apps/Companion/other.mjs', '.github/workflows/companion-release.yml']) {
      await commit(file);
      assert.deepEqual(changedAppFiles(root), [file]);
    }

    // Las pruebas de la app no van en el instalador: solas no frenan, pero no tapan lo que sí va.
    await commit('apps/Companion/qa/context.mjs');
    assert.deepEqual(changedAppFiles(root), []);
    await commit('apps/Companion/engine/qa/x.mjs');
    assert.deepEqual(changedAppFiles(root), ['apps/Companion/engine/qa/x.mjs']);
    git('mv', 'apps/Companion/engine/qa/x.mjs', 'apps/Companion/qa/x.mjs');
    git('commit', '-qm', 'sacar un archivo de la app');
    assert.deepEqual(changedAppFiles(root), ['apps/Companion/engine/qa/x.mjs']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('la publicación de la app conserva su auditoría antes de construir', async () => {
  const workflow = await readFile(path.join(packageRoot, '.github', 'workflows', 'companion-release.yml'), 'utf8');
  const line = '          npm run audit --prefix apps/companion\n';
  assert.ok(workflow.replaceAll('\r\n', '\n').includes(line));
  const lf = workflow.replaceAll('\r\n', '\n');
  assert.deepEqual(checkCompanionReleaseAudit(lf), []);
  assert.equal(checkCompanionReleaseAudit(lf.replace(line, '')).length, 1);
  assert.equal(checkCompanionReleaseAudit(lf.replace(line, `${line}          echo listo\n`)).length, 1);
  assert.equal(checkCompanionReleaseAudit(lf.replace(line, line.replace('companion\n', 'companion || true\n'))).length, 1);
});
