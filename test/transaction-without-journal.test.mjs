import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runBootstrapOrSync, runUpgrade } from '../src/commands.mjs';
import { collectDoctorReport } from '../src/doctor.mjs';
import { runProfile } from '../src/profile.mjs';

const CLI = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const TRANSACTIONS = '.project-constructor/transactions';

async function project(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os-journal-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet', root], { windowsHide: true });
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  return root;
}
const sync = (root, options = {}) => runBootstrapOrSync({ command: 'sync', targetRoot: root, ...options });
const status = async (root) => (await sync(root, { check: true })).status;
const enableUi = (root) => runProfile({ active: true, id: 'ui', targetRoot: root });
const transactions = async (root) => (await readdir(path.join(root, TRANSACTIONS))).sort();
async function files(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return Promise.all(entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.startsWith(path.join(root, TRANSACTIONS))).sort()
    .map(async (file) => [file, await readFile(file, 'utf8')]));
}
const inspection = async (root) => (await collectDoctorReport({
  target: root,
  runner: async () => ({ ok: true, exitCode: 0, stdout: '', stderr: '', timedOut: false }),
  parityChecker: async () => ({ changes: [], conflicts: [], ok: true }),
})).results.find((entry) => entry.id === 'constructor.transactions');

// Mata el proceso de verdad al guardar el primer journal: antes de escribirlo o antes de darle su nombre.
const killAt = (step) => ['--import', `data:text/javascript,${encodeURIComponent(`
  import fs from 'node:fs/promises';
  import { syncBuiltinESMExports } from 'node:module';
  const original = fs.${step};
  fs.${step} = (...args) => (args.some((value) => String(value).includes('journal.json'))
    ? process.kill(process.pid, 'SIGKILL') : original(...args));
  syncBuiltinESMExports();`)}`];

for (const [step, left] of [['writeFile', 0], ['rename', 1]]) {
  test(`una orden cortada en ${step} del primer journal no bloquea las siguientes`, { timeout: 120_000 }, async (t) => {
    const root = await project(t);
    await rm(path.join(root, 'AGENTS.md'));
    const [before, known] = [await files(root), await transactions(root)];
    const run = spawnSync(process.execPath, [...killAt(step), CLI, 'sync', '--target', root], { encoding: 'utf8', windowsHide: true });
    assert.equal(`${run.stdout}${run.stderr}`, '');
    const [cut] = (await transactions(root)).filter((id) => !known.includes(id));
    const names = await readdir(path.join(root, TRANSACTIONS, cut));
    assert.equal(names.length, left);
    assert.ok(!names.includes('journal.json'));
    assert.deepEqual(await files(root), before);

    assert.equal((await inspection(root)).status, 'PASS');
    assert.equal(await status(root), 'DRIFT');
    assert.equal((await runUpgrade({ check: true, targetRoot: root })).status, 'DRIFT');
    assert.equal((await sync(root)).status, 'APPLIED');
    await enableUi(root);
    assert.equal(await status(root), 'IN_SYNC');
    assert.deepEqual(await readdir(path.join(root, TRANSACTIONS, cut)), names);
  });
}

test('un journal a medias, o respaldos sin journal, detienen la orden y dicen qué hacer', { timeout: 120_000 }, async (t) => {
  const root = await project(t);
  const folder = `${TRANSACTIONS}/tx-rota`;
  for (const [name, content] of [['journal.json', '{"id":"tx-ro'], ['backups/copia.bak', 'copia']]) {
    await mkdir(path.dirname(path.join(root, folder, name)), { recursive: true });
    await writeFile(path.join(root, folder, name), content);
    const before = await files(root);
    for (const next of [() => status(root), () => sync(root), () => runUpgrade({ check: true, targetRoot: root }), () => enableUi(root)]) {
      await assert.rejects(next, (error) => error.remediation.includes(`mueve ${folder} fuera de ${TRANSACTIONS}`));
    }
    assert.deepEqual(await files(root), before);
    const { status: verdict, remediation, evidence } = await inspection(root);
    assert.equal(verdict, 'FAIL');
    assert.match(remediation, /mueve .*<id> fuera de/);
    assert.deepEqual(evidence.corruptJournals, [`${folder}/journal.json`]);

    await rename(path.join(root, folder), path.join(root, `fuera-${path.basename(name)}`));
    assert.equal(await status(root), 'IN_SYNC');
    assert.equal((await inspection(root)).status, 'PASS');
  }
});
