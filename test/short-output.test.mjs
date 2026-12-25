import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { humanPlan } from '../src/cli.mjs';
import { runReadinessCheck } from '../src/readiness.mjs';

const BIN = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const LIMIT = 4096;
const STATE = '.project-constructor/state.json';
const TIMEOUT = { timeout: 180_000 };
// Lo que 1.0.0 instalaba y esta versión retira.
const RETIRED = [
  '.claude/rules/project-os.md', '.cursor/rules/project-os.mdc', '.github/instructions/project-os.instructions.md',
  '.opencode/project-os.md', '.project-constructor/schema/readiness.schema.json', 'OPENCODE.md',
  'docs/engineering/READINESS_GATES.md', 'docs/engineering/templates/readiness.example.json',
];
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

function cli(root, ...args) {
  const { status, stderr, stdout } = spawnSync(process.execPath, [BIN, ...args, '--target', root], { encoding: 'utf8', maxBuffer: 1e8, windowsHide: true });
  return { status, stderr, stdout };
}

const json = (root, ...args) => JSON.parse(cli(root, ...args, '--json').stdout);
const targets = (result, ...kinds) => result.plan.operations.filter(({ operation }) => kinds.includes(operation)).map(({ target }) => target).sort();
const contents = (result) => result.plan.operations.filter(({ diff }) => diff).map(({ diff }) => diff);

/** Las rutas completas de una lista de la salida corta, y el número que dice su título. */
function listed(stdout, title) {
  const lines = stdout.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`${title} (`));
  if (start === -1) return [];
  const end = lines.findIndex((line, index) => index > start && !line.startsWith('  '));
  const found = lines.slice(start + 1, end).flatMap((line) => {
    const [, folder = '', names] = line.match(/^ {2}(?:(\S+\/): )?(.+)$/);
    return names.split(', ').map((name) => folder + name);
  });
  assert.equal(Number(lines[start].match(/\((\d+)\)/)[1]), found.length, lines[start]);
  return found.sort();
}

async function project(name, files = {}) {
  const root = path.join(base, name);
  await mkdir(root);
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: root, windowsHide: true }).status, 0);
  git('init', '-q');
  for (const [file, text] of Object.entries(files)) await put(root, file, text);
  if (Object.keys(files).length > 0) {
    git('add', '-A');
    git('commit', '-qm', 'web');
  }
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
    state.files[file] = { ...state.files['CLAUDE.md'], hash: hash(text), id: file, sourceHash: hash(text) };
  };
  for (const file of own.slice(8)) await install(file, 'versión anterior\n');
  for (const file of RETIRED) await install(file, 'retirado\n');
  await install(ORPHAN, '{}\n');
  state.files[ORPHAN].owner = 'project';
  for (const file of own.slice(0, 8)) {
    await remove(root, file);
    delete state.files[file];
  }
  state.blueprintHash = '0'.repeat(64);
  await put(root, STATE, JSON.stringify(state));
  return root;
}

test('bootstrap dice en menos de 4 KB qué creó, cómo deshacerlo y qué falta', TIMEOUT, async () => {
  const root = await project('nuevo');
  const planned = json(root, 'bootstrap', '--dry-run');
  const preview = cli(root, 'bootstrap', '--dry-run');
  assert.equal(preview.status, 0);
  assert.match(preview.stdout, /\nEl contenido de cada cambio sale con `--diff`.*\nPara aplicarlo: repite sin `--dry-run`\.\n$/);

  const { status, stdout } = cli(root, 'bootstrap');
  assert.equal(status, 0);
  for (const text of [preview.stdout, stdout]) {
    assert.ok(Buffer.byteLength(text) < LIMIT, `${Buffer.byteLength(text)} bytes`);
    assert.deepEqual(listed(text, 'Crea'), targets(planned, 'create'));
    assert.doesNotMatch(text, /^(?:[+-]|Estado: )/m);
  }
  const transaction = stdout.match(/^Transacción: (\S+)$/m)[1];
  assert.match(stdout, new RegExp(`\\nPara deshacer: npx --yes create-project-engineering-os@\\S+ rollback --target \\. --transaction ${transaction}\\n`));
  assert.match(stdout, /\nRevisa con `git status` y `git diff`\.\nFalta: 1\) npm ci .* 6\) guarda todo con un commit\.\n$/);
  assert.equal(cli(root, 'rollback', '--transaction', transaction).status, 0);
  await assert.rejects(read(root, 'AGENTS.md'), { code: 'ENOENT' });
});

