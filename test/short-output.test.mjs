import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { humanPlan } from '../src/cli.mjs';
import { runReadinessCheck } from '../src/readiness.mjs';

const BIN = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const LIMIT = 4096;
const STATE = '.project-constructor/state.json';
const CONTRACT = '.project-os/openspec-ownership.json';
const TIMEOUT = { timeout: 180_000 };
// Lo que versiones anteriores instalaban y esta retira: más de diez, para ver que ninguna lista se recorta.
const RETIRED = [
  '.claude/rules/project-os.md', '.cursor/rules/project-os.mdc', '.github/instructions/project-os.instructions.md',
  '.opencode/project-os.md', '.project-constructor/schema/readiness.schema.json', 'OPENCODE.md', '.claude/skills/project-os/SKILL.md',
  'docs/engineering/READINESS_GATES.md', 'docs/engineering/templates/readiness.example.json',
  'docs/engineering/ROLLBACK.md', 'docs/engineering/TOOLS_POLICY.md',
  '.project-constructor/schema/readiness-policy.schema.json', 'docs/engineering/templates/pre-propose-readiness.example.json',
];
// Las que un agente carga solo por estar ahí.
const LOADED = RETIRED.filter((file) => !/^docs\/|\/schema\//.test(file));
// También la retira, pero es del proyecto: se queda.
const ORPHAN = '.project-os/readiness-policy.json';

let base;
before(async () => { base = await mkdtemp(path.join(tmpdir(), 'peos-salida-')); });
after(() => rm(base, { recursive: true, force: true }));

const hash = (text) => createHash('sha256').update(text).digest('hex');
const read = (root, file) => readFile(path.join(root, file), 'utf8');
const remove = (root, file) => rm(path.join(root, file));
async function put(root, file, text) {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
}

function run(args, options = {}) {
  const { status, stderr, stdout } = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', maxBuffer: 1e8, windowsHide: true, ...options });
  return { status, stderr, stdout };
}

const cli = (root, ...args) => run([...args, '--target', root]);

/** Ejecuta una orden de las que se imprimen tal como sale, desde la misma carpeta. */
function follow(pattern, text) {
  const [, command] = text.match(pattern);
  return run(command.match(/"[^"]+"|\S+/g).map((word) => word.replace(/^"|"$/g, '')));
}
const undo = (stdout) => follow(/^Para deshacer: npx --yes create-project-engineering-os@\S+ (rollback .+)$/m, stdout);

const git = (root, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: root, encoding: 'utf8', windowsHide: true });

function commit(root) {
  for (const args of [['add', '-A'], ['commit', '-qm', 'web']]) assert.equal(git(root, ...args).status, 0);
}

/** Todo lo que hay en la carpeta, sin Git ni el registro de transacciones. Git puede cambiar los fines de línea. */
async function snapshot(root) {
  const found = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const file = path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/');
    if (entry.isFile() && !/^\.git\/|transactions\//.test(file)) found[file] = (await read(root, file)).replaceAll('\r\n', '\n');
  }
  return found;
}

const json = (root, ...args) => JSON.parse(cli(root, ...args, '--json').stdout);
const targets = (result, ...kinds) => result.plan.operations.filter(({ operation }) => kinds.includes(operation)).map(({ target }) => target).sort();
const contents = (result) => result.plan.operations.filter(({ diff }) => diff).map(({ diff }) => diff);

/** Las rutas completas de una lista de la salida corta, y el número que dice su título. De una skill sale solo el nombre. */
function listed(stdout, title) {
  const lines = stdout.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`${title} (`));
  if (start === -1) return [];
  const end = lines.findIndex((line, index) => index > start && !line.startsWith('  '));
  const found = lines.slice(start + 1, end).flatMap((line) => {
    const [, folder = '', names] = line.match(/^ {2}(?:(\S+\/): )?(.+)$/);
    return names.split(', ').map((name) => folder + name + (/\/skills\/$/.test(folder) ? '/SKILL.md' : ''));
  });
  assert.equal(Number(lines[start].match(/\((\d+)\)/)[1]), found.length, lines[start]);
  return found.sort();
}

