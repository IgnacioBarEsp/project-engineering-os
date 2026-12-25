import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const TRANSACTIONS = '.project-constructor/transactions';
const TIMEOUT = { timeout: 300_000 };
const web = { '.gitignore': 'node_modules\n', 'package.json': '{\n  "name": "mi-web",\n  "private": true\n}\n' };

const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
const save = (root) => { git(root, 'add', '-A'); git(root, 'commit', '--quiet', '--allow-empty', '-m', 'guardar'); };
async function project(t, files = {}, prepare = () => {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os cuts-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [target, content] of Object.entries({ ...web, ...files })) {
    await mkdir(path.dirname(path.join(root, target)), { recursive: true });
    await writeFile(path.join(root, target), content);
  }
  git(root, 'init', '--quiet');
  await prepare(root);
  save(root);
  return root;
}
function cli(root, args, node = []) {
  const run = spawnSync(process.execPath, [...node, CLI, ...args, '--target', root], { encoding: 'utf8', windowsHide: true });
  return { output: run.stdout + run.stderr, status: run.status };
}
const ok = (run) => { assert.equal(run.status, 0, run.output); return run.output; };
// Todo lo que hay en la carpeta, carpetas y enlaces incluidos, salvo Git y el registro de transacciones.
async function snapshot(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return Object.fromEntries(await Promise.all(entries
    .map((entry) => [entry, path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')])
    .filter(([, target]) => !/^\.git(?:\/|$)|^\.project-constructor(?:$|\/(?:opsx-)?transactions)/.test(target))
    .map(async ([entry, target]) => [target, entry.isFile() ? await readFile(path.join(root, target), 'utf8') : entry.isSymbolicLink() ? 'enlace' : 'carpeta'])));
}
const preload = (code) => ['--import', `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs/promises';
  import path from 'node:path'; import { syncBuiltinESMExports } from 'node:module'; ${code} syncBuiltinESMExports();`)}`];
// Mata el proceso de verdad la vez número `turn` que va a dar nombre definitivo a un archivo terminado en `suffix`.
const killAt = (suffix, turn = 1) => preload(`const { rename } = fs; let turn = 0;
  fs.rename = (from, to) => (String(to).replaceAll('\\\\', '/').endsWith(${JSON.stringify(suffix)}) && (turn += 1) === ${turn}
    ? process.kill(process.pid, 'SIGKILL') : rename(from, to));`);
const cut = (root, args, ...at) => assert.equal(cli(root, args, killAt(...at)).output, '');
const transactions = async (root) => (await readdir(path.join(root, TRANSACTIONS))).filter((name) => name.startsWith('tx-')).sort();
const journalPath = (root, id) => path.join(root, TRANSACTIONS, id, 'journal.json');
const journalOf = async (root, id) => JSON.parse(await readFile(journalPath(root, id), 'utf8'));
const setStatus = async (root, id, status) => writeFile(journalPath(root, id), JSON.stringify({ ...await journalOf(root, id), status }));

async function assertRepeatsAdoption(t, folder) {
  const root = await project(t);
  const before = await snapshot(root);
  cut(root, ['bootstrap', '--adopt'], `.project-constructor/${folder}/.gitignore`);
  assert.match(git(root, 'status', '--short', '-uall'), new RegExp(`^\\?\\? \\.project-constructor/${folder}/\\.\\.gitignore\\.\\S+\\.tmp\\n$`));

  // Lo que sí es de la persona sigue contando, también junto al temporal.
  await writeFile(path.join(root, '.project-constructor/mio.txt'), 'mío\n');
  assert.match(cli(root, ['bootstrap', '--adopt']).output, /ADOPTION_REPO_DIRTY.*\n- \.project-constructor\/\n/);
  await rm(path.join(root, '.project-constructor/mio.txt'));
  await writeFile(path.join(root, 'mio.tmp'), 'mío\n');
  assert.match(cli(root, ['bootstrap', '--adopt']).output, /ADOPTION_REPO_DIRTY.*\n- mio\.tmp\nRecuperación/);
  await rm(path.join(root, 'mio.tmp'));

  assert.match(ok(cli(root, ['bootstrap', '--adopt'])), /^PEOS quedó agregado/);
  assert.match(ok(cli(root, ['sync', '--check'])), /IN_SYNC/);
  ok(cli(root, ['rollback', '--transaction', (await transactions(root)).at(-1)]));
  assert.deepEqual(await snapshot(root), before);
  assert.equal(git(root, 'status', '--short', '-uall'), '');
}
test('bootstrap --adopt cortado al nombrar el .gitignore de transactions se repite sin pedir un commit', TIMEOUT, (t) => assertRepeatsAdoption(t, 'transactions'));
test('bootstrap --adopt cortado al nombrar el .gitignore de opsx-transactions se repite sin pedir un commit', TIMEOUT, (t) => assertRepeatsAdoption(t, 'opsx-transactions'));

// `prepare` deja hecha la operación que se va a deshacer y devuelve cómo estaba todo antes de ella.
async function assertStopsUntilFinished(t, prepare) {
  // Al anotar que devolvió el registro de PEOS y al anotar el primer archivo.
  for (const turn of [2, 3]) {
    const root = await project(t);
    const before = await prepare(root);
    const id = (await transactions(root)).at(-1);
    cut(root, ['rollback', '--transaction', id], 'journal.json', turn);
    assert.equal((await journalOf(root, id)).status, 'rolling-back');

    const half = await snapshot(root);
    const orders = turn === 3 ? [['sync']] : [['sync', '--check'], ['sync'], ['upgrade', '--check'], ['upgrade', '--apply'],
      ['bootstrap', '--dry-run'], ['bootstrap'], ['bootstrap', '--adopt'], ['rollback'], ['profile', 'enable', 'ui']];
    let command;
    for (const order of orders) {
      const { output, status } = cli(root, order);
      assert.equal(status, 2, order.join(' '));
      assert.match(output, /^\[FAIL\] ROLLBACK_INCOMPLETE: /, order.join(' '));
      [, command] = output.match(/: npx --yes create-project-engineering-os@\S+ (rollback --target .+ --transaction \S+)\n/);
      assert.deepEqual(await snapshot(root), half, order.join(' '));
    }
    assert.equal(command, `rollback --target "${root.replaceAll('\\', '/')}" --transaction ${id}`);
    ok(cli(root, ['rollback', '--transaction', id]));
    assert.deepEqual(await snapshot(root), before);
    assert.doesNotMatch(cli(root, ['sync', '--check']).output, /ROLLBACK_INCOMPLETE/);
  }
}
test('si se corta el rollback de la adopción, toda orden se detiene y da el comando que lo termina', TIMEOUT, (t) => assertStopsUntilFinished(t, async (root) => {
  const before = await snapshot(root);
  ok(cli(root, ['bootstrap', '--adopt']));
  return before;
}));
test('si se corta el rollback de un sync, toda orden se detiene y da el comando que lo termina', TIMEOUT, (t) => assertStopsUntilFinished(t, async (root) => {
  ok(cli(root, ['bootstrap', '--adopt']));
  await rm(path.join(root, 'AGENTS.md'));
  await writeFile(path.join(root, '.project-os/instructions.md'), '# Mis reglas\n\n- Una mía.\n');
  const before = await snapshot(root);
  ok(cli(root, ['sync']));
  return before;
}));

test('un rollback a medias al que otra operación ya le escribió encima no bloquea', TIMEOUT, async (t) => {
  const root = await project(t);
  ok(cli(root, ['bootstrap', '--adopt']));
  await rm(path.join(root, 'AGENTS.md'));
  ok(cli(root, ['sync']));
  const id = (await transactions(root)).at(-1);
  cut(root, ['rollback', '--transaction', id], 'journal.json', 2);
  // La versión anterior ignoraba ese corte y volvía a sincronizar.
  await setStatus(root, id, 'rolled-back');
  await rm(path.join(root, 'AGENTS.md'), { force: true });
  ok(cli(root, ['sync']));
  const later = (await transactions(root)).at(-1);
  assert.notEqual(later, id);
  await setStatus(root, id, 'rolling-back');
  assert.match(ok(cli(root, ['sync', '--check'])), /IN_SYNC/);
  // Si esa otra operación también se deshizo, vuelve a faltar terminar la primera.
  ok(cli(root, ['rollback', '--transaction', later]));
  assert.match(cli(root, ['sync', '--check']).output, new RegExp(`ROLLBACK_INCOMPLETE[^]*--transaction ${id}\\n`));
});

const linked = { 'mis-skills/mia/SKILL.md': '---\nname: mia\n---\n' };
const link = async (root) => {
  await mkdir(path.join(root, '.claude'), { recursive: true });
  await symlink(path.join(root, 'mis-skills'), path.join(root, '.claude/skills'), 'junction');
};
// Hay Windows que no crean nada nuevo a través de un enlace. Las otras dos formas dan lo mismo en cualquier sistema.
const through = (result) => preload(`const { mkdir, realpath, writeFile } = fs;
  const wrap = (original) => async (target, ...rest) => {
    const parent = await realpath(path.dirname(target)).catch(() => null);
    if (parent === null || parent === path.dirname(target) || await fs.access(target).then(() => true, () => false)) return original(target, ...rest);
    ${result}
  };
  fs.mkdir = wrap(mkdir); fs.writeFile = wrap(writeFile);`);
const blockedSystem = through("throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });");
const openSystem = through('return original(path.join(parent, path.basename(target)), ...rest);');
const copyInstead = (root, output) => (
  execFileSync(process.execPath, ['-e', output.match(/`node -e "([^"]+)"`/)[1]], { cwd: root, windowsHide: true })
);
async function assertWorksOrRefuses(t, node, refuses) {
  const root = await project(t, linked, link);
  const before = await snapshot(root);
  assert.equal(before['.claude/skills'], 'enlace');
  const blocked = refuses ?? await mkdir(path.join(root, '.claude/skills/prueba')).then(() => false, () => true);
  await rm(path.join(root, 'mis-skills/prueba'), { recursive: true, force: true });

  const first = cli(root, ['bootstrap', '--adopt'], node);
  if (blocked) {
    assert.equal(first.status, 2, first.output);
    assert.match(first.output, /^\[FAIL\] TARGET_PARENT_LINKED: \.claude\/skills es un enlace/);
    assert.deepEqual(await snapshot(root), before);
    assert.equal(existsSync(path.join(root, '.project-constructor')), false);
    // La orden, tal como se lee: cambia el enlace por una copia y no toca la carpeta original.
    copyInstead(root, first.output);
    assert.deepEqual(await snapshot(root), { ...before, '.claude/skills': 'carpeta', '.claude/skills/mia': 'carpeta', '.claude/skills/mia/SKILL.md': linked['mis-skills/mia/SKILL.md'] });
    save(root);
    ok(cli(root, ['bootstrap', '--adopt'], node));
    assert.equal(existsSync(path.join(root, 'mis-skills/project-os')), false);
  } else {
    ok(first);
    assert.equal(existsSync(path.join(root, 'mis-skills/project-os/SKILL.md')), true);
    ok(cli(root, ['rollback', '--transaction', (await transactions(root)).at(-1)], node));
    assert.deepEqual(await snapshot(root), before);
  }
}
test('una carpeta enlazada funciona o se dice antes de escribir: en este sistema', TIMEOUT, (t) => assertWorksOrRefuses(t, []));
test('una carpeta enlazada funciona o se dice antes de escribir: si no se puede crear nada ahí', TIMEOUT, (t) => assertWorksOrRefuses(t, blockedSystem, true));
test('una carpeta enlazada funciona o se dice antes de escribir: si se puede crear ahí', TIMEOUT, (t) => assertWorksOrRefuses(t, openSystem, false));

