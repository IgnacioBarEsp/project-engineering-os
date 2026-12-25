import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { runBootstrapOrSync, runRollback, runUpgrade } from '../src/commands.mjs';
import { sha256 } from '../src/hash.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = realpathSync(mkdtempSync(path.join(tmpdir(), 'peos semilla ')));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
// `openspec init` escribe en la carpeta personal de Codex: aquí, en una temporal.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name))),
  CODEX_HOME: path.join(workspace, 'codex'), OPENSPEC_TELEMETRY: '0', XDG_CONFIG_HOME: path.join(workspace, 'config'),
};
const SHELL = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/sh';
const TIMEOUT = { timeout: 180_000 };
const STATE = '.project-constructor/state.json';
const RULES = '.project-os/path-rules.json';
const OLD_WORKFLOW = '.github/workflows/project-constructor.yml';
let count = 0;

async function project() {
  const root = path.join(workspace, `p${count += 1}`);
  mkdirSync(root);
  const run = (command, args, extra) => {
    const { status, stderr, stdout } = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...env, ...extra }, windowsHide: true });
    return { out: `${stdout}${stderr}`, status };
  };
  const repo = {
    git: (...args) => assert.equal(run('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args]).status, 0),
    json: (file) => JSON.parse(repo.read(file)),
    read: (file) => (existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), 'utf8') : null),
    root,
    run,
    sync: (options) => runBootstrapOrSync({ command: 'sync', targetRoot: root, ...options }),
    write: (file, text) => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    },
  };
  repo.git('init', '-q', '-b', 'main');
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  return repo;
}

/** Cada archivo del proyecto, sin Git, sin lo instalado y sin el registro de operaciones. */
function files(repo, folder = '') {
  return Object.fromEntries(readdirSync(path.join(repo.root, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(folder, entry.name);
    if (/^(?:\.git|node_modules|\.project-constructor\/(?:opsx-)?transactions)$/.test(file)) return [];
    return entry.isDirectory() ? Object.entries(files(repo, file)) : [[file, readFileSync(path.join(repo.root, file), 'latin1')]];
  }));
}

test('un proyecto nuevo no pasa de 45 archivos ni de 175 KB', async () => {
  const seeded = Object.entries(files(await project()));
  const bytes = seeded.reduce((total, [, text]) => total + text.length, 0);
  // 1.0.0 sembraba 90 archivos y 472 KB. Si esto falla, di quién lee lo nuevo antes de subir el tope.
  assert.ok(seeded.length <= 45, `${seeded.length} archivos: ${seeded.map(([file]) => file).join(', ')}`);
  assert.ok(bytes <= 175_000, `${bytes} bytes`);
});