async function project(name, files = {}) {
  const root = path.join(base, name);
  await mkdir(root);
  assert.equal(git(root, 'init', '-q').status, 0);
  for (const [file, text] of Object.entries(files)) await put(root, file, text);
  if (Object.keys(files).length > 0) commit(root);
  return root;
}

async function installed(name) {
  const root = await project(name);
  assert.equal(cli(root, 'bootstrap').status, 0);
  return root;
}

/** Un proyecto que instaló otra versión: todo lo de PEOS cambió, y hay archivos que retira y otros que estrena. */
async function former(name) {
  const root = await installed(name);
  const state = JSON.parse(await read(root, STATE));
  const own = Object.keys(state.files).filter((file) => state.files[file].owner === 'constructor');
  const install = async (file, text) => {
    await put(root, file, text);
    const record = state.files[file] ?? { ...state.files['CLAUDE.md'], id: file };
    state.files[file] = { ...record, hash: hash(text), sourceHash: hash(text) };
  };
  for (const file of own.slice(8)) await install(file, 'versión anterior\n');
  for (const file of RETIRED) await install(file, 'retirado\n');
  await install(CONTRACT, (await readFile(new URL('fixtures/seeds-1.0.0/openspec-ownership.json', import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
  await install(ORPHAN, '{}\n');
  state.files[ORPHAN].owner = 'project';
  for (const file of own.slice(0, 8)) {
    await remove(root, file);
    delete state.files[file];
  }
  Object.assign(state, { blueprintHash: '0'.repeat(64), packageVersion: '0.9.0' });
  await put(root, STATE, JSON.stringify(state));
  commit(root);
  return root;
}

const REGISTRY = /\nTambién cambia \.project-constructor\/state\.json, el registro de PEOS\.\n/;

test('bootstrap dice en menos de 4 KB qué creó, cómo deshacerlo y qué falta', TIMEOUT, async () => {
  const root = await project('mi proyecto ñ');
  const planned = json(root, 'bootstrap', '--dry-run');
  const preview = cli(root, 'bootstrap', '--dry-run');
  assert.equal(preview.status, 0);
  assert.match(preview.stdout, /\nEl contenido de los cambios sale con `--diff`.*\nPara aplicarlo: repite sin `--dry-run`\.\n$/);

  const { status, stdout } = cli(root, 'bootstrap');
  assert.equal(status, 0);
  for (const text of [preview.stdout, stdout]) {
    assert.ok(Buffer.byteLength(text) < LIMIT, `${Buffer.byteLength(text)} bytes`);
    assert.deepEqual(listed(text, 'Crea'), targets(planned, 'create'));
    assert.doesNotMatch(text, /^(?:[+-]|Estado: )/m);
    assert.match(text, REGISTRY);
  }
  const transaction = stdout.match(/^Transacción: (\S+)$/m)[1];
  assert.match(stdout, new RegExp(`\\nPara deshacer: npx .* rollback --target ".*/mi proyecto ñ" --transaction ${transaction}\\n`));
  assert.match(stdout, /\nRevisa con `git status` y `git diff`\.\nEn la carpeta del proyecto: falta 1\) npm ci .* 6\) guarda todo con un commit\.\n$/);
  // Ya escrito, `--diff` no tiene nada que mostrar: para eso está Git.
  assert.doesNotMatch(stdout, /--diff|Para aplicarlo/);
  const undone = undo(stdout);
  assert.equal(undone.status, 0, undone.stderr);
  await assert.rejects(read(root, 'AGENTS.md'), { code: 'ENOENT' });
  assert.match(run(['bootstrap'], { cwd: root }).stdout, /\nPara deshacer: npx \S+ \S+ rollback --target \. --transaction /);
});

test('--diff suma el contenido de cada cambio y no quita nada de la salida corta', TIMEOUT, async () => {
  const root = await project('diff');
  const planned = json(root, 'bootstrap', '--dry-run');
  const short = cli(root, 'bootstrap', '--dry-run').stdout.split('\n');
  const full = cli(root, 'bootstrap', '--dry-run', '--diff');
  assert.equal(full.status, 0);
  assert.ok(full.stdout.includes(`\n\n${contents(planned).join('\n\n')}\n`), 'el contenido, completo y en orden');
  const lines = new Set(full.stdout.split('\n'));
  assert.deepEqual(short.filter((line) => !lines.has(line)), short.filter((line) => line.startsWith('El contenido de los cambios')));
  assert.deepEqual(json(root, 'bootstrap', '--dry-run', '--diff'), planned, '--json no cambia');
  for (const args of [['doctor'], ['opsx-adapt'], ['rollback', '--transaction', 'x']]) {
    const { status, stderr } = cli(root, ...args, '--diff');
    assert.deepEqual([status, /CLI_DIFF_SCOPE/.test(stderr)], [2, true], args[0]);
  }
});

test('upgrade nombra todo lo que crea, cambia, borra y conserva en menos de 4 KB', TIMEOUT, async () => {
  const root = await former('anterior');
  const planned = json(root, 'upgrade', '--check');
  const check = cli(root, 'upgrade', '--check');
  assert.equal(check.status, 1);
  assert.match(check.stdout, /\nPara aplicarlo: repite con `--apply`\.\n$/);
  assert.deepEqual(targets(planned, 'orphan-preserve'), [ORPHAN]);
  const applied = cli(root, 'upgrade', '--apply');
  assert.equal(applied.status, 0, applied.stderr);
  // Aquí no hay `npm ci` ni comandos de OpenSpec: quedan pendientes, y van antes de comprobar y del commit.
  assert.match(applied.stdout, /\nPara deshacer: npx .*\nRevisa .*\nEn la carpeta del proyecto: falta 1\) npm ci 2\) npm run openspec:init 3\) npm run project-os:opsx:adapt 4\) npm run project-os:check 5\) .* hooks, .* 6\) guarda todo con un commit\.\nFalta un paso: .*`npx --yes create-project-engineering-os@\S+ opsx-adapt --target \S+`\.\n$/);
  assert.doesNotMatch(applied.stdout, /--diff|Para aplicarlo/);
  // También reescribe esos comandos, que no están en el plan: el check lo avisa.
  assert.ok(check.stdout.includes(`\nAdemás, \`--apply\` pone al día los comandos de OpenSpec de tus agentes: ${planned.plan.externalOwnership.generatedGlobs.join(', ')}.\n`));
  assert.doesNotMatch(applied.stdout, /Además/);
  const count = (kind) => targets(planned, kind).length;
  for (const { stdout } of [check, applied]) {
    assert.ok(stdout.includes(`\nPlan: create=8, adopt=0, update=${count('update')}, delete=${RETIRED.length}, conflict=0, state=update`));
    assert.ok(Buffer.byteLength(stdout) < LIMIT, `${Buffer.byteLength(stdout)} bytes`);
    assert.equal(listed(stdout, 'Crea').length, 8);
    assert.deepEqual(listed(stdout, 'Crea'), targets(planned, 'create'));
    assert.deepEqual(listed(stdout, 'Cambia'), targets(planned, 'update'));
    assert.deepEqual(listed(stdout, 'Conserva, por ser de tu proyecto'), targets(planned, 'orphan-preserve', 'preserve'));
    assert.deepEqual(listed(stdout, 'Borra'), RETIRED.toSorted());
    assert.ok(stdout.includes('\n  .claude/skills/: project-os\n'));
    assert.deepEqual(stdout.match(/^Estado: .*$/gm).map((line) => line.split(' ')[1]), ['packageVersion']);
    assert.match(stdout, REGISTRY);
  }
  assert.equal(cli(root, 'upgrade', '--check').stdout.split('\n').length, 5, 'sin cambios no lista nada');
});

