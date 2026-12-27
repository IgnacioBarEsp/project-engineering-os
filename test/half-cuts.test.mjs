import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { collectDoctorReport } from '../src/doctor.mjs';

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
const unix = (files) => Object.fromEntries(Object.entries(files).map(([target, content]) => [target, content.replaceAll('\r\n', '\n')]));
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
// Lo que diría doctor del registro, sin ejecutar nada más.
const doctor = async (root) => (await collectDoctorReport({
  target: root,
  runner: async () => ({ ok: true, exitCode: 0, stdout: '', stderr: '', timedOut: false }),
  parityChecker: async () => ({ changes: [], conflicts: [], ok: true }),
})).results.find(({ id }) => id === 'constructor.transactions').status;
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
    assert.equal(await doctor(root), 'FAIL');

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

test('profile también da el comando cuando el rollback cortado ya se llevó sus archivos', TIMEOUT, async (t) => {
  const root = await project(t);
  ok(cli(root, ['bootstrap', '--adopt']));
  const [id] = await transactions(root);
  cut(root, ['rollback', '--transaction', id], 'journal.json', (await journalOf(root, id)).operations.length + 2);
  assert.equal(existsSync(path.join(root, '.project-os/profiles.json')), false);
  assert.match(cli(root, ['profile', 'enable', 'ui']).output, new RegExp(`^\\[FAIL\\] ROLLBACK_INCOMPLETE: [^]*--transaction ${id}\n`));
});

test('si Git devuelve el proyecto tras el corte, nada se detiene y otro rollback lo deshace entero', TIMEOUT, async (t) => {
  // Al anotar que devolvió el registro, y con parte de los archivos ya deshecha.
  for (const turn of [2, 30]) {
    const root = await project(t);
    const before = await snapshot(root);
    ok(cli(root, ['bootstrap', '--adopt']));
    save(root);
    const adopted = await snapshot(root);
    const [id] = await transactions(root);
    cut(root, ['rollback', '--transaction', id], 'journal.json', turn);
    assert.match(cli(root, ['sync']).output, /ROLLBACK_INCOMPLETE/);
    git(root, 'restore', '.');
    // Con core.autocrlf, Git los devuelve con otros fines de línea.
    assert.deepEqual(unix(await snapshot(root)), unix(adopted));

    assert.match(ok(cli(root, ['sync', '--check'])), /IN_SYNC/);
    assert.equal(await doctor(root), 'PASS');
    // Lo que la persona edita desde entonces se respeta, como en cualquier rollback.
    const agents = await readFile(path.join(root, 'AGENTS.md'), 'utf8');
    await appendFile(path.join(root, 'AGENTS.md'), '\nUna regla nueva mía.\n');
    const edited = await snapshot(root);
    assert.match(cli(root, ['rollback', '--transaction', id]).output, /^\[FAIL\] ROLLBACK_CONFLICT: Cambiaste estos archivos[^]*\n- AGENTS\.md cambió\.\n/);
    assert.deepEqual(await snapshot(root), edited);
    await writeFile(path.join(root, 'AGENTS.md'), agents);
    ok(cli(root, ['rollback', '--transaction', id]));
    assert.deepEqual(await snapshot(root), before);
  }
});

test('un archivo que Git devuelve a mitad de un rollback cortado también se deshace', TIMEOUT, async (t) => {
  const root = await project(t);
  const before = await snapshot(root);
  ok(cli(root, ['bootstrap', '--adopt']));
  save(root);
  const [id] = await transactions(root);
  const { operations } = await journalOf(root, id);
  cut(root, ['rollback', '--transaction', id], 'journal.json', 5);
  git(root, 'restore', operations.at(-1).target);
  ok(cli(root, ['rollback', '--transaction', id]));
  assert.deepEqual(await snapshot(root), before);
});

test('lo que la persona edita en un archivo ya devuelto se queda, y el rollback cortado termina', TIMEOUT, async (t) => {
  const root = await project(t);
  const before = await snapshot(root);
  ok(cli(root, ['bootstrap', '--adopt']));
  const [id] = await transactions(root);
  const { operations } = await journalOf(root, id);
  const mine = operations.find(({ beforeHash }) => beforeHash !== null).target;
  cut(root, ['rollback', '--transaction', id], 'journal.json', operations.length + 2);
  assert.equal((await snapshot(root))[mine], before[mine]);
  await appendFile(path.join(root, mine), '\n');
  ok(cli(root, ['rollback', '--transaction', id]));
  assert.deepEqual(await snapshot(root), { ...before, [mine]: `${before[mine]}\n` });
});

