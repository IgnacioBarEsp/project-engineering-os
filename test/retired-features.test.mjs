import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import * as api from '../src/index.mjs';
import { HELP } from '../src/cli.mjs';
import { runBootstrapOrSync, runRollback, runUpgrade } from '../src/commands.mjs';
import { sha256 } from '../src/hash.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(packageRoot, 'bin/project-os.mjs');
const COMMANDS = ['freshness', 'github-plan', 'onboarding-plan', 'tool-catalog', 'tracker'];
const CATALOG = '.project-os/tool-catalog.json';
const BOARD = '.project-os/github/product-os.json';
const ISSUES = '.project-os/github/discovery-issues.json';
const STORIES = '.project-os/historias.md';
const ROUTER = 'docs/engineering/PROMPT_ROUTER_INICIO.md';
const STATE = '.project-constructor/state.json';
const GONE = [BOARD, CATALOG, ISSUES, ROUTER, '.github/ISSUE_TEMPLATE/discovery.yml', '.github/ISSUE_TEMPLATE/epic.yml'].sort();
const published = (name) => readFileSync(path.join(packageRoot, 'test/fixtures/seeds-1.0.0', name), 'utf8').replaceAll('\r\n', '\n');
const former = published('tool-catalog.json');

const read = (root, file) => readFileSync(path.join(root, file), 'utf8');
function put(root, file, text) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}
const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', windowsHide: true });

/** Todo el proyecto, byte a byte, menos Git y los registros de transacciones, que Git no guarda. */
const snapshot = (root, folder = '') => Object.assign({}, ...readdirSync(path.join(root, folder), { withFileTypes: true }).map((entry) => {
  const file = path.posix.join(folder, entry.name);
  if (/^(?:\.git|\.project-constructor\/(?:opsx-)?transactions)$/.test(file)) return {};
  return entry.isDirectory() ? snapshot(root, file) : { [file]: readFileSync(path.join(root, file), 'latin1') };
}));

function folder(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'peos retirado-'));
  t.after(() => rmSync(root, { force: true, maxRetries: 3, recursive: true }));
  execFileSync('git', ['init', '-q', root], { windowsHide: true });
  return root;
}

/** Un proyecto como lo dejó 1.0.0: con lo que ya no se siembra puesto y anotado en el registro. */
async function project(t, { adopted = false, board = published('product-os.json'), catalog = former, issues = published('discovery-issues.json') } = {}) {
  const root = folder(t);
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  const state = JSON.parse(read(root, STATE));
  const router = '# PROMPT_ROUTER_INICIO\n\nClasifica el proyecto.\n';
  rmSync(path.join(root, STORIES));
  delete state.files[STORIES];
  const record = (id, owner, text, extra) => ({ hash: sha256(Buffer.from(text)), id, owner, source: `core/${id}`, sourceHash: sha256(Buffer.from(text)), ...extra });
  for (const [file, id, text] of [[CATALOG, 'tool-catalog', catalog], [BOARD, 'product-os', board], [ISSUES, 'discovery-issues', issues]]) {
    put(root, file, text);
    state.files[file] = record(id, 'project', text, adopted ? { adopted: true, seeded: false } : { seeded: true });
  }
  for (const [file, text] of [[ROUTER, router], ...['discovery', 'epic'].map((name) => [`.github/ISSUE_TEMPLATE/${name}.yml`, `name: ${name}\n`])]) {
    put(root, file, text);
    state.files[file] = record(file.replace(/\W+/g, '-'), 'constructor', text);
  }
  put(root, STATE, `${JSON.stringify(state, null, 2)}\n`);
  return root;
}

test('cada comando retirado dice que ya no existe, desde qué versión y qué usar (P1)', () => {
  const uses = {
    freshness: /doctor/, 'github-plan': /gh/, 'onboarding-plan': /agente/, 'tool-catalog': /DECISIONES\.md/, tracker: /tablero/,
  };
  for (const command of COMMANDS) {
    const { status, stderr, stdout } = cli(command, '--target', '.');
    assert.equal(status, 2, command);
    assert.equal(stdout, '', command);
    assert.match(stderr, new RegExp(`CLI_COMMAND_RETIRED: .*${command}.* ya no existe.*1\\.1\\.0`), command);
    assert.match(stderr.match(/^Recuperación: (.+)$/m)[1], uses[command], command);
    assert.doesNotMatch(stderr, /desconocid|requiere un valor/i, command);
  }
  // Quien lo tiene en un script lo llama con sus opciones viejas, y quien no lo conoce pide la ayuda.
  for (const args of [
    ['onboarding-plan', '--answers', 'a.json', '--state', 'b.json'], ['tool-catalog', 'evaluate', '--candidate', 'x.json'],
    ['tracker', 'apply', '--approve', 'x'], ['github-plan', '--help'], ['--target', '.', 'freshness'],
  ]) assert.match(cli(...args).stderr, /CLI_COMMAND_RETIRED/, args.join(' '));

  const error = JSON.parse(cli('github-plan', '--json').stderr);
  assert.deepEqual([error.code, error.status], ['CLI_COMMAND_RETIRED', 'FAIL']);
  assert.match(error.remediation, /gh/);
  // Lo que nunca existió sigue siendo desconocido, también si se llama como algo de JavaScript.
  for (const command of ['nada', 'constructor', 'toString']) assert.match(cli(command).stderr, /CLI_COMMAND_UNKNOWN/, command);
});