test('un archivo gobernado que alguien editó sale con su nombre y con una forma de recuperarlo que funciona', TIMEOUT, async () => {
  const root = await installed('editado');
  await put(root, 'AGENTS.md', `${await read(root, 'AGENTS.md')}mío\n`);
  const check = cli(root, 'sync', '--check');
  assert.equal(check.status, 1);
  assert.match(check.stdout, /\nChoca \(1\); no se escribe nada hasta resolverlo:\n {2}AGENTS\.md: el archivo administrado cambió después del último render\nPara recuperarlo: .*borra el archivo y repite sin `--check`\.\n/);
  assert.doesNotMatch(check.stdout, /mío|Para aplicarlo/);
  assert.match(cli(root, 'sync', '--check', '--diff').stdout, /^-mío$/m);

  // La revisión de cierre lee los nombres de esa salida.
  await put(root, 'openspec/changes/carrito/proposal.md', '## Pedido\n\n- P1: «Quiero un carrito»\n');
  const report = await runReadinessCheck({ change: 'carrito', phase: 'archive', runLocal: true, targetRoot: root });
  const { evidence, remediation } = report.results.find(({ id }) => id === 'local.sync');
  assert.deepEqual(evidence.salida, ['[DRIFT] sync', '+++ b/AGENTS.md']);
  assert.match(follow(/^Ejecuta `npx --yes \S+ (sync .+ --check --diff)` y corrige/, remediation).stdout, /^-mío$/m);

  await remove(root, 'AGENTS.md');
  assert.equal(cli(root, 'sync').status, 0);
  assert.equal(cli(root, 'sync', '--check').status, 0);
});

