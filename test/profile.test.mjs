import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { access, appendFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import Ajv2020 from 'ajv/dist/2020.js';

import { runBootstrapOrSync } from '../src/commands.mjs';
import { collectDoctorReport } from '../src/doctor.mjs';
import { formatHuman } from '../src/report.mjs';

const CLI = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const CONFIG = '.project-constructor/config.json';
const CATALOG = '.project-os/profiles.json';
const WEB_CHECK = '.project-os/web-check.mjs';

async function governedProject(t, scripts) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os-profile-')));
  t.after(() => rm(root, { force: true, recursive: true }));
  execFileSync('git', ['init', '--quiet', root], { windowsHide: true });
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  if (scripts) await setScripts(root, scripts);
  return root;
}

const bytes = (root, relative) => readFile(path.join(root, relative), 'utf8');
const json = async (root, relative) => JSON.parse(await bytes(root, relative));
const exists = (root, relative) => access(path.join(root, relative)).then(() => true, () => false);

async function setScripts(root, scripts) {
  const manifest = await json(root, 'package.json');
  Object.assign(manifest.scripts, scripts);
  await writeFile(path.join(root, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function cli(root, ...args) {
  const run = spawnSync(process.execPath, [CLI, ...args, '--target', root], { encoding: 'utf8', windowsHide: true });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
}

async function profileResult(root, id = 'ui') {
  return (await collectDoctorReport({ target: root })).results.find((entry) => entry.id === `profile.${id}`);
}

const ALL_SCRIPTS = { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run', build: 'vite build' };

test('profile enable ui activa el perfil con un comando y repetirlo no cambia nada', async (t) => {
  const root = await governedProject(t, ALL_SCRIPTS);
  const manifest = await bytes(root, 'package.json');
  assert.equal(await exists(root, WEB_CHECK), false, 'un bootstrap sin el perfil no siembra web-check');

  const enabled = cli(root, 'profile', 'enable', 'ui');
  assert.equal(enabled.code, 0, enabled.out);
  assert.match(enabled.out, /^Creado: \.project-os\/web-check\.mjs$/m);
  for (const file of [CONFIG, CATALOG, 'AGENTS.md']) assert.ok(enabled.out.includes(`Actualizado: ${file}\n`), enabled.out);
  assert.match(enabled.out, /node \.project-os\/web-check\.mjs http:\/\/localhost:3000/);

  const catalog = await json(root, CATALOG);
  assert.ok((await json(root, CONFIG)).activeProfiles.includes('ui'));
  assert.ok(catalog.active.includes('ui'));
  assert.equal(catalog.profiles.find((entry) => entry.id === 'ui').active, true);
  const schema = await json(root, '.project-constructor/schema/profiles.schema.json');
  const validate = new Ajv2020({ strict: false }).compile(schema);
  assert.equal(validate(catalog), true, JSON.stringify(validate.errors));
  assert.equal(await exists(root, WEB_CHECK), true);
  assert.equal(await bytes(root, 'package.json'), manifest, 'no agrega scripts ni dependencias');
  assert.equal(cli(root, 'sync', '--check').code, 0);

  const ui = await profileResult(root);
  assert.equal(ui.status, 'PASS', ui.cause);
  assert.match(ui.cause, /no los ejecuta/);

  const before = [await bytes(root, CONFIG), await bytes(root, CATALOG)];
  assert.equal(cli(root, 'profile', 'enable', 'ui').code, 0);
  assert.deepEqual([await bytes(root, CONFIG), await bytes(root, CATALOG)], before);
});

test('profile disable ui deja los archivos como estaban y conserva la plantilla editada', async (t) => {
  const root = await governedProject(t);
  const before = [await bytes(root, CONFIG), await bytes(root, CATALOG)];
  cli(root, 'profile', 'enable', 'ui');
  await appendFile(path.join(root, WEB_CHECK), '// ruta propia\n');

  const disabled = cli(root, 'profile', 'disable', 'ui');
  assert.equal(disabled.code, 0, disabled.out);
  assert.deepEqual([await bytes(root, CONFIG), await bytes(root, CATALOG)], before);
  assert.match(await bytes(root, WEB_CHECK), /ruta propia/);
  assert.equal(cli(root, 'sync', '--check').code, 0);
  assert.equal((await profileResult(root)).status, 'SKIP');
});

test('profile disable conserva la decisión que escribió el proyecto', async (t) => {
  const root = await governedProject(t);
  cli(root, 'profile', 'enable', 'ui');
  const catalog = await json(root, CATALOG);
  catalog.profiles.find((entry) => entry.id === 'ui').activationDecision = 'docs/decisions/web.md';
  await writeFile(path.join(root, CATALOG), `${JSON.stringify(catalog, null, 2)}\n`);

  assert.equal(cli(root, 'profile', 'disable', 'ui').code, 0);
  const ui = (await json(root, CATALOG)).profiles.find((entry) => entry.id === 'ui');
  assert.equal(ui.active, false);
  assert.equal(ui.activationDecision, 'docs/decisions/web.md');
});

test('profile enable repara una activación hecha a medias', async (t) => {
  const root = await governedProject(t);
  const config = await json(root, CONFIG);
  config.activeProfiles.push('ui');
  await writeFile(path.join(root, CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  const drift = cli(root, 'sync').out;
  assert.match(drift, /PROJECT_OS_PROFILE_SELECTION_DRIFT/);
  assert.match(drift, /profile enable ui[\s\S]*profile disable ui/);

  assert.equal(cli(root, 'profile', 'enable', 'ui').code, 0);
  assert.equal(cli(root, 'sync', '--check').code, 0);

  // Con dos perfiles a medias, arreglar uno no puede chocar con el otro.
  config.activeProfiles.push('ai', 'infra-deploy');
  await writeFile(path.join(root, CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  const disabled = cli(root, 'profile', 'disable', 'ai');
  assert.equal(disabled.code, 0, disabled.out);
  assert.equal(cli(root, 'sync', '--check').code, 0);
  assert.deepEqual((await json(root, CATALOG)).active, (await json(root, CONFIG)).activeProfiles);
  assert.deepEqual((await json(root, CATALOG)).active, ['documentation', 'harness-tooling', 'ui', 'infra-deploy']);
});

test('profile conserva la sangría y los fines de línea de los dos archivos', async (t) => {
  const root = await governedProject(t);
  const written = {};
  for (const [file, indent, tail] of [[CONFIG, '\t', ''], [CATALOG, '    ', '\r\n']]) {
    written[file] = JSON.stringify(await json(root, file), null, indent).replaceAll('\n', '\r\n') + tail;
    await writeFile(path.join(root, file), written[file]);
  }
  assert.equal(cli(root, 'profile', 'enable', 'ui').code, 0);
  assert.match(await bytes(root, CONFIG), /\r\n\t\t"ui"\r\n/);
  assert.match(await bytes(root, CATALOG), /\r\n {8}"ui"\r\n/);
  assert.equal(cli(root, 'profile', 'disable', 'ui').code, 0);
  for (const file of [CONFIG, CATALOG]) assert.equal(await bytes(root, file), written[file]);
});

test('profile enable ui no manda ejecutar un web-check que el proyecto borró', async (t) => {
  const root = await governedProject(t);
  cli(root, 'profile', 'enable', 'ui');
  await rm(path.join(root, WEB_CHECK));
  const again = cli(root, 'profile', 'enable', 'ui');
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /No está \.project-os\/web-check\.mjs/);
  assert.doesNotMatch(again.out, /ejecuta node/);
});

test('rollback dice que el perfil sigue declarado y con qué comando se resuelve', async (t) => {
  const root = await governedProject(t);
  const { transaction } = JSON.parse(cli(root, 'profile', 'enable', 'ui', '--json').out);
  const undone = cli(root, 'rollback', '--transaction', transaction);
  assert.equal(undone.code, 0, undone.out);
  assert.match(undone.out, /perfil ui, .*`npx \S+ \S+ profile enable ui --target \S+`.*`npx \S+ \S+ profile disable ui --target \S+`/);
  assert.equal(cli(root, 'profile', 'disable', 'ui').code, 0);
  assert.equal(cli(root, 'sync', '--check').code, 0);

  await rm(path.join(root, '.claude/rules/project-os-universal.md'));
  const repaired = JSON.parse(cli(root, 'sync', '--json').out).transaction.transactionId;
  assert.doesNotMatch(cli(root, 'rollback', '--transaction', repaired).out, /decide el perfil/);
});

test('si sync no puede aplicar, profile enable no deja el perfil a medias', async (t) => {
  const root = await governedProject(t);
  const before = [await bytes(root, CONFIG), await bytes(root, CATALOG)];
  await appendFile(path.join(root, '.claude/rules/project-os-universal.md'), 'edición a mano\n');

  const enabled = cli(root, 'profile', 'enable', 'ui');
  assert.equal(enabled.code, 2);
  assert.match(enabled.out, /PLAN_CONFLICT/);
  assert.match(enabled.out, /\.claude\/rules\/project-os-universal\.md/);
  assert.deepEqual([await bytes(root, CONFIG), await bytes(root, CATALOG)], before);
  assert.equal(await exists(root, WEB_CHECK), false);
});

test('profile rechaza un perfil desconocido, uno del núcleo, una carpeta sin preparar y un uso inválido', async (t) => {
  const root = await governedProject(t);
  for (const [args, expected] of [
    [['enable', 'web'], /PROFILE_UNKNOWN[\s\S]*\bui\b/],
    [['disable', 'documentation'], /PROFILE_CORE/],
    [['enable'], /PROFILE_USAGE/],
    [['toggle', 'ui'], /PROFILE_USAGE/],
    [['enable', 'ui', '--force'], /PROFILE_USAGE/],
  ]) {
    const run = cli(root, 'profile', ...args);
    assert.equal(run.code, 2, `${args.join(' ')}: ${run.out}`);
    assert.match(run.out, expected);
  }
  const empty = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os-profile-empty-')));
  t.after(() => rm(empty, { force: true, recursive: true }));
  const run = cli(empty, 'profile', 'enable', 'ui');
  assert.equal(run.code, 2);
  assert.match(run.out, /bootstrap/);
});

test('doctor avisa qué script falta y cómo agregarlo, sin FAIL', async (t) => {
  const { test: _test, ...withoutTest } = ALL_SCRIPTS;
  const root = await governedProject(t, withoutTest);
  cli(root, 'profile', 'enable', 'ui');

  const missing = await profileResult(root);
  assert.equal(missing.status, 'WARN');
  assert.deepEqual(missing.evidence.missing, ['test']);
  assert.match(missing.cause, /test/);
  assert.match(missing.remediation, /package\.json/);
  assert.match(missing.remediation, /node --test/);
  assert.doesNotMatch(missing.remediation, /tipos/);

  await setScripts(root, { test: 'echo "Error: no test specified" && exit 1' });
  assert.deepEqual((await profileResult(root)).evidence.missing, ['test'], 'el relleno de npm init no es una prueba');

  await setScripts(root, { test: 'vitest run' });
  assert.equal((await profileResult(root)).status, 'PASS');
});

test('el proyecto puede acortar su lista y un catálogo anterior usa la del paquete', async (t) => {
  const root = await governedProject(t, { lint: 'eslint .', test: 'node --test', build: 'vite build' });
  cli(root, 'profile', 'enable', 'ui');
  assert.deepEqual((await profileResult(root)).evidence.missing, ['typecheck']);
  assert.match((await profileResult(root)).remediation, /tipos/);

  const catalog = await json(root, CATALOG);
  const ui = catalog.profiles.find((entry) => entry.id === 'ui');
  const save = () => writeFile(path.join(root, CATALOG), `${JSON.stringify(catalog, null, 2)}\n`);
  ui.projectScripts = ['lint', 'test', 'build'];
  await save();
  assert.equal((await profileResult(root)).status, 'PASS');

  delete ui.projectScripts;
  await save();
  assert.deepEqual((await profileResult(root)).evidence.missing, ['typecheck']);
});

test('un perfil sin comprobación automática queda SKIP y nunca PASS', async (t) => {
  const root = await governedProject(t, ALL_SCRIPTS);
  assert.equal(cli(root, 'profile', 'enable', 'auth-security').code, 0);
  const entry = await profileResult(root, 'auth-security');
  assert.equal(entry.status, 'SKIP');
  assert.equal(entry.evidence.active, true);
  assert.match(entry.cause, /no puede verificar/);

  const report = await collectDoctorReport({ target: root });
  assert.equal(formatHuman(report).split('\n')[2], 'Activos sin comprobar: auth-security');
  assert.equal(cli(root, 'profile', 'disable', 'auth-security').code, 0);
  assert.doesNotMatch(formatHuman(await collectDoctorReport({ target: root })), /Activos sin comprobar/);
});

test('doctor falla si el catálogo de perfiles existe y no se puede leer', async (t) => {
  const root = await governedProject(t, ALL_SCRIPTS);
  const catalog = async () => (await collectDoctorReport({ target: root })).results.filter((entry) => entry.id.startsWith('profile'));
  assert.ok((await catalog()).every((entry) => entry.status === 'SKIP'));
  for (const broken of ['{roto', '[]', '{"profiles": 3}', '{"active": "ui", "profiles": []}']) {
    await writeFile(path.join(root, CATALOG), broken);
    const [entry, ...rest] = await catalog();
    assert.equal(entry.id, 'profiles.catalog', broken);
    assert.equal(entry.status, 'FAIL');
    assert.match(entry.cause, /profiles\.json/);
    assert.deepEqual(rest, [], 'sin catálogo no se sabe qué perfiles están activos');
  }
});