test('las reglas por ruta y las skills solo llegan cuando el proyecto escribe o activa una', async () => {
  const repo = await project();
  const surfaces = () => Object.keys(files(repo)).filter((file) => /\/(?:rules|instructions|skills)\//.test(file));
  assert.deepEqual(surfaces(), []);
  assert.deepEqual(repo.json(RULES).rules, []);
  assert.doesNotMatch(repo.read('AGENTS.md'), /path-rules/, 'no manda a leer una lista vacía');

  repo.write(RULES, JSON.stringify({ rules: [{ globs: ['src/pagos/**'], id: 'pagos', instructions: ['Los precios van en centavos.'] }], schemaVersion: '1.0.0' }));
  const skills = repo.json('.project-os/skills.json');
  skills.skills[0].enabled = true;
  repo.write('.project-os/skills.json', JSON.stringify(skills));
  await repo.sync();
  assert.deepEqual(surfaces().sort(), [
    '.agents/skills/project-os/SKILL.md', '.claude/rules/project-os-pagos.md', '.claude/skills/project-os/SKILL.md',
    '.cursor/rules/project-os-pagos.mdc', '.github/instructions/project-os-pagos.instructions.md',
  ]);
  assert.match(repo.read('.claude/skills/project-os/SKILL.md'), new RegExp(skills.skills[0].id));
  assert.match(repo.read('AGENTS.md'), /\n5\. Si eres Codex, OpenCode o Antigravity: [^\n]*path-rules\.json[^\n]*\n\n/);
});

test('el único workflow sembrado también revisa los archivos de PEOS, y un borrador puede tener un cambio a medias', TIMEOUT, async () => {
  const repo = await project();
  // Lo que deja `npm ci`: las dos herramientas instaladas, que aquí son las de este repositorio.
  for (const [name, home, bin] of [['create-project-engineering-os', packageRoot, 'bin/project-os.mjs'], ['@fission-ai/openspec', path.join(packageRoot, 'node_modules/@fission-ai/openspec'), 'bin/openspec.js']]) {
    const { version } = JSON.parse(readFileSync(path.join(home, 'package.json'), 'utf8'));
    repo.write(`node_modules/${name}/package.json`, JSON.stringify({ name, type: 'module', version }));
    repo.write(`node_modules/${name}/${bin}`, `import ${JSON.stringify(pathToFileURL(path.join(home, bin)))};\n`);
  }
  const [, ...init] = repo.json('package.json').scripts['openspec:init'].split(' ');
  for (const args of [init, ['.project-constructor/project-os.mjs', 'opsx-adapt']]) {
    const { out, status } = repo.run(process.execPath, args);
    assert.equal(status, 0, out);
  }
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'peos');

  assert.deepEqual(readdirSync(path.join(repo.root, '.github/workflows')), ['project-os-gate.yml']);
  const workflow = repo.read('.github/workflows/project-os-gate.yml');
  assert.equal(workflow.match(/runs-on:/g).length, 1);
  assert.doesNotMatch(workflow, /matrix:/);
  const body = workflow.match(/- name: Revisar PEOS\n {8}run: \|\n((?: {10}.*\n)+)/)[1].replace(/^ {10}/gm, '');
  const step = (closure) => repo.run(SHELL, ['-e', '-c', body], { CIERRE: closure });
  for (const closure of ['', '--cierre']) assert.equal(step(closure).status, 0, step(closure).out);

  repo.write('openspec/changes/mal/proposal.md', '## Why\nx\n\n## What Changes\n- x\n');
  repo.write('openspec/changes/mal/specs/avisos/spec.md', '## ADDED Requirements\n\n### Requirement: Avisar\nSin verbo.\n');
  assert.equal(step('').status, 0, 'un borrador');
  assert.notEqual(step('--cierre').status, 0, 'un PR listo');
  rmSync(path.join(repo.root, 'openspec/changes/mal'), { recursive: true });

  const intact = repo.read('AGENTS.md');
  repo.write('AGENTS.md', `${intact}mío\n`);
  assert.notEqual(step('').status, 0, 'un archivo de PEOS editado');
  repo.write('AGENTS.md', intact);
  assert.equal(step('').status, 0);
  cpSync(path.join(packageRoot, 'test/debt/fixtures/threshold-reached/.project-os/debt'), path.join(repo.root, '.project-os/debt'), { recursive: true });
  const debt = step('');
  assert.match(debt.out, /Plan pausado/);
  assert.notEqual(debt.status, 0, 'deuda por encima del límite');
});

const RETIRED = [
  OLD_WORKFLOW, '.github/PULL_REQUEST_TEMPLATE.md', '.github/ISSUE_TEMPLATE/config.yml', '.project-constructor/manifest.json',
  '.project-constructor/schema/state.schema.json', '.project-os/debt/schema/config.schema.json', 'docs/engineering/TOOLS_POLICY.md',
];
// Son del proyecto desde que se siembran, pero nadie las lee.
const UNREAD = ['.project-os/harness-capabilities.json', '.project-os/openspec-lock.json', '.project-os/openspec-ownership.md', '.project-os/tool-catalog.json'];

/** Un proyecto como lo dejó 1.0.0: con los archivos que esta versión retira, y sus reglas de ejemplo ya instaladas. */
async function former() {
  const repo = await project();
  repo.write(RULES, readFileSync(path.join(packageRoot, 'test/fixtures/seeds-1.0.0/path-rules.json'), 'utf8').replaceAll('\r\n', '\n'));
  await repo.sync();
  const state = repo.json(STATE);
  const seeded = { id: 'x', seeded: true, source: 'x' };
  for (const [owner, names] of [['constructor', RETIRED], ['project', [...UNREAD, '.project-os/readiness-policy.json']]]) {
    for (const file of names) {
      repo.write(file, 'como lo dejó PEOS\n');
      const hash = sha256(Buffer.from('como lo dejó PEOS\n'));
      state.files[file] = { ...seeded, hash, id: file, owner, sourceHash: hash };
    }
  }
  state.files[RULES] = { ...state.files[RULES], hash: sha256(Buffer.from(repo.read(RULES))) };
  repo.write(STATE, JSON.stringify(state));
  // Git pudo cambiar los fines de línea: sigue intacto.
  repo.write(OLD_WORKFLOW, 'como lo dejó PEOS\r\n');
  return repo;
}
const GOODBYE = /^\.github\/workflows\/project-constructor\.yml se borra: .*«Constructor advisory».*quítalo de los obligatorios y marca «Compuerta»\.$/;