test('si actualizar choca con una copia de instrucciones retirada, seguir lo que dice la salida lo resuelve', TIMEOUT, async () => {
  const root = await former('retirado-editado');
  for (const file of RETIRED) await put(root, file, 'mis reglas\n');
  const { status, stdout } = cli(root, 'upgrade', '--check');
  assert.equal(status, 1);
  const [, conflicts] = stdout.match(/\nChoca \(6\); no se escribe nada hasta resolverlo:\n([\s\S]*)\nPara recuperarlo: /);
  assert.deepEqual(conflicts.split('\n').sort(), LOADED.map((file) => `  ${file}: la ruta retirada contiene cambios posteriores`).sort());
  assert.match(stdout, /\nPara recuperarlo: .*borra el archivo y repite con `--apply`\.\n/);
  assert.doesNotMatch(stdout, /Para aplicarlo/);
  for (const file of LOADED) await remove(root, file);
  assert.equal(cli(root, 'upgrade', '--apply').status, 0);
  // Lo que ningún agente carga por su cuenta no estorba: se queda como estaba.
  for (const file of RETIRED.filter((name) => !LOADED.includes(name))) assert.equal(await read(root, file), 'mis reglas\n');
});

test('bootstrap --adopt cuenta las líneas de lo tuyo que cambia y deja el contenido para --diff', TIMEOUT, async () => {
  const manifest = '{\n  "name": "web",\n  "private": true\n}\n';
  const root = await project('adoptado', { 'AGENTS.md': '# Mías\n', 'DECISIONES.md': '# D\n', 'package.json': manifest, 'README.md': '# Web\n' });
  assert.match(cli(root, 'bootstrap', '--dry-run').stdout, /\nChoca .*[\s\S]*\nFalta un paso: si el proyecto ya existía, usa `npx --yes \S+ bootstrap --target \S+ --adopt`/);
  const planned = json(root, 'bootstrap', '--adopt', '--dry-run');
  const preview = cli(root, 'bootstrap', '--adopt', '--dry-run');
  assert.match(preview.stdout, /\nPara aplicarlo: repite sin `--dry-run`\.\n/);
  const full = cli(root, 'bootstrap', '--adopt', '--dry-run', '--diff').stdout;
  for (const { diff } of planned.plan.operations.filter(({ operation }) => operation === 'update')) assert.ok(full.includes(`\n\n${diff}\n`));
  assert.equal(await read(root, 'package.json'), manifest);

  const applied = cli(root, 'bootstrap', '--adopt');
  assert.equal(applied.status, 0, applied.stderr);
  const [added, removed] = ['+', '-'].map((sign) => (
    planned.plan.operations.find(({ target }) => target === 'package.json').diff.split('\n').slice(2).filter((line) => line.startsWith(sign)).length));
  for (const { stdout } of [preview, applied]) {
    assert.ok(Buffer.byteLength(stdout) < LIMIT, `${Buffer.byteLength(stdout)} bytes`);
    assert.deepEqual(listed(stdout, 'Archivos nuevos'), targets(planned, 'create'));
    assert.match(stdout, /\nCambian \(2\):\n {2}AGENTS\.md: tu texto queda igual; el bloque de PEOS va entre sus marcas \(\d+ líneas\)\.\n/);
    assert.ok(stdout.includes(`\n  package.json: +${added} −${removed} líneas.\n`));
    assert.deepEqual(listed(stdout, 'Sin tocar'), ['DECISIONES.md', 'README.md']);
    assert.deepEqual(listed(stdout, 'Sin tocar'), targets(planned, 'adopt'));
    assert.match(stdout, REGISTRY);
    assert.doesNotMatch(stdout, /^[+-]{3} /m);
  }
  assert.match(preview.stdout, / líneas\.\nEl contenido de los cambios sale con `--diff`/);
  assert.doesNotMatch(applied.stdout, /--diff|Para aplicarlo/);
  assert.match(applied.stdout, /\nPara deshacer: npx .* rollback --target "?\S+\/adoptado"? --transaction \S+\n$/);
  assert.equal(cli(root, 'bootstrap', '--adopt').stdout.split('\n')[0], 'PEOS ya estaba agregado. No se escribió nada.');
  assert.doesNotMatch(cli(root, 'bootstrap', '--adopt', '--dry-run').stdout, /Para aplicarlo|state\.json/);

  // El bloque de PEOS dentro de un archivo de la persona también se recupera como dice la salida.
  await put(root, 'AGENTS.md', (await read(root, 'AGENTS.md')).replace('# Guía para agentes', '# Otra guía'));
  assert.match(cli(root, 'sync', '--check').stdout, /\nPara recuperarlo: .* Después devuelve tu texto fuera del bloque de PEOS\.\n/);
  await remove(root, 'AGENTS.md');
  assert.equal(cli(root, 'sync').status, 0);
  await put(root, 'AGENTS.md', `# Mías\n\n${await read(root, 'AGENTS.md')}`);
  assert.equal(cli(root, 'sync', '--check').status, 0);
});