test('un sync anterior al corte que no cambió el registro no lo esconde', TIMEOUT, async (t) => {
  const root = await project(t);
  const before = await snapshot(root);
  ok(cli(root, ['bootstrap', '--adopt']));
  await rm(path.join(root, '.cursor/mcp.json'));
  ok(cli(root, ['sync']));
  const [id, later] = await transactions(root);
  assert.equal((await journalOf(root, later)).state.status, 'not-required');
  cut(root, ['rollback', '--transaction', id], 'journal.json', 9);
  for (const order of [['sync'], ['rollback'], ['bootstrap', '--adopt']]) {
    assert.match(cli(root, order).output, new RegExp(`^\\[FAIL\\] ROLLBACK_INCOMPLETE: [^]*--transaction ${id}\n`), order.join(' '));
  }
  ok(cli(root, ['rollback', '--transaction', id]));
  assert.deepEqual(await snapshot(root), before);
});

// Las versiones anteriores no veían el corte y escribían encima. `over` hace esa otra operación.
async function writeOver(root, id, over) {
  await setStatus(root, id, 'rolled-back');
  await over();
  await setStatus(root, id, 'rolling-back');
  const later = (await transactions(root)).at(-1);
  assert.notEqual(later, id);
  return later;
}
async function assertNotBlocked(t, edit) {
  const root = await project(t);
  ok(cli(root, ['bootstrap', '--adopt']));
  await rm(path.join(root, 'AGENTS.md'));
  await edit(root);
  ok(cli(root, ['sync']));
  const id = (await transactions(root)).at(-1);
  cut(root, ['rollback', '--transaction', id], 'journal.json', 3);
  const later = await writeOver(root, id, async () => {
    await rm(path.join(root, 'AGENTS.md'), { force: true });
    ok(cli(root, ['sync']));
  });
  assert.match(ok(cli(root, ['sync', '--check'])), /IN_SYNC/);
  assert.equal(await doctor(root), 'PASS');
  // Si esa otra operación también se deshizo, vuelve a faltar terminar la primera.
  ok(cli(root, ['rollback', '--transaction', later]));
  assert.match(cli(root, ['sync', '--check']).output, new RegExp(`ROLLBACK_INCOMPLETE[^]*--transaction ${id}\\n`));
  return { id, later };
}
test('un rollback a medias al que otra operación ya le escribió encima no bloquea', TIMEOUT, (t) => assertNotBlocked(t, (root) => (
  writeFile(path.join(root, '.project-os/instructions.md'), '# Mis reglas\n\n- Una mía.\n')
)));
test('un rollback a medias al que otra operación ya le escribió encima no bloquea aunque ninguna cambie el registro', TIMEOUT, (t) => assertNotBlocked(t, () => {}));

test('si la operación que escribió encima también se cortó, primero se termina esa', TIMEOUT, async (t) => {
  const root = await project(t);
  const before = await snapshot(root);
  ok(cli(root, ['bootstrap', '--adopt']));
  const [id] = await transactions(root);
  cut(root, ['rollback', '--transaction', id], 'journal.json', 9);
  save(root);
  const later = await writeOver(root, id, () => cut(root, ['bootstrap', '--adopt'], 'journal.json', 4));
  assert.match(cli(root, ['rollback']).output, new RegExp(`La última se deshace con: npx .+ rollback --target .+ --transaction ${later}\\n`));
  ok(cli(root, ['rollback', '--transaction', later]));
  assert.match(cli(root, ['rollback']).output, new RegExp(`ROLLBACK_INCOMPLETE[^]*--transaction ${id}\\n`));
  ok(cli(root, ['rollback', '--transaction', id]));
  assert.deepEqual(await snapshot(root), before);
});

async function assertLaterSurvives(t, adoptionCut) {
  const root = await project(t);
  const before = await snapshot(root);
  if (adoptionCut) cut(root, ['bootstrap', '--adopt'], 'journal.json', 30);
  else ok(cli(root, ['bootstrap', '--adopt']));
  save(root);
  const [id] = await transactions(root);
  cut(root, ['rollback', '--transaction', id], 'journal.json', 6);
  save(root);
  const later = await writeOver(root, id, () => ok(cli(root, ['bootstrap', '--adopt'])));
  save(root);
  const agents = await readFile(path.join(root, 'AGENTS.md'), 'utf8');
  await appendFile(path.join(root, 'AGENTS.md'), '\nUna regla nueva mía.\n');
  const after = await snapshot(root);

  assert.equal(await doctor(root), 'PASS');
  const refused = cli(root, ['rollback', '--transaction', id]);
  assert.equal(refused.status, 2);
  assert.match(refused.output, new RegExp(`^\\[FAIL\\] ROLLBACK_CONFLICT: PEOS hizo otra operación después[^]*rollback --target .+ --transaction ${later}\` `));
  assert.deepEqual(await snapshot(root), after);

  // En el orden que dice el mensaje, vuelve todo.
  await writeFile(path.join(root, 'AGENTS.md'), agents);
  ok(cli(root, ['rollback', '--transaction', later]));
  assert.equal(await doctor(root), 'FAIL');
  ok(cli(root, ['rollback', '--transaction', id]));
  assert.deepEqual(await snapshot(root), before);
  assert.equal(await doctor(root), 'PASS');
}
test('doctor no aconseja deshacer un rollback cortado que otra adopción ya reemplazó, y deshacerlo no la toca', TIMEOUT, (t) => assertLaterSurvives(t, false));
test('tampoco si la adopción reemplazada se había cortado antes de su registro', TIMEOUT, (t) => assertLaterSurvives(t, true));

