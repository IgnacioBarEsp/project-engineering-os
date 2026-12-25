import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runBootstrapOrSync, runRollback, runUpgrade } from '../src/commands.mjs';
import { collectDoctorReport } from '../src/doctor.mjs';
import { runProfile } from '../src/profile.mjs';

const CLI = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const TRANSACTIONS = '.project-constructor/transactions';

const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore', windowsHide: true });

async function project(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os-journal-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, 'init', '--quiet');
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  return root;
}
const sync = (root, options = {}) => runBootstrapOrSync({ command: 'sync', targetRoot: root, ...options });
const status = async (root) => (await sync(root, { check: true })).status;
const enableUi = (root) => runProfile({ active: true, id: 'ui', targetRoot: root });
const cli = (root, args, { env = {}, node = [] } = {}) => (
  spawnSync(process.execPath, [...node, CLI, ...args, '--target', root], { encoding: 'utf8', env: { ...process.env, ...env }, windowsHide: true })
);
const transactions = async (root) => (await readdir(path.join(root, TRANSACTIONS))).sort();
async function files(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return Promise.all(entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => ![TRANSACTIONS, '.git'].some((skip) => file.startsWith(path.join(root, skip, path.sep)))).sort()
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

const cuts = [
  { args: ['sync'], declared: [], left: 0, repeat: sync, step: 'writeFile' },
  { args: ['profile', 'enable', 'ui'], declared: ['config.json', 'profiles.json'], left: 1, repeat: enableUi, step: 'rename' },
];
for (const { args, declared, left, repeat, step } of cuts) {
  test(`${args[0]} cortado en ${step} del primer journal no bloquea lo siguiente`, { timeout: 120_000 }, async (t) => {
    const root = await project(t);
    await rm(path.join(root, 'AGENTS.md'));
    const [before, known] = [new Map(await files(root)), await transactions(root)];
    const run = cli(root, args, { node: killAt(step) });
    assert.equal(run.stdout + run.stderr, '');
    const [cut] = (await transactions(root)).filter((id) => !known.includes(id));
    const names = await readdir(path.join(root, TRANSACTIONS, cut));
    assert.equal(names.length, left);
    assert.ok(!names.includes('journal.json'));
    const changed = (await files(root)).filter(([file, content]) => before.get(file) !== content);
    assert.deepEqual(changed.map(([file]) => path.basename(file)), declared);

    assert.equal((await inspection(root)).status, 'PASS');
    assert.equal(await status(root), 'DRIFT');
    assert.equal((await runUpgrade({ check: true, targetRoot: root })).status, 'DRIFT');
    await assert.rejects(runRollback({ targetRoot: root, transactionId: cut }), { remediation: 'No hay nada que revertir con ese id.' });
    assert.equal((await repeat(root)).status, 'APPLIED');
    await enableUi(root);
    assert.equal(await status(root), 'IN_SYNC');
    assert.deepEqual(await readdir(path.join(root, TRANSACTIONS, cut)), names);
  });
}

test('una carpeta sin journal no oculta una transacción incompleta', { timeout: 120_000 }, async (t) => {
  const root = await project(t);
  await rm(path.join(root, 'AGENTS.md'));
  await assert.rejects(sync(root, { injectFailureAfter: 1 }));
  for (const id of ['tx-0', 'tx-z']) await mkdir(path.join(root, TRANSACTIONS, id));
  const { incompleteTransaction } = await sync(root, { check: true });
  assert.ok(incompleteTransaction);
  const { evidence, status: verdict } = await inspection(root);
  assert.equal(verdict, 'FAIL');
  assert.deepEqual(evidence.incompleteTransactionIds, [incompleteTransaction]);
  assert.equal((await sync(root)).transaction.transactionId, incompleteTransaction);
});

test('un journal roto, o respaldos sin journal, detienen la orden y el consejo la desbloquea', { timeout: 120_000 }, async (t) => {
  const root = await project(t);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'PEOS');
  const known = await transactions(root);
  assert.notEqual(cli(root, ['profile', 'enable', 'ui'], { env: { PROJECT_CONSTRUCTOR_FAIL_AFTER: '1' } }).status, 0);
  const [id] = (await transactions(root)).filter((entry) => !known.includes(entry));
  const folder = `${TRANSACTIONS}/${id}`;
  const journal = path.join(root, folder, 'journal.json');
  const valid = JSON.parse(await readFile(journal, 'utf8'));
  const before = await files(root);
  for (const content of ['{"id":"', 'null', JSON.stringify({ ...valid, journalFormatVersion: 2, status: 'completed' }), null]) {
    if (content === null) {
      await rm(journal);
      await mkdir(path.join(root, folder, 'backups'), { recursive: true });
    } else await writeFile(journal, content);
    const orders = [() => status(root), () => sync(root), () => runUpgrade({ check: true, targetRoot: root }),
      () => enableUi(root), () => runRollback({ targetRoot: root, transactionId: id })];
    for (const order of orders) {
      await assert.rejects(order, (error) => error.exitCode === 2 && error.remediation.includes(`mueve ${folder} fuera de ${TRANSACTIONS}`));
    }
    assert.deepEqual(await files(root), before);
    const { evidence, remediation, status: verdict } = await inspection(root);
    assert.equal(verdict, 'FAIL');
    assert.ok(remediation.includes(`mueve ${folder} fuera de ${TRANSACTIONS}`));
    assert.deepEqual(evidence.corruptJournals, [`${folder}/journal.json`]);
  }

  // El consejo, tal como se lee: deshacer con Git, incluidos los archivos nuevos, mover la carpeta y repetir.
  const aside = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os-journal-aside-')));
  t.after(() => rm(aside, { recursive: true, force: true }));
  git(root, 'checkout', '--', '.');
  git(root, 'clean', '-fdq');
  await rename(path.join(root, folder), path.join(aside, id));
  assert.equal((await enableUi(root)).status, 'APPLIED');
  assert.equal(await status(root), 'IN_SYNC');
  assert.equal((await inspection(root)).status, 'PASS');
});