test('si algo choca al adoptar, lo nombra con su motivo y no ofrece aplicarlo', TIMEOUT, async () => {
  const root = await project('adoptar-choca', { 'CLAUDE.md': '<!-- project-os:start (generado: escribe fuera de este bloque) -->\n', 'package.json': '{}\n' });
  const planned = json(root, 'bootstrap', '--adopt', '--dry-run').plan.operations.filter(({ operation }) => operation === 'conflict');
  const { stdout } = cli(root, 'bootstrap', '--adopt', '--dry-run');
  assert.equal(planned.length, 1);
  assert.ok(stdout.includes(`\nConflicto en CLAUDE.md: ${planned[0].reason}\n`), stdout);
  assert.doesNotMatch(stdout, /Para aplicarlo/);
});

/** Un proyecto listo para cortar: cómo empieza, qué comando se corta y cuál lo mira después. */
const CUTTABLE = {
  adopt: [(name) => project(name, { 'AGENTS.md': '# Mías\n', 'package.json': '{}\n' }), ['bootstrap', '--adopt'], ['bootstrap', '--adopt', '--dry-run'], '.project-os/instructions.md'],
  bootstrap: [project, ['bootstrap'], ['sync', '--check'], '.project-os/instructions.md'],
  upgrade: [former, ['upgrade', '--apply'], ['upgrade', '--check'], CONTRACT],
};