test('de lo retirado no quedan código, ayuda, exports ni archivos sembrados (P1)', async (t) => {
  const gone = /onboarding|tracker|github-?plan|tool-?catalog|freshness|PROMPT_ROUTER/i;
  assert.deepEqual(HELP.split('\n').filter((line) => gone.test(line)), []);
  assert.deepEqual(Object.keys(api).filter((name) => gone.test(name)), []);
  const files = (folderName) => readdirSync(path.join(packageRoot, folderName), { recursive: true }).map((file) => path.posix.join(folderName, file.replaceAll('\\', '/')));
  assert.deepEqual(['src', 'schema', 'docs', 'scripts', 'blueprint'].flatMap(files).filter((file) => gone.test(file)), []);

  const root = folder(t);
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  const seeded = Object.entries(snapshot(root)).filter(([file]) => file !== STATE);
  assert.ok(seeded.length > 30);
  assert.deepEqual(seeded.filter(([file, text]) => gone.test(file) || /onboarding-(?:plan|state)|github-plan|tool-catalog|PROMPT_ROUTER/.test(text)).map(([file]) => file), []);
});

test('en un proyecto nuevo AGENTS.md lleva a las historias y dice qué hacer con ellas (P2)', async (t) => {
  const root = folder(t);
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  const start = read(root, 'AGENTS.md').split('## Flujo')[0];
  const lines = start.split('\n').filter((line) => line.includes(STORIES));
  assert.equal(lines.length, 1);
  for (const says of [/solo hay archivos de PEOS/, /antes de programar/, /dos o tres/, /palabras de la persona/, /pregunta/, /DECISIONES\.md/, /flujo/]) assert.match(lines[0], says);
  for (const [, link] of start.matchAll(/\]\(([^)#]+)\)/g)) assert.ok(existsSync(path.join(root, link)), link);
  assert.deepEqual(Object.keys(snapshot(root)).filter((file) => /\.project-os\/github|ISSUE_TEMPLATE\/(?!change|config)/.test(file)), []);
  assert.equal(existsSync(path.join(root, '.github/ISSUE_TEMPLATE/change.yml')), true);
});

test('las diez historias se leen, dicen cómo se sabrá que quedaron bien y en qué terminan (P2)', async (t) => {
  const root = folder(t);
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  const [guide, ...stories] = read(root, STORIES).split(/^### /m);
  // Las diez de siempre, en su orden.
  assert.deepEqual(stories.map((story) => story.split('\n')[0]), [
    '1. Qué problema resuelve y a quién', '2. Qué entra en la primera versión', '3. Qué datos de personas guarda',
    '4. Cómo se usa, paso a paso', '5. Con qué se construye', '6. Cómo se llama cada cosa', '7. Qué no puede fallar',
    '8. Dónde se publica y cuánto cuesta', '9. En qué orden se hace', '10. La primera parte que ya sirve',
  ]);
  for (const story of stories) {
    assert.match(story, /^Como .+, quiero .+, para .+\.$/m, story);
    assert.ok(story.match(/^- .+$/gm).length >= 2, story);
    assert.match(story, /^Termina en: (?:una decisión|algo construido)\b/m, story);
    assert.doesNotMatch(story, /stack|backlog|blueprint|gate|owner|ADR|DDD|lock-in|baseline|runbook|stakeholder/i, story);
  }
  assert.equal(stories.filter((story) => /^Termina en: algo construido/m.test(story)).length, 1);
  for (const says of [/dos o tres/, /nunca las diez/i, /para quién/, /para qué/, /pregunta/i, /DECISIONES\.md/, /No abras un cambio/, /## Pedido/, /escenario/, /prueba/]) assert.match(guide, says);

  // Es del proyecto: quien la borra o la reescribe no la ve volver.
  rmSync(path.join(root, STORIES));
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  await runUpgrade({ apply: true, targetRoot: root });
  assert.equal(existsSync(path.join(root, STORIES)), false);
});

test('las historias no aparecen al adoptar un proyecto con código ni al actualizar (P2)', async (t) => {
  const adopted = folder(t);
  put(adopted, 'package.json', '{\n  "name": "mi-web",\n  "private": true\n}\n');
  put(adopted, 'src/index.js', 'export const listo = true;\n');
  execFileSync('git', ['-C', adopted, 'add', '.'], { windowsHide: true });
  execFileSync('git', ['-C', adopted, '-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'inicio'], { windowsHide: true });
  await runBootstrapOrSync({ adopt: true, command: 'bootstrap', targetRoot: adopted });
  assert.equal(existsSync(path.join(adopted, 'AGENTS.md')), true);
  assert.equal(existsSync(path.join(adopted, STORIES)), false);
  assert.equal(JSON.parse(read(adopted, STATE)).files[STORIES], undefined);

  const root = await project(t);
  await runUpgrade({ apply: true, targetRoot: root });
  assert.equal(existsSync(path.join(root, STORIES)), false);
  assert.equal((await runBootstrapOrSync({ check: true, command: 'sync', targetRoot: root })).plan.hasDrift, false);
});

test('al actualizar se va lo que nadie tocó y rollback lo devuelve byte a byte (P1)', async (t) => {
  for (const newline of ['\n', '\r\n']) {
    const crlf = (name) => published(name).replaceAll('\n', newline);
    const root = await project(t, { board: crlf('product-os.json'), catalog: crlf('tool-catalog.json'), issues: crlf('discovery-issues.json') });
    put(root, '.project-os/onboarding-state.json', '{"route":"beginner"}\n');
    put(root, '.project-os/tracker.json', '{"provider":"jira"}\n');
    const before = snapshot(root);

    const result = await runUpgrade({ apply: true, targetRoot: root });
    const after = snapshot(root);
    assert.deepEqual(Object.keys(before).filter((file) => !(file in after)).sort(), GONE);
    for (const file of ['.project-os/onboarding-state.json', '.project-os/tracker.json']) assert.equal(after[file], before[file], file);
    for (const file of GONE) assert.equal(JSON.parse(read(root, STATE)).files[file], undefined, file);

    await runRollback({ targetRoot: root, transactionId: result.transaction.transactionId });
    assert.deepEqual(snapshot(root), before);
  }
});

test('al actualizar se queda lo que la persona editó o ya tenía (P1)', async (t) => {
  const mine = (name) => published(name).replace('"schemaVersion"', '"mia": 1,\n  "schemaVersion"');
  for (const options of [
    { board: mine('product-os.json'), catalog: mine('tool-catalog.json'), issues: mine('discovery-issues.json') },
    { board: '{"mio":true}\n', catalog: '{"mio":true}\n', issues: '{"mio":true}\n' }, { adopted: true },
  ]) {
    const root = await project(t, options);
    const kept = () => [BOARD, CATALOG, ISSUES].map((file) => read(root, file));
    const before = kept();
    const result = await runUpgrade({ apply: true, targetRoot: root });
    assert.deepEqual(kept(), before);
    assert.equal(existsSync(path.join(root, ROUTER)), false);
    // Volver a actualizar tampoco lo borra.
    await runUpgrade({ apply: true, targetRoot: root });
    assert.deepEqual(kept(), before);
    assert.ok(result.transaction.transactionId);
  }

  const root = await project(t);
  put(root, ROUTER, `${read(root, ROUTER)}\nMi nota.\n`);
  const before = snapshot(root);
  await assert.rejects(runUpgrade({ apply: true, targetRoot: root }), { code: 'PLAN_CONFLICT' });
  assert.deepEqual(snapshot(root), before);
});

test('si se corta mientras borra, repetir termina y rollback lo devuelve (P1)', async (t) => {
  for (const cut of [1, 2, 3]) {
    const root = await project(t);
    const before = snapshot(root);
    await assert.rejects(runUpgrade({ apply: true, injectFailureAfter: cut, targetRoot: root }));
    const result = await runUpgrade({ apply: true, targetRoot: root });
    for (const file of GONE) assert.equal(existsSync(path.join(root, file)) || file in JSON.parse(read(root, STATE)).files, false, `${file}, corte ${cut}`);
    await runRollback({ targetRoot: root, transactionId: result.transaction.transactionId });
    assert.deepEqual(snapshot(root), before, `corte ${cut}`);
  }
});