test('con un enlace dentro de otro, el comando que se imprime también basta', TIMEOUT, async (t) => {
  const root = await project(t, linked, async (folder) => {
    await mkdir(path.join(folder, '.ia'));
    // El de dentro es relativo, como los que guarda Git. Windows puede pedir permiso para crearlo.
    await symlink('../mis-skills', path.join(folder, '.ia/skills'), 'dir')
      .catch(() => symlink(path.join(folder, 'mis-skills'), path.join(folder, '.ia/skills'), 'junction'));
    await symlink(path.join(folder, '.ia'), path.join(folder, '.claude'), 'junction');
  });
  const { output } = cli(root, ['bootstrap', '--adopt'], blockedSystem);
  assert.match(output, /TARGET_PARENT_LINKED: \.claude es un enlace/);
  copyInstead(root, output);
  save(root);
  ok(cli(root, ['bootstrap', '--adopt'], blockedSystem));
  assert.deepEqual([await readdir(path.join(root, 'mis-skills')), await readdir(path.join(root, '.ia'))], [['mia'], ['skills']]);
  assert.deepEqual(await readdir(path.join(root, '.claude/skills')), ['mia', 'project-os']);
});

test('un enlace donde no hay nada que escribir no detiene la orden', TIMEOUT, async (t) => {
  const root = await project(t);
  ok(cli(root, ['bootstrap', '--adopt']));
  await rename(path.join(root, '.claude/skills'), path.join(root, 'mis-skills'));
  await link(root);
  await rm(path.join(root, 'AGENTS.md'));
  ok(cli(root, ['sync'], blockedSystem));
  assert.equal(existsSync(path.join(root, 'AGENTS.md')), true);
});