test('--diff suma el contenido de cada cambio y no quita nada de la salida corta', TIMEOUT, async () => {
  const root = await project('diff');
  const planned = json(root, 'bootstrap', '--dry-run');
  const short = cli(root, 'bootstrap', '--dry-run').stdout.split('\n');
  const full = cli(root, 'bootstrap', '--dry-run', '--diff');
  assert.equal(full.status, 0);
  assert.ok(full.stdout.includes(`\n\n${contents(planned).join('\n\n')}\n`), 'el contenido, completo y en orden');
  const lines = new Set(full.stdout.split('\n'));
  assert.deepEqual(short.filter((line) => !lines.has(line)), short.filter((line) => line.startsWith('El contenido de cada cambio')));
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
  assert.match(applied.stdout, /\nPara deshacer: npx .*\nRevisa .*\nFalta: 1\) npm ci 2\) npm run project-os:check 3\) .* hooks, .* 4\) guarda todo con un commit\.\n/);
  const count = (kind) => targets(planned, kind).length;
  for (const { stdout } of [check, applied]) {
    assert.ok(stdout.includes(`\nPlan: create=8, adopt=0, update=${count('update')}, delete=${RETIRED.length}, conflict=0, state=update`));
    assert.ok(Buffer.byteLength(stdout) < LIMIT, `${Buffer.byteLength(stdout)} bytes`);
    assert.equal(listed(stdout, 'Crea').length, 8);
    assert.deepEqual(listed(stdout, 'Crea'), targets(planned, 'create'));
    assert.deepEqual(listed(stdout, 'Cambia'), targets(planned, 'update'));
    assert.deepEqual(listed(stdout, 'Conserva, por ser de tu proyecto'), targets(planned, 'orphan-preserve', 'preserve'));
    // Lo que se borra sale con su ruta entera, para copiarla tal cual.
    for (const file of RETIRED) assert.ok(stdout.includes(`\n  ${file}\n`), file);
    assert.match(stdout, new RegExp(`\\nBorra \\(${RETIRED.length}\\):\\n`));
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
  assert.deepEqual(report.results.find(({ id }) => id === 'local.sync').evidence.salida, ['[DRIFT] sync', '+++ b/AGENTS.md']);

  await remove(root, 'AGENTS.md');
  assert.equal(cli(root, 'sync').status, 0);
  assert.equal(cli(root, 'sync', '--check').status, 0);
});

test('si actualizar choca con un archivo retirado, seguir lo que dice la salida lo resuelve', TIMEOUT, async () => {
  const root = await former('retirado-editado');
  await put(root, 'OPENCODE.md', 'mis reglas\n');
  const { status, stdout } = cli(root, 'upgrade', '--check');
  assert.equal(status, 1);
  assert.match(stdout, /\n {2}OPENCODE\.md: la ruta retirada contiene cambios posteriores\nPara recuperarlo: .*borra el archivo y repite con `--apply`\.\n/);
  await remove(root, 'OPENCODE.md');
  assert.equal(cli(root, 'upgrade', '--apply').status, 0);
});

test('bootstrap --adopt cuenta las líneas de lo tuyo que cambia y deja el contenido para --diff', TIMEOUT, async () => {
  const manifest = '{\n  "name": "web",\n  "private": true\n}\n';
  const root = await project('adoptado', { 'AGENTS.md': '# Mías\n', 'package.json': manifest });
  assert.match(cli(root, 'bootstrap', '--dry-run').stdout, /\nChoca .*[\s\S]*\nSi el proyecto ya existía, usa `bootstrap --adopt`/);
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
    assert.ok(stdout.includes(`\n  package.json: +${added} −${removed} líneas.\nEl contenido de cada cambio sale con \`--diff\``));
    assert.doesNotMatch(stdout, /^[+-]{3} /m);
  }

  // El bloque de PEOS dentro de un archivo de la persona también se recupera como dice la salida.
  await put(root, 'AGENTS.md', (await read(root, 'AGENTS.md')).replace('# Guía para agentes', '# Otra guía'));
  assert.match(cli(root, 'sync', '--check').stdout, /\nPara recuperarlo: .* Después devuelve tu texto fuera del bloque de PEOS\.\n/);
  await remove(root, 'AGENTS.md');
  assert.equal(cli(root, 'sync').status, 0);
  await put(root, 'AGENTS.md', `# Mías\n\n${await read(root, 'AGENTS.md')}`);
  assert.equal(cli(root, 'sync', '--check').status, 0);
});

test('un corte dice cómo deshacerlo, y un PR ya abierto no pide otro commit', TIMEOUT, async () => {
  const root = await project('cortado');
  assert.equal(cli(root, 'bootstrap', '--inject-failure-after', '3').status, 3);
  const { stdout } = cli(root, 'sync', '--check');
  const [, transaction] = stdout.match(/^Transacción incompleta: (\S+)\nPara deshacer: npx .* --transaction \1$/m);
  assert.match(stdout, /\nPara aplicarlo: repite el comando que se cortó\.\n$/);
  assert.equal(cli(root, 'rollback', '--transaction', transaction).status, 0);

  // Los comandos de OpenSpec se renuevan después de la transacción: el resumen no los cuenta y la salida sí.
  const plan = { operations: [{ operation: 'update', target: '.claude/commands/opsx/apply.md' }], summary: { updates: 0 } };
  const applied = { command: 'upgrade', mode: 'apply', mutationPerformed: true, plan, status: 'APPLIED' };
  const text = humanPlan({ ...applied, pullRequest: { created: true, url: 'https://example.test/pull/1' } });
  assert.match(text, /\nFalta: revisar y fusionar https:\/\/example\.test\/pull\/1\n$/);
  assert.match(text, / update=1, [\s\S]*\nCambia \(1\):\n {2}\.claude\/commands\/opsx\/: apply\.md\n/);
  assert.doesNotMatch(text, /un commit/);
});
