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
import { resolveMode } from '../src/debt/index.mjs';
import { sha256 } from '../src/hash.mjs';

const SEEDED = 'como lo dejó PEOS\n';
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

/** Un proyecto como lo dejó 1.0.0: con lo que ya no se siembra puesto y anotado, y los scripts que lo llamaban. */
async function project(t) {
  const root = folder(t);
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  const [state, manifest] = [STATE, 'package.json'].map((file) => JSON.parse(read(root, file)));
  rmSync(path.join(root, STORIES));
  delete state.files[STORIES];
  const hash = sha256(Buffer.from(SEEDED));
  for (const file of GONE) {
    put(root, file, SEEDED);
    state.files[file] = { hash, id: file, owner: file.startsWith('.project-os/') ? 'project' : 'constructor', seeded: true, source: 'x', sourceHash: hash };
  }
  manifest.scripts['project-os:github-plan'] = 'project-os github-plan --target .';
  put(root, 'package.json', `${JSON.stringify(manifest, null, 2)}\n`);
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
  // Con esto nace un repositorio, y lo oculto es de las herramientas: todavía no empezó.
  for (const file of ['LICENSE', '.gitattributes', '.claude/settings.local.json']) put(root, file, '{}\n');
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  const start = read(root, 'AGENTS.md').split('## Flujo')[0];
  const lines = start.split('\n').filter((line) => line.includes(STORIES));
  assert.equal(lines.length, 1);
  for (const says of [/solo hay archivos de PEOS/, /antes de programar/, /propón dos o tres/]) assert.match(lines[0], says);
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
  for (const says of [/dos o tres/, /nunca las diez/i, /con sus palabras/, /para quién/, /para qué/, /pregunta/i, /DECISIONES\.md/, /No abras un cambio/, /## Pedido/, /escenario/, /prueba/]) assert.match(guide, says);

  // Es del proyecto: quien la borra o la reescribe no la ve volver.
  rmSync(path.join(root, STORIES));
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  assert.doesNotMatch(read(root, 'AGENTS.md'), /historias\.md/);
  assert.equal(STORIES in JSON.parse(read(root, STATE)).files, false);
  assert.equal((await runBootstrapOrSync({ check: true, command: 'sync', targetRoot: root })).plan.hasDrift, false);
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

  // Lo mismo si la persona dio su permiso solo para el `package.json` que ya tenía.
  const consented = folder(t);
  put(consented, 'package.json', '{\n  "name": "mi-web",\n  "private": true\n}\n');
  await runBootstrapOrSync({
    adoptProjectSeeds: [{ hash: sha256(readFileSync(path.join(consented, 'package.json'))), target: 'package.json' }],
    command: 'bootstrap', targetRoot: consented,
  });

  // Ni si ya había algo suyo, aunque no use `--adopt`.
  const started = await Promise.all(['index.html', 'main.py', 'docs/plan.md'].map(async (file) => {
    const root = folder(t);
    put(root, file, 'mío\n');
    await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
    return root;
  }));

  const upgraded = await project(t);
  await runUpgrade({ apply: true, targetRoot: upgraded });
  for (const root of [adopted, consented, ...started, upgraded]) {
    assert.equal(existsSync(path.join(root, STORIES)), false);
    // Y nada de lo que sí recibe manda a leer un archivo que no tiene.
    assert.deepEqual(Object.entries(snapshot(root)).filter(([, text]) => text.includes('historias.md')).map(([file]) => file), []);
    assert.equal((await runBootstrapOrSync({ check: true, command: 'sync', targetRoot: root })).plan.hasDrift, false);
  }
});

test('al actualizar se va lo que nadie tocó y rollback lo devuelve byte a byte (P1)', async (t) => {
  const root = await project(t);
  put(root, CATALOG, SEEDED.replace('\n', '\r\n'));
  put(root, 'package.json', read(root, 'package.json').replace('project-os github-plan', 'npm test'));
  const before = snapshot(root);
  const result = await runUpgrade({ apply: true, targetRoot: root });
  const after = snapshot(root);
  assert.deepEqual(Object.keys(before).filter((file) => !(file in after)).sort(), GONE);
  assert.deepEqual(GONE.filter((file) => file in JSON.parse(read(root, STATE)).files), []);
  assert.deepEqual(result.notices, []);
  await runRollback({ targetRoot: root, transactionId: result.transaction.transactionId });
  assert.deepEqual(snapshot(root), before);
});

test('quien apagó el envío de deuda borrando el tablero lo sigue teniendo apagado al actualizar (P1)', async (t) => {
  const mode = (root) => resolveMode({ github: { mode: 'auto', projectManifest: BOARD } }, root);
  const kept = await project(t);
  await runUpgrade({ apply: true, targetRoot: kept });
  assert.equal(existsSync(path.join(kept, BOARD)), false);
  assert.equal(mode(kept), 'required');
  for (const noted of [false, true]) {
    const root = await project(t);
    rmSync(path.join(root, BOARD));
    if (noted) {
      const state = JSON.parse(read(root, STATE));
      state.files[BOARD].hash = null;
      put(root, STATE, JSON.stringify(state));
    }
    assert.equal(mode(root), 'off');
    await runUpgrade({ apply: true, targetRoot: root });
    await runBootstrapOrSync({ command: 'sync', targetRoot: root });
    assert.equal(mode(root), 'off');
    assert.equal((await runBootstrapOrSync({ check: true, command: 'sync', targetRoot: root })).plan.hasDrift, false);
  }
  const fresh = folder(t);
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: fresh });
  assert.equal(mode(fresh), 'required');
});

test('al actualizar se queda lo que la persona editó o creó, y una línea dice qué sobra (P1)', async (t) => {
  const root = await project(t);
  const own = ['.project-os/onboarding-answers.json', '.project-os/onboarding-state.json', '.project-os/tracker-request.json'];
  for (const file of [...GONE, ...own]) put(root, file, '{"mio":true}\n');
  // Se parecen, pero no llaman a un comando retirado.
  const manifest = JSON.parse(read(root, 'package.json'));
  Object.assign(manifest.scripts, { mio: 'node .project-constructor/project-os.mjs tracker plan', otro: 'mi-tracker freshness', suyo: 'project-os status' });
  put(root, 'package.json', JSON.stringify(manifest));
  const line = `quita de package.json project-os:github-plan y mio: PEOS retiró lo que llaman; si quieres, borra ${ISSUES}, ${own[0]}, ${own[1]}, ${CATALOG}, ${own[2]}, ${ROUTER}: ya nada lo lee, y PEOS no borra lo tuyo.`;
  const before = snapshot(root);
  assert.deepEqual((await runUpgrade({ check: true, targetRoot: root })).notices, [line]);
  assert.deepEqual((await runUpgrade({ apply: true, targetRoot: root })).notices.filter((notice) => notice === line), [line]);
  const after = snapshot(root);
  for (const file of [...GONE, ...own]) assert.equal(after[file], before[file], file);
  // Es solo de `upgrade`: el control de cada día no repite lo que la persona decidió dejar.
  assert.deepEqual((await runBootstrapOrSync({ check: true, command: 'sync', targetRoot: root })).notices, []);
});