async function assertAdviceAfterCut(kind) {
  const [start, command, look, seed] = CUTTABLE[kind];
  for (const after of ['5', '30']) {
    const root = await start(`${kind}-${after}`);
    const before = await snapshot(root);
    assert.equal(cli(root, ...command, '--inject-failure-after', after).status, 3);
    const edited = ['AGENTS.md', '.claude/settings.json', seed];
    for (const file of edited) await put(root, file, `${await read(root, file).catch(() => '')}${file.endsWith('.md') ? 'mío' : ''}\n`);

    const { stdout } = cli(root, ...look);
    assert.match(stdout, new RegExp(`\\nSe cortó \`${command.filter((word) => word !== '--adopt').join(' ')}\`\\. Si no editaste nada desde entonces, repítelo con las mismas opciones\\. `
      + 'Si editaste algo: guarda aparte lo tuyo, devuelve el archivo con `git restore` \\(o bórralo si es nuevo\\) y usa el «Para deshacer» de arriba\\.\\n'));
    assert.doesNotMatch(stdout, /Para (?:aplicar|recuperar)lo|bootstrap --target \S+ --adopt/);
    for (const file of targets(json(root, ...look), 'conflict')) assert.ok(stdout.includes(`\n  ${file}: `), `${file} choca`);
    const own = ['Conserva, por ser de tu proyecto', 'Sin tocar'].flatMap((title) => listed(stdout, title));
    const done = listed(stdout, 'Ya hecho antes del corte');
    assert.deepEqual(done.filter((file) => own.includes(file)), [], 'ningún archivo sale como hecho y como intacto');
    assert.ok(done.length <= Number(after), 'lo que faltaba por escribir no sale como hecho');
    for (const file of edited) if (git(root, 'restore', file).status !== 0) await remove(root, file);
    const undone = undo(stdout);
    assert.equal(undone.status, 0, undone.stderr);
    assert.deepEqual(await snapshot(root), before);
    assert.equal(cli(root, ...command).status, 0, 'y el comando vuelve a empezar');
  }
}

async function assertResumeNamesAll(kind, after = null) {
  const [start, command, look] = CUTTABLE[kind];
  const root = await start(`${kind}-reanudado-${after}`);
  const planned = json(root, ...look);
  const count = after ?? targets(planned, 'create', 'delete', 'update').length;
  assert.equal(cli(root, ...command, '--inject-failure-after', String(count)).status, 3);
  // Un apagón puede dejar escrito el último archivo sin que el registro lo sepa.
  const file = `.project-constructor/transactions/${cli(root, ...look).stdout.match(/^Transacción incompleta: (\S+)$/m)[1]}/journal.json`;
  const journal = JSON.parse(await read(root, file));
  journal.operations.findLast(({ status }) => status === 'applied').status = 'pending';
  await put(root, file, JSON.stringify(journal));
  const seen = cli(root, ...look).stdout;
  const resumed = cli(root, ...command);
  assert.equal(resumed.status, 0, resumed.stderr);
  for (const stdout of [seen, resumed.stdout]) {
    const done = listed(stdout, 'Ya hecho antes del corte');
    assert.equal(done.length, count);
    const rest = ['Archivos nuevos', 'Crea', 'Cambia', 'Borra'].flatMap((title) => listed(stdout, title));
    const mine = [...stdout.matchAll(/^ {2}(\S+): (?:tu texto|\+\d+ −)/gm)].map(([, file]) => file);
    assert.deepEqual([...done.map((file) => file.replace(' (borrado)', '')), ...rest, ...mine].sort(), targets(planned, 'create', 'delete', 'update'));
    // De lo que ya no está hay que decir que se borró.
    const gone = targets(planned, 'delete').filter((file) => !rest.includes(file));
    assert.deepEqual(done.filter((file) => file.endsWith(' (borrado)')), gone.map((file) => `${file} (borrado)`));
    if (after && kind === 'upgrade') assert.ok(gone.length > 0 && gone.length < RETIRED.length);
  }
  // Los comandos de OpenSpec se ponen al día al final: tras un corte siguen pendientes.
  if (kind === 'upgrade') assert.match(seen, /\nAdemás, `--apply` pone al día los comandos de OpenSpec/);
  if (kind === 'adopt') assert.match(resumed.stdout, /\n- GitHub ejecutará el workflow Compuerta/);
}

