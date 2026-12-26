import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { runBootstrapOrSync, runRollback, runUpgrade } from '../src/commands.mjs';
import { collectDoctorReport } from '../src/doctor.mjs';
import { sha256 } from '../src/hash.mjs';
import { runOpsxCheck } from '../src/opsx-check.mjs';
import { findMentions, SEARCH } from '../src/mentions.mjs';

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
const fixture = (file) => readFileSync(path.join(packageRoot, 'test/fixtures/seeds-1.0.0', file), 'utf8').replaceAll('\r\n', '\n');
const README = fixture('README.md.txt');
let count = 0;

function open(root) {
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
  return repo;
}

async function project() {
  const repo = open(path.join(workspace, `p${count += 1}`));
  mkdirSync(repo.root);
  repo.git('init', '-q', '-b', 'main');
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: repo.root });
  return repo;
}

/** Con lo que deja `npm ci`, que aquí es de este repositorio, y los comandos de OpenSpec. `step` es el paso «Revisar PEOS». */
async function installed(ignored = '') {
  const repo = await project();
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
  repo.write('.gitignore', `${repo.read('.gitignore')}${ignored}`);
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'peos');
  const body = repo.read('.github/workflows/project-os-gate.yml').match(/- name: Revisar PEOS\n {8}run: \|\n((?: {10}.*\n)+)/)[1].replace(/^ {10}/gm, '');
  return { repo, step: (closure, { run } = repo) => run(SHELL, ['-e', '-c', body], { CIERRE: closure }) };
}