// Con una skill activa, PEOS escribe en .claude/skills.
const skills = JSON.parse(await readFile(new URL('../blueprint/core/project-os/skills.json', import.meta.url), 'utf8'));
skills.skills[0].enabled = true;
const active = { '.project-os/skills.json': JSON.stringify(skills) };
const linked = { ...active, 'mis-skills/mia/SKILL.md': '---\nname: mia\n---\n' };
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
const copyInstead = (root, output) => {
  const [, command] = output.match(/`node -e "([^"]+)"`/) ?? assert.fail(`No imprimió el comando:\n${output}`);
  execFileSync(process.execPath, ['-e', command], { cwd: root, windowsHide: true });
};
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
    assert.match(first.output, /Guarda ese cambio con un commit y repite el comando\./);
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

test('al instalar también se miran las carpetas que OpenSpec llena después, y luego ya no', TIMEOUT, async (t) => {
  const root = await project(t, { 'mis-skills/mia/SKILL.md': linked['mis-skills/mia/SKILL.md'] }, link);
  const before = await snapshot(root);
  const { output, status } = cli(root, ['bootstrap', '--adopt'], blockedSystem);
  assert.equal(status, 2, output);
  assert.match(output, /^\[FAIL\] TARGET_PARENT_LINKED: \.claude\/skills es un enlace/);
  assert.deepEqual(await snapshot(root), before);
  ok(cli(root, ['bootstrap', '--adopt'], openSystem));
  assert.deepEqual(await readdir(path.join(root, 'mis-skills')), ['mia']);
  await rm(path.join(root, 'AGENTS.md'));
  ok(cli(root, ['sync'], blockedSystem));
});

test('un enlace donde no hay nada que escribir no detiene la orden', TIMEOUT, async (t) => {
  const root = await project(t, active);
  ok(cli(root, ['bootstrap', '--adopt']));
  await rename(path.join(root, '.claude/skills'), path.join(root, 'mis-skills'));
  await link(root);
  await rm(path.join(root, 'AGENTS.md'));
  ok(cli(root, ['sync'], blockedSystem));
  assert.equal(existsSync(path.join(root, 'AGENTS.md')), true);
});

test('el comando que cambia el enlace por una copia no lo quita si algo no se puede copiar', TIMEOUT, async (t) => {
  const root = await project(t, linked, link);
  await symlink(path.join(root, 'no-existe'), path.join(root, 'mis-skills/rota'), 'junction');
  // Fuera de Windows, Git ve ese enlace: sin guardarlo, la adopción pide un commit antes de mirar la carpeta.
  save(root);
  const before = await snapshot(root);
  const { output } = cli(root, ['bootstrap', '--adopt'], blockedSystem);
  assert.throws(() => copyInstead(root, output), { status: 1 });
  assert.deepEqual(await snapshot(root), before);
  await rm(path.join(root, 'mis-skills/rota'));
  copyInstead(root, output);
  assert.deepEqual(await readdir(path.join(root, '.claude')), ['skills']);
  assert.deepEqual(await readdir(path.join(root, '.claude/skills')), ['mia']);
});

// Un proyecto con una versión de PEOS que traía otro texto y un archivo que ya no existe.
async function oldProject(t) {
  const blueprint = path.join(await mkdtemp(path.join(tmpdir(), 'project-os cuts-blueprint-')), 'blueprint');
  t.after(() => rm(path.dirname(blueprint), { recursive: true, force: true }));
  await cp(fileURLToPath(new URL('../blueprint', import.meta.url)), blueprint, { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(blueprint, 'manifest.json'), 'utf8'));
  const skill = manifest.files.find(({ target }) => target === '.claude/skills/project-os/SKILL.md');
  await appendFile(path.join(blueprint, skill.source), '\nTexto anterior.\n');
  manifest.files.push({ ...skill, id: 'viejo', source: 'core/viejo.md', target: '.opencode/project-os.md' });
  await writeFile(path.join(blueprint, 'core/viejo.md'), '# Viejo\n');
  await writeFile(path.join(blueprint, 'manifest.json'), JSON.stringify(manifest));
  const root = await project(t, active);
  ok(cli(root, ['bootstrap', '--adopt', '--blueprint', blueprint]));
  save(root);
  return root;
}
const linkInstead = async (root, folder) => {
  await rename(path.join(root, folder), path.join(root, 'aparte'));
  await symlink(path.join(root, 'aparte'), path.join(root, folder), 'junction');
};