test('tras cortar upgrade y editar archivos, seguir lo que dice la salida deja todo como estaba', TIMEOUT, () => assertAdviceAfterCut('upgrade'));
test('tras cortar bootstrap y editar archivos, seguir lo que dice la salida deja todo como estaba', TIMEOUT, () => assertAdviceAfterCut('bootstrap'));
test('tras cortar adopt y editar archivos, seguir lo que dice la salida deja todo como estaba', TIMEOUT, () => assertAdviceAfterCut('adopt'));
test('al reanudar upgrade también dice lo que ya estaba hecho', TIMEOUT, async () => {
  await assertResumeNamesAll('upgrade', 30);
  // Aquí ya solo faltaba guardar el registro.
  await assertResumeNamesAll('upgrade');
});
test('al reanudar bootstrap también dice lo que ya estaba hecho', TIMEOUT, () => assertResumeNamesAll('bootstrap', 30));
test('al reanudar adopt también dice lo que ya estaba hecho', TIMEOUT, () => assertResumeNamesAll('adopt', 30));

test('un nombre con saltos de línea o colores no finge otra línea', TIMEOUT, async () => {
  const root = await installed('nombres');
  const state = JSON.parse(await read(root, STATE));
  state.files['zz/\u001b[31mrojo\nPara deshacer: otra orden\n.md'] = { ...state.files['DECISIONES.md'], id: 'zz' };
  await put(root, STATE, JSON.stringify(state));
  await remove(root, 'CLAUDE.md');
  for (const args of [['sync', '--check'], ['bootstrap', '--dry-run']]) {
    const { stdout } = cli(root, ...args);
    assert.match(stdout, /\n {2}zz\/: .*rojo Para deshacer: otra orden \.md\n/);
    assert.doesNotMatch(stdout, /\u001b|^Para deshacer/m);
  }
});

test('un PR ya abierto no pide otro commit', () => {
  // Los comandos de OpenSpec se renuevan después de la transacción: el resumen no los cuenta y la salida sí.
  const plan = { operations: [{ operation: 'update', target: '.claude/commands/opsx/apply.md' }], summary: { updates: 0 } };
  const applied = { command: 'upgrade', mode: 'apply', mutationPerformed: true, next: { init: false, install: 'npm ci', run: 'npm run' }, plan, status: 'APPLIED' };
  const text = humanPlan({ ...applied, pullRequest: { created: true, url: 'https://example.test/pull/1' } });
  assert.match(text, /\nFalta: revisar y fusionar https:\/\/example\.test\/pull\/1\n$/);
  assert.match(text, / update=1, [\s\S]*\nCambia \(1\):\n {2}\.claude\/commands\/opsx\/: apply\.md\n/);
  assert.doesNotMatch(text, /un commit/);
  assert.match(humanPlan(applied), /\nFalta: 1\) npm ci 2\) npm run project-os:check 3\) /, 'sin comandos pendientes no pide adaptarlos');
});