/** Cada archivo del proyecto, sin Git, sin lo instalado y sin el registro de operaciones. */
function files(repo, folder = '') {
  return Object.fromEntries(readdirSync(path.join(repo.root, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(folder, entry.name);
    if (/^(?:\.git|node_modules|\.project-constructor\/(?:opsx-)?transactions)$/.test(file)) return [];
    if (entry.isSymbolicLink()) return [[file, 'enlace']];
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

test('ningún texto manda a una orden ni a una guía que el proyecto no tiene', async () => {
  const repo = await project();
  const { scripts } = repo.json('package.json');
  for (const folder of ['src', 'blueprint/core', 'docs/prompts']) {
    for (const file of readdirSync(path.join(packageRoot, folder), { recursive: true })) {
      if (!/\.(?:mjs|md|json|ya?ml)$/.test(file) || file.includes('retired')) continue;
      const text = readFileSync(path.join(packageRoot, folder, file), 'utf8');
      for (const [, name] of text.matchAll(/npm run ([a-z][\w:-]*)/g)) assert.ok(name in scripts, `${folder}/${file}: npm run ${name}`);
      // El router ya no existe: `upgrade` lo nombra para decir que el editado se puede borrar.
      for (const [guide] of text.matchAll(/docs\/engineering\/\w+\.md/g)) assert.ok((file === 'commands.mjs' && guide.endsWith('PROMPT_ROUTER_INICIO.md')) || repo.read(guide), `${folder}/${file}: ${guide}`);
    }
  }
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

test('una clave escrita en mcp.json detiene sync antes de copiarla a otros archivos, y una variable no', async () => {
  const repo = await project();
  const mcp = repo.json('.project-os/mcp.json');
  const servers = (server) => repo.write('.project-os/mcp.json', JSON.stringify({ ...mcp, servers: [{ id: 'pagos', ...server }] }));
  for (const server of [{ args: ['--token=abcd1234efgh'], command: 'npx' }, { url: 'https://mcp.example.test/?api_key=abcd1234efgh' }, { args: ['--header', 'authorization: bearer abcd1234efgh'], command: 'npx' }, { auth: { token: 'abcd1234efgh' }, command: 'npx' }, null]) {
    if (server) servers(server);
    else repo.write('.project-os/mcp.json', JSON.stringify({ ...mcp, optionalCatalog: [{ id: 'pagos', token: 'abcd1234efgh' }] }));
    const before = files(repo);
    for (const check of [true, false]) await assert.rejects(repo.sync({ check }), { code: 'PROJECT_OS_MCP_LITERAL_SECRET', message: server ? /^\.project-os\/mcp\.json (?!.*abcd).*servidor pagos/ : /^\.project-os\/mcp\.json (?!.*abcd)/ });
    assert.deepEqual(files(repo), before);
  }
  servers({ args: ['--token={env:CLAVE}', '--token=${env:CLAVE}', '--max-token=4000'], command: 'npx', env: { GITHUB_TOKEN: 'GITHUB_TOKEN' }, headers: { 'X-Api-Key': 'CLAVE' } });
  assert.equal((await repo.sync()).status, 'APPLIED');
});

test('el único workflow sembrado también revisa los archivos de PEOS, y un borrador puede tener un cambio a medias', TIMEOUT, async () => {
  const { repo, step } = await installed();
  assert.deepEqual(readdirSync(path.join(repo.root, '.github/workflows')), ['project-os-gate.yml']);
  const workflow = repo.read('.github/workflows/project-os-gate.yml');
  assert.equal(workflow.match(/runs-on:/g).length, 1);
  assert.doesNotMatch(workflow, /matrix:/);
  for (const closure of ['', '--cierre']) assert.equal(step(closure).status, 0, step(closure).out);

  repo.write('openspec/changes/mal/proposal.md', '## Why\nx\n\n## What Changes\n- x\n');
  repo.write('openspec/changes/mal/specs/avisos/spec.md', '## ADDED Requirements\n\n### Requirement: Avisar\nSin verbo.\n');
  assert.equal(step('').status, 0, 'un borrador');
  assert.notEqual(step('--cierre').status, 0, 'un PR listo');
  rmSync(path.join(repo.root, 'openspec/changes/mal'), { recursive: true });

  // Ni el calendario ni una variable que solo existe en el equipo detienen un PR ajeno.
  repo.write('.project-constructor/evidence/mcp-startup.json', JSON.stringify({ expiresAt: '2020-01-01T00:00:00.000Z', schemaVersion: '1.0.0', status: 'PASS' }));
  repo.write('.project-constructor/config.json', JSON.stringify({ ...repo.json('.project-constructor/config.json'), requiredEnvironmentVariables: ['PEOS_SOLO_EN_MI_EQUIPO'] }));
  await repo.sync();
  assert.equal(step('--cierre').status, 0, step('--cierre').out);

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

test('en un clon sin lo que .gitignore excluye, revisar lo dice en una línea y no falla, y sync lo crea', TIMEOUT, async () => {
  const { repo, step } = await installed('.claude/\n.cursor/\n');
  const clone = open(`${repo.root} clon`);
  repo.git('clone', '-q', '.', clone.root);
  cpSync(path.join(repo.root, 'node_modules'), path.join(clone.root, 'node_modules'), { recursive: true });
  assert.equal(clone.read('.claude/settings.json'), null);
  const { out, status } = step('--cierre', clone);
  assert.equal(status, 0, out);
  assert.equal(out.match(/^Falta un paso: tu \.gitignore excluye \.claude\/, \.cursor\/ y en esta copia faltan archivos de PEOS/gm).length, 1, out);
  assert.match(out, /^\[WARN\] opsx\.generated-files: Tu \.gitignore excluye \.claude\/commands\/opsx\/\*\.md, \.cursor/m);
  const doctor = JSON.parse(clone.run(process.execPath, ['.project-constructor/project-os.mjs', 'doctor', '--json']).out);
  assert.equal(doctor.results.find(({ id }) => id === 'harness.parity').status, 'PASS');

  // Solo se perdona lo que .gitignore excluye: lo demás que falte sigue fallando, y también lo excluido que alguien editó.
  rmSync(path.join(clone.root, 'CLAUDE.md'));
  assert.notEqual(step('', clone).status, 0);
  assert.equal((await clone.sync({ check: true })).plan.summary.creates, 1);
  await clone.sync();
  for (const file of ['CLAUDE.md', '.claude/settings.json']) assert.equal(clone.read(file), repo.read(file), file);
  assert.deepEqual((await clone.sync({ check: true })).notices, []);
  clone.write('.claude/settings.json', '{}\n');
  assert.equal((await clone.sync({ check: true })).status, 'DRIFT');
  rmSync(path.join(clone.root, '.github/prompts'), { recursive: true });
  const opsx = clone.run(process.execPath, ['.project-constructor/project-os.mjs', 'opsx-check']);
  assert.equal(opsx.status, 1);
  for (const id of ['generated-files', 'block\\.']) assert.match(opsx.out, new RegExp(`^\\[FAIL\\] opsx\\.${id}`, 'm'));
});

test('sea cual sea la carpeta sembrada que excluye .gitignore, una copia sin ella pasa y sync no cambia su registro', TIMEOUT, async () => {
  const { repo } = await installed();
  // Una semilla que PEOS ya no trae sigue en el registro del proyecto.
  const retired = { hash: sha256('viejo'), id: 'viejo', orphaned: true, owner: 'project', source: 'core/viejo', sourceHash: sha256('viejo') };
  repo.write('.agents/viejo.md', 'viejo');
  const before = repo.json(STATE);
  // Y uno que la persona editó conserva su registro, no el de la semilla.
  const edited = { ...before.files['.codex/hooks.json'], adopted: true, hash: sha256('{}') };
  repo.write('.codex/hooks.json', '{}');
  repo.write(STATE, `${JSON.stringify({ ...before, files: { ...before.files, '.agents/viejo.md': retired, '.codex/hooks.json': edited } }, null, 2)}\n`);
  const [ignore, state] = [repo.read('.gitignore'), repo.read(STATE)];
  // Todas las que siembra PEOS, menos la suya: sin ella no hay ni orden que correr ni registro que leer.
  const folders = new Set(Object.keys(JSON.parse(state).files).filter((file) => file.includes('/')).map((file) => file.split('/')[0]));
  folders.delete('.project-constructor');
  // Lo mismo que deja un clon: la carpeta no está ni en el disco ni en Git.
  const drop = (...names) => {
    repo.write('.gitignore', `${ignore}${names.map((name) => `/${name}/\n`).join('')}`);
    for (const name of names) rmSync(path.join(repo.root, name), { recursive: true });
    repo.git('add', '-A');
  };
  const failures = [];
  for (const folder of folders) {
    drop(folder);
    const { notices, status } = await repo.sync({ check: true });
    if (status !== 'IN_SYNC' || notices.length !== 1 || !notices[0].includes(`${folder}/`)) failures.push(`${folder}: ${status} ${notices}`);
    await repo.sync();
    if (repo.read(STATE) !== state) failures.push(`${folder}: sync cambió state.json`);
    repo.write('.agents/viejo.md', 'viejo');
    for (const file of Object.keys(JSON.parse(state).files)) if (repo.read(file) === null) failures.push(`sync no creó ${file}`);
  }
  assert.deepEqual(failures, []);

  drop(...folders);
  assert.equal((await runOpsxCheck({ targetRoot: repo.root })).exitCode, 0);
  const { results } = await collectDoctorReport({ target: repo.root });
  assert.deepEqual(results.filter((item) => item.status === 'FAIL').map(({ id }) => id), []);
  // Si Git no lo excluye, que falte sigue siendo un cambio.
  repo.write('.gitignore', ignore);
  assert.equal((await repo.sync({ check: true })).status, 'DRIFT');
  await assert.rejects(runOpsxCheck({ targetRoot: repo.root }), { code: 'JSON_READ_FAILED' });
  // Y si está, pero roto, tampoco se perdona.
  for (const file of ['.project-os/mcp.json', '.project-os/openspec-ownership.json']) repo.write(file, '{');
  repo.write('.gitignore', `${ignore}/.project-os/mcp.json\n/.project-os/openspec-ownership.json\n`);
  await assert.rejects(runOpsxCheck({ targetRoot: repo.root }), { code: /^JSON_/ });
  assert.deepEqual((await collectDoctorReport({ target: repo.root })).results.filter((item) => item.status === 'FAIL' && /^(?:ci|github|mcp)\./.test(item.id)).map(({ id }) => id).sort(), ['ci.configuration', 'mcp.configuration']);
});

test('si .gitignore excluye un ajuste de .project-os que cambiaste, sync se detiene en vez de quitárselo a los agentes', TIMEOUT, async () => {
  const repo = await project();
  repo.write('.project-os/mcp.json', JSON.stringify({ ...repo.json('.project-os/mcp.json'), servers: [{ id: 'mio', enabled: true, command: 'node', args: ['mio.mjs'] }] }));
  await repo.sync();
  const agents = repo.read('.mcp.json');
  assert.match(agents, /mio\.mjs/);
  repo.write('.gitignore', `${repo.read('.gitignore')}/.project-os/\n`);
  rmSync(path.join(repo.root, '.project-os'), { recursive: true });
  for (const check of [true, false]) await assert.rejects(repo.sync({ check }), { code: 'PROJECT_OS_SOURCE_EXCLUDED', message: /\.project-os\/mcp\.json/, remediation: /\.gitignore/ });
  assert.equal(repo.read('.mcp.json'), agents);
  // La semilla de otra versión, si nadie la editó, no cuenta como un cambio de la persona.
  const state = repo.json(STATE);
  Object.assign(state.files['.project-os/mcp.json'], { hash: sha256('vieja'), sourceHash: sha256('vieja') });
  repo.write(STATE, JSON.stringify(state));
  await assert.doesNotReject(repo.sync({ check: true }));
});

test('un archivo que la persona ya había retirado no vuelve porque .gitignore lo excluya', TIMEOUT, async () => {
  const repo = await project();
  rmSync(path.join(repo.root, '.codex/hooks.json'));
  await repo.sync();
  assert.equal(repo.json(STATE).files['.codex/hooks.json'].hash, null);
  repo.write('.gitignore', `${repo.read('.gitignore')}/.codex/\n`);
  assert.equal((await repo.sync({ check: true })).status, 'IN_SYNC');
  await repo.sync();
  assert.equal(repo.read('.codex/hooks.json'), null);
});

const RETIRED = [
  OLD_WORKFLOW, '.github/PULL_REQUEST_TEMPLATE.md', '.github/ISSUE_TEMPLATE/config.yml', '.project-constructor/manifest.json',
  '.project-constructor/schema/state.schema.json', '.project-os/debt/schema/config.schema.json', 'docs/engineering/TOOLS_POLICY.md',
];
// Son del proyecto desde que se siembran, pero nadie las lee.
const UNREAD = ['.project-os/harness-capabilities.json', '.project-os/openspec-lock.json', '.project-os/openspec-ownership.md', '.project-os/tool-catalog.json'];

/** Un proyecto como lo dejó 1.0.0: con los archivos que esta versión retira, y sus reglas de ejemplo ya instaladas. */
async function former(retired = RETIRED) {
  const repo = await project();
  repo.write(RULES, fixture('path-rules.json'));
  await repo.sync();
  const state = repo.json(STATE);
  const seeded = { id: 'x', seeded: true, source: 'x' };
  for (const [owner, names] of [['constructor', retired], ['project', [...UNREAD, '.project-os/readiness-policy.json']]]) {
    for (const file of names) {
      repo.write(file, 'como lo dejó PEOS\n');
      const hash = sha256(Buffer.from('como lo dejó PEOS\n'));
      state.files[file] = { ...seeded, hash, id: file, owner, sourceHash: hash };
    }
  }
  state.files[RULES] = { ...state.files[RULES], hash: sha256(Buffer.from(repo.read(RULES))) };
  repo.write('README.md', README);
  const readme = sha256(Buffer.from(README));
  state.files['README.md'] = { ...state.files['README.md'], hash: readme, sourceHash: readme };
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

test('upgrade renueva el README que nadie editó, y todos sus enlaces existen', TIMEOUT, async () => {
  const links = (repo) => [...repo.read('README.md').matchAll(/\]\((?!https:)([^)]+)\)/g)].map(([, file]) => file);
  // El de 0.1.x solo se diferencia en que no nombraba el router.
  for (const readme of [README, README.replace(/^.*PROMPT_ROUTER.*\n/m, '')]) {
    const repo = await former();
    repo.write('README.md', readme.replaceAll('\n', '\r\n'));
    assert.ok(links(repo).some((file) => repo.read(file) === null));
    await runUpgrade({ apply: true, targetRoot: repo.root });
    assert.deepEqual(links(repo).filter((file) => repo.read(file) === null), []);
  }
});

test('si las skills de dos agentes son la misma carpeta, upgrade las quita y rollback las devuelve', TIMEOUT, async () => {
  const skills = ['.agents/skills/project-os/SKILL.md', '.claude/skills/project-os/SKILL.md'];
  const repo = await former([...RETIRED, skills[0]]);
  symlinkSync(path.join(repo.root, '.agents/skills'), path.join(repo.root, '.claude/skills'), 'junction');
  const state = repo.json(STATE);
  state.files[skills[1]] = { ...state.files[skills[0]], id: skills[1] };
  repo.write(STATE, JSON.stringify(state));
  const before = files(repo);
  const applied = await runUpgrade({ apply: true, targetRoot: repo.root });
  for (const file of skills) assert.equal(repo.read(file), null, file);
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
  for (const file of [...RETIRED, ...UNREAD]) assert.equal(repo.json(STATE).files[file], undefined, `${file} ya no es de PEOS`);
  // Suyo de verdad: seguir editándolo o borrarlo no molesta.
  appendFileSync(path.join(repo.root, RETIRED[1]), 'más\n');
  rmSync(path.join(repo.root, RETIRED[2]));
  assert.equal((await repo.sync({ check: true })).status, 'IN_SYNC');
  for (const file of [RETIRED[1], RETIRED[2]]) writeFileSync(path.join(repo.root, file), before[file], 'latin1');
  await runRollback({ targetRoot: repo.root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(files(repo), before);
});

const STAYS = 'revisa cuando quieras lo que PEOS ya no usa y se queda porque algo tuyo lo nombra: ';
const reasonsOf = ({ plan }) => Object.fromEntries(plan.operations.filter(({ operation }) => operation === 'orphan-preserve').map(({ reason, target }) => [target, reason]));

test('upgrade deja lo que algo tuyo nombra, dice quién lo nombra y desde entonces es tuyo (P1)', TIMEOUT, async () => {
  const engineering = (name) => `docs/engineering/${name}`;
  const [schema, matrix, catalog, manifest] = ['.project-constructor/schema/state.schema.json', '.project-os/harness-capabilities.json', '.project-os/tool-catalog.json', '.project-constructor/manifest.json'];
  // Cada archivo tuyo lo nombra a su manera.
  const yours = {
    'docs/año nuevo.md': [engineering('RUNBOOK_BOOTSTRAP.md'), 'Mira [la guía](engineering/RUNBOOK_BOOTSTRAP.md#uso) y [otra](engineering/TOOLS_POLICY.md).\n'],
    'tools/ver.ps1': [engineering('TOOLS_POLICY.md'), 'type Docs\\Engineering\\tools_policy.md\r\n'],
    'tests/una-linea.mjs': [matrix, "read(path.join(root, '.project-os', 'harness-capabilities.json'));\n"],
    'tests/varias-lineas.mjs': [engineering('ROLLBACK.md'), "read(join(\n  'docs',\n  'engineering',\n  'ROLLBACK.md',\n));\n"],
    'tests/constante.mjs': [engineering('READINESS_GATES.md'), "const GUIAS = 'docs/engineering';\nread(`${GUIAS}/READINESS_GATES.md`);\n"],
    'tests/comun.mjs': [engineering('README.md'), "read(join('docs/engineering', 'README.md'));\n"],
    'salida/guardado.mjs': [engineering('COMPATIBILITY_MATRIX.md'), "read('docs/engineering/COMPATIBILITY_MATRIX.md');\n"],
    'tests/sin-guardar.mjs': [engineering('EVIDENCE_PROFILES.md'), "read('docs/engineering/EVIDENCE_PROFILES.md');\n"],
  };
  // La guía que se queda enlaza otras dos: se quedan también, o el enlace quedaría roto.
  const [linked, further] = [engineering('SOURCES_OF_TRUTH.md'), engineering('PROMPT_ROUTER_INICIO.md')];
  const repo = await former([...RETIRED.filter((file) => file !== engineering('TOOLS_POLICY.md')), ...Object.values(yours).map(([target]) => target).filter((file) => file !== matrix), linked, further, 'OPENCODE.md']);
  const state = repo.json(STATE);
  const retire = (file, text) => {
    repo.write(file, text);
    state.files[file] = { ...state.files[file], hash: sha256(Buffer.from(text)), sourceHash: sha256(Buffer.from(text)) };
  };
  retire(engineering('README.md'), '[fuentes](SOURCES_OF_TRUTH.md) y OPENCODE.md\n');
  retire(linked, '[inicio](PROMPT_ROUTER_INICIO.md)\n');
  // PEOS reescribe este, pero tu línea sigue.
  const { scripts, ...rest } = repo.json('package.json');
  repo.write('package.json', JSON.stringify({ ...rest, files: [schema], scripts }));
  repo.write('.project-os/instructions.md', `${repo.read('.project-os/instructions.md')}\nMira ${manifest} y ${catalog}.\n`);
  // Este también lo nombra, pero sigue como PEOS lo sembró: no es texto de la persona.
  const unnamed = RETIRED.find((file) => file.endsWith('config.schema.json'));
  state.files['docs/semilla.md'] = { ...state.files['.project-os/readiness-policy.json'], id: 'docs/semilla.md' };
  retire('docs/semilla.md', `${unnamed}\n`);
  repo.write('docs/semilla.md', `${unnamed}\r\n`);
  repo.write(STATE, JSON.stringify(state));
  // No lo nombran: otro archivo que se llama igual, uno que Git ignora, la historia ya archivada y los registros de PEOS.
  const common = RETIRED.find((file) => file.endsWith('/config.yml'));
  repo.write('otra/leer.md', `[x](${path.basename(unnamed)})\n`);
  repo.write('otra/leer.mjs', "read('config.yml');\n");
  repo.write('openspec/changes/archive/2026-01-01-viejo/proposal.md', `${unnamed}\n`);
  repo.write('.project-os/debt/assessments/viejo.json', `["${unnamed}"]\n`);
  repo.write('.gitignore', `${repo.read('.gitignore') ?? ''}\nsalida/\n`);
  repo.write('salida/registro.txt', `${unnamed}\n`);
  for (const [file, [, text]] of Object.entries(yours)) if (!file.includes('sin-guardar')) repo.write(file, text);
  repo.git('add', '-A');
  repo.git('add', '-f', 'salida/guardado.mjs'); // Está en una carpeta ignorada, pero guardado en Git.
  repo.git('commit', '-qm', 'antes');
  repo.write('tests/sin-guardar.mjs', yours['tests/sin-guardar.mjs'][1]);
  const before = files(repo);

  const stays = ({ notices }) => notices.filter((notice) => notice.startsWith(STAYS));
  const checked = await runUpgrade({ check: true, targetRoot: repo.root });
  const [notice] = stays(checked);
  assert.match(notice, /; y \d+ más\. Ahora es tuyo: bórralo si ya no te sirve\.$/);
  const expected = {
    ...Object.fromEntries(Object.entries(yours).map(([file, [target]]) => [target, `lo nombra ${file}`])),
    // Primero lo que puede dejar de funcionar.
    [engineering('TOOLS_POLICY.md')]: 'lo nombra tools/ver.ps1, docs/año nuevo.md',
    [schema]: 'lo nombra package.json',
    [manifest]: 'lo nombra .project-os/instructions.md',
    [catalog]: 'lo nombra .project-os/instructions.md',
    [linked]: `lo nombra ${engineering('README.md')}`,
    [further]: `lo nombra ${linked}`,
  };
  const reasons = reasonsOf(checked);
  assert.ok(!checked.notices.join().includes('OPENCODE.md'), 'lo nombra una guía de PEOS, no la persona');
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((file) => [file, reasons[file]])), expected);
  const applied = await runUpgrade({ apply: true, targetRoot: repo.root });
  assert.deepEqual(stays(applied), [notice]);
  const after = files(repo);
  for (const file of Object.keys(expected)) {
    assert.equal(after[file], before[file]);
    assert.equal(repo.json(STATE).files[file], undefined, `${file} ya no es de PEOS`);
  }
  for (const file of [unnamed, common]) assert.equal(existsSync(path.join(repo.root, file)), false, file);
  // La siguiente revisión tampoco pide borrar lo que se usa.
  for (const { notices } of [checked, applied, await runUpgrade({ check: true, targetRoot: repo.root })]) assert.ok(!notices.join().includes('ya nada lo lee'), notices.join('\n'));
  rmSync(path.join(repo.root, linked));
  assert.equal((await repo.sync({ check: true })).status, 'IN_SYNC');
  repo.write(linked, before[linked]);
  await runRollback({ targetRoot: repo.root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(files(repo), before);
});

test('una regla tuya que manda leer una guía la conserva, y si la búsqueda no termina no se borra nada (P1)', TIMEOUT, async (t) => {
  const guides = ['docs/engineering/README.md', 'docs/engineering/SOURCES_OF_TRUTH.md', 'docs/engineering/GUIA_MANUAL_USUARIO.md'];
  const repo = await former([...RETIRED, ...guides]);
  // PEOS las nombró en lo que sembró hasta 1.0.0, y la persona solo añadió una línea a cada archivo.
  const seeded = readFileSync(path.join(packageRoot, 'blueprint/core/project-os/retired/instructions-1.0.0.md'), 'utf8');
  const config = fixture('config.yaml');
  for (const guide of guides) assert.ok(`${seeded}${README}`.includes(guide), guide);
  assert.ok(config.includes(guides[0]));
  repo.write('.project-os/instructions.md', `${seeded}\n- Los precios van en pesos.\n`);
  repo.write('README.md', `${README}\nTienda de discos.\r\n`);
  repo.write('openspec/config.yaml', `${config}\n# mío\n`);
  repo.write(RULES, JSON.stringify({ rules: [{ globs: ['src/pagos/**'], id: 'pagos', instructions: ['Lee docs/engineering/TOOLS_POLICY.md antes.'] }], schemaVersion: repo.json(RULES).schemaVersion }));
  const checked = await runUpgrade({ check: true, targetRoot: repo.root });
  const ruled = reasonsOf(checked);
  // Se van, y dice qué líneas quedan nombrándolas.
  assert.match(checked.notices.join('\n'), /^Algo tuyo nombra lo que PEOS borra: .*docs\/engineering\/README\.md \(en openspec\/config\.yaml y 2 más\)/m);
  assert.match(ruled['docs/engineering/TOOLS_POLICY.md'], /^lo nombra .*path-rules\.json/);
  for (const file of [RETIRED[4], ...guides]) assert.equal(ruled[file], undefined, file);

  const { timeout } = SEARCH;
  t.after(() => { SEARCH.timeout = timeout; });
  SEARCH.timeout = 1;
  const slow = await runUpgrade({ check: true, targetRoot: repo.root });
  for (const file of RETIRED.slice(1)) assert.equal(reasonsOf(slow)[file], 'no se pudo saber si algo tuyo lo usa', file);
  assert.ok(slow.plan.operations.some(({ operation, target }) => target === OLD_WORKFLOW && operation === 'delete'));
  assert.equal(slow.notices.filter((notice) => notice.includes('tardó demasiado')).length, 1);
  assert.ok(!slow.notices.join().includes('ya nada lo lee'));
});

test('las instrucciones viejas y el workflow se van aunque algo tuyo los nombre, y dice cómo recuperarlos (P1)', TIMEOUT, async () => {
  const copy = 'OPENCODE.md';
  const repo = await former([...RETIRED, copy]);
  repo.write('leer.md', `${copy} y ${OLD_WORKFLOW}\n`);
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'antes');
  const warns = ({ notices }) => notices.filter((text) => text.startsWith('Algo tuyo nombra lo que PEOS borra: '));
  const checked = await runUpgrade({ check: true, targetRoot: repo.root });
  const [notice] = warns(checked);
  for (const file of [copy, OLD_WORKFLOW]) assert.ok(notice.includes(`${file} (en leer.md)`), notice);
  // Si se corta después de borrarlos, al repetir lo sigue diciendo.
  await assert.rejects(runUpgrade({ apply: true, injectFailureAfter: checked.plan.operations.filter(({ diff }) => diff).length - 1, targetRoot: repo.root }));
  for (const file of [copy, OLD_WORKFLOW]) assert.equal(existsSync(path.join(repo.root, file)), false, file);
  assert.deepEqual(warns(await runUpgrade({ apply: true, targetRoot: repo.root })), [notice]);
  for (const file of [copy, OLD_WORKFLOW]) assert.equal(existsSync(path.join(repo.root, file)), false, file);
  // Lo que dice que hagas funciona, y desde entonces es tuyo.
  const [, ...command] = notice.match(/ Para recuperarlo, en la carpeta del proyecto: `git (checkout HEAD -- \S+)`, o con HEAD~1 /)[1].split(' ');
  repo.git('checkout', ...command);
  assert.equal((await repo.sync({ check: true })).status, 'IN_SYNC');
});

test('con muchos archivos que lo nombran el aviso sigue siendo corto, y uno que no se puede leer no detiene nada', TIMEOUT, async () => {
  const repo = await former();
  for (let index = 0; index < 300; index += 1) repo.write(`docs/notas/${index}.md`, `${RETIRED.join('\n')}\n`);
  repo.write('.github/workflows/mio.yml', `# ${RETIRED[6]}\n`);
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'antes');
  const { notices } = await runUpgrade({ check: true, targetRoot: repo.root });
  const said = notices.filter((text) => text.startsWith(STAYS) || text.startsWith('Algo tuyo nombra'));
  assert.ok(said.length === 2 && said.every((text) => Buffer.byteLength(text) < 700), said.join('\n'));
  assert.ok(said.join().includes(`${RETIRED[6]} (en .github/workflows/mio.yml y 300 más)`), said.join('\n'));
  assert.equal(findMentions(path.join(workspace, 'no existe'), RETIRED).size, 0);
  // Un archivo que no cabe en memoria: no se puede saber.
  assert.equal(findMentions(repo.root, RETIRED, { contentOf: () => ({ toString() { throw new RangeError('enorme'); } }) }), null);
});

test('sync con una versión nueva avisa igual de que el workflow se va', TIMEOUT, async () => {
  const repo = await former();
  for (const options of [{ check: true }, {}]) {
    assert.equal((await repo.sync(options)).notices.filter((notice) => GOODBYE.test(notice)).length, 1);
  }
  assert.deepEqual((await repo.sync()).notices, []);
});