test('upgrade se lleva lo retirado que nadie editó, avisa antes de quitar el workflow y rollback lo devuelve', TIMEOUT, async () => {
  const repo = await former();
  const before = files(repo);
  assert.equal(Object.keys(before).filter((file) => /project-os-(?:tests|universal)/.test(file)).length, 6);
  const check = await runUpgrade({ check: true, targetRoot: repo.root });
  assert.deepEqual(files(repo), before);
  assert.equal(check.notices.filter((notice) => GOODBYE.test(notice)).length, 1, check.notices.join('\n'));

  // Se corta a la mitad: al repetirlo termina y vuelve a avisar.
  await assert.rejects(runUpgrade({ apply: true, injectFailureAfter: 20, targetRoot: repo.root }), { code: 'INJECTED_FAILURE' });
  const applied = await runUpgrade({ apply: true, targetRoot: repo.root });
  assert.equal(applied.notices.filter((notice) => GOODBYE.test(notice)).length, 1);
  const now = files(repo);
  for (const file of [...RETIRED, ...UNREAD]) assert.equal(now[file], undefined, file);
  assert.deepEqual(Object.keys(now).filter((file) => /\/(?:rules|instructions)\//.test(file)), []);
  assert.deepEqual(repo.json(RULES).rules, []);
  assert.ok(now['.project-os/readiness-policy.json'], 'lo demás del proyecto se queda, aunque nadie lo editara');
  assert.equal((await runUpgrade({ check: true, targetRoot: repo.root })).status, 'IN_SYNC');
  assert.equal((await repo.sync({ check: true })).status, 'IN_SYNC');

  await runRollback({ targetRoot: repo.root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(files(repo), before);
});

test('upgrade deja lo retirado que la persona editó, desde ahora suyo, y no avisa de un workflow que sigue', TIMEOUT, async () => {
  const repo = await former();
  for (const file of [...RETIRED, ...UNREAD]) appendFileSync(path.join(repo.root, file), 'mío\n');
  const rules = repo.json(RULES);
  rules.rules[0].instructions.push('No toques src/legado.');
  repo.write(RULES, JSON.stringify(rules));
  const before = files(repo);
  const applied = await runUpgrade({ apply: true, targetRoot: repo.root });
  const now = files(repo);
  for (const file of [...RETIRED, ...UNREAD, RULES]) assert.equal(now[file], before[file], file);
  assert.match(now['.claude/rules/project-os-universal.md'], /No toques src\/legado\./);
  assert.deepEqual(applied.notices.filter((notice) => notice.includes(OLD_WORKFLOW)), []);
  for (const file of RETIRED) assert.equal(repo.json(STATE).files[file], undefined, `${file} ya no es de PEOS`);
  // Suyo de verdad: seguir editándolo o borrarlo no molesta.
  appendFileSync(path.join(repo.root, RETIRED[1]), 'más\n');
  rmSync(path.join(repo.root, RETIRED[2]));
  assert.equal((await repo.sync({ check: true })).status, 'IN_SYNC');
  for (const file of [RETIRED[1], RETIRED[2]]) writeFileSync(path.join(repo.root, file), before[file], 'latin1');
  await runRollback({ targetRoot: repo.root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(files(repo), before);
});

test('sync con una versión nueva avisa igual de que el workflow se va', TIMEOUT, async () => {
  const repo = await former();
  for (const options of [{ check: true }, {}]) {
    assert.equal((await repo.sync(options)).notices.filter((notice) => GOODBYE.test(notice)).length, 1);
  }
  assert.deepEqual((await repo.sync()).notices, []);
});