test('rollback se niega antes de escribir si tiene que devolver un archivo por un enlace donde no se puede crear', TIMEOUT, async (t) => {
  const root = await oldProject(t);
  const before = await snapshot(root);
  ok(cli(root, ['sync']));
  const id = (await transactions(root)).at(-1);
  await linkInstead(root, '.claude/skills');
  const after = await snapshot(root);
  const refused = cli(root, ['rollback', '--transaction', id], blockedSystem);
  assert.equal(refused.status, 2, refused.output);
  assert.match(refused.output, /^\[FAIL\] TARGET_PARENT_LINKED: \.claude\/skills es un enlace/);
  assert.deepEqual(await snapshot(root), after);
  assert.equal((await journalOf(root, id)).status, 'completed');
  copyInstead(root, refused.output);
  ok(cli(root, ['rollback', '--transaction', id], blockedSystem));
  await rm(path.join(root, 'aparte'), { recursive: true });
  assert.deepEqual(await snapshot(root), before);
});

test('borrar a través de un enlace no necesita crear nada y no detiene la orden', TIMEOUT, async (t) => {
  const root = await oldProject(t);
  await linkInstead(root, '.opencode');
  save(root);
  ok(cli(root, ['sync'], blockedSystem));
  assert.deepEqual(await readdir(path.join(root, 'aparte')), []);

  // Deshacer una adopción también es solo borrar.
  const other = await project(t, active);
  ok(cli(other, ['bootstrap', '--adopt']));
  await linkInstead(other, '.claude/skills');
  ok(cli(other, ['rollback', '--transaction', (await transactions(other)).at(-1)], blockedSystem));
  assert.equal(existsSync(path.join(other, 'aparte/project-os/SKILL.md')), false);
});

test('un corte mientras se prueba el enlace no deja nada en la carpeta de la persona', TIMEOUT, async (t) => {
  const root = await project(t, linked, link);
  const before = await snapshot(root);
  const killed = cli(root, ['bootstrap', '--adopt'], [...openSystem, ...preload("fs.rmdir = async (target) => { await fs.access(target); process.kill(process.pid, 'SIGKILL'); };")]);
  assert.equal(killed.output, '');
  assert.equal((await readdir(path.join(root, 'mis-skills'))).length, 2);
  ok(cli(root, ['bootstrap', '--adopt'], openSystem));
  ok(cli(root, ['rollback', '--transaction', (await transactions(root)).at(-1)], openSystem));
  assert.deepEqual(await snapshot(root), before);
});

test('un proyecto al que se llega por un enlace, o con un enlace roto, lo dice antes de escribir', TIMEOUT, async (t) => {
  const root = await project(t);
  const before = await snapshot(root);
  const door = `${root}-enlace`;
  await symlink(path.dirname(root), door, 'junction');
  t.after(() => rm(door, { force: true }));
  // Mirar no crea nada, y donde el sistema lo permite el enlace no estorba.
  assert.match(ok(cli(path.join(door, path.basename(root)), ['bootstrap', '--adopt', '--dry-run'], blockedSystem)), /Archivos nuevos/);
  assert.doesNotMatch(cli(path.join(door, path.basename(root)), ['sync'], openSystem).output, /TARGET_LINKED/);
  const refused = cli(path.join(door, path.basename(root)), ['bootstrap', '--adopt'], blockedSystem);
  assert.equal(refused.status, 2, refused.output);
  assert.match(refused.output, /^\[FAIL\] TARGET_LINKED: /);
  assert.deepEqual(await snapshot(root), before);
  assert.equal(refused.output.match(/--target "([^"]+)"/)[1], root.replaceAll('\\', '/'));

  await mkdir(path.join(root, '.claude'));
  await symlink(path.join(root, 'no-existe'), path.join(root, '.claude/skills'), 'junction');
  const broken = cli(root, ['bootstrap', '--adopt', '--dry-run']);
  assert.equal(broken.status, 2, broken.output);
  assert.match(broken.output, /^\[FAIL\] TARGET_PARENT_NOT_DIRECTORY: \.claude\/skills es un enlace roto y/);
});
