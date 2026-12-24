import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { ADOPTED_SECTION, adoptProjectFile } from '../src/adoption.mjs';
import { runBootstrapOrSync, runRollback, runUpgrade } from '../src/commands.mjs';
import { sha256 } from '../src/hash.mjs';
import { readInstalledState } from '../src/state.mjs';
import { readTransaction } from '../src/transaction.mjs';

const prefix = path.join(await realpath(tmpdir()), 'project-os-web-test-');
const ajv = new Ajv2020({ strict: true });
const schema = async (name) => ajv.compile(JSON.parse(await readFile(new URL(`../blueprint/schema/${name}.schema.json`, import.meta.url))));
const [validState, validJournal] = [await schema('state'), await schema('transaction')];
const seed = JSON.parse(await readFile(new URL('../blueprint/core/package.json', import.meta.url)));
const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });

const viteManifest = `{
  "name": "mi-web",
  "private": true,
  "type": "module",
  "files": ["dist", "src"],
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  },
  "devDependencies": {
    "vite": "^8.4.5"
  }
}
`;
const vite = {
  '.gitignore': 'node_modules\ndist\n',
  'README.md': '# Mi web\n',
  'index.html': '<script type="module" src="/src/main.js"></script>\n',
  'package.json': viteManifest,
  'src/main.js': 'document.body.textContent = "hola";\n',
};
const viteLock = '{\n  "name": "mi-web",\n  "lockfileVersion": 3,\n  "packages": {}\n}\n';

async function project(t, files, { commit = true } = {}) {
  const root = await realpath(await mkdtemp(prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [target, bytes] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, target)), { recursive: true });
    await writeFile(path.join(root, target), bytes);
  }
  git(root, 'init', '--quiet');
  if (commit) { git(root, 'add', '-A'); git(root, 'commit', '--quiet', '-m', 'web'); }
  return root;
}
// Todo lo que hay en la carpeta, carpetas vacías incluidas, salvo Git y el registro de transacciones.
async function snapshot(root) {
  const found = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const relative = path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/');
    if (/^(?:\.git|\.project-constructor)(?:\/|$)/.test(relative)) continue;
    found[relative] = entry.isFile() ? sha256(await readFile(path.join(root, relative))) : 'carpeta';
  }
  return found;
}
const adopt = (root, options = {}) => runBootstrapOrSync({ adopt: true, command: 'bootstrap', targetRoot: root, ...options });
const check = async (root) => (await runBootstrapOrSync({ check: true, command: 'sync', targetRoot: root })).status;
const read = (root, target) => readFile(path.join(root, target), 'utf8');
const operation = (result, target) => result.plan.operations.find((item) => item.target === target);
const changedLines = (diff) => diff.split('\n').filter((line) => /^[+-](?![+-])/.test(line));

test('una web de Vite con lock adopta PEOS en un paso y vuelve byte a byte', { timeout: 120_000 }, async (t) => {
  const root = await project(t, { ...vite, 'package-lock.json': viteLock });
  const before = await snapshot(root);
  const preview = await adopt(root, { dryRun: true });
  assert.deepEqual(await snapshot(root), before);
  assert.equal(preview.mutationPerformed, false);

  const applied = await adopt(root);
  const manifest = JSON.parse(await read(root, 'package.json'));
  assert.deepEqual(manifest.scripts, { dev: 'vite', build: 'vite build', ...seed.scripts });
  assert.deepEqual(manifest.devDependencies, { vite: '^8.4.5', ...seed.devDependencies });
  assert.deepEqual(manifest.overrides, seed.overrides);
  assert.equal(manifest.name, 'mi-web');
  assert.equal(await read(root, 'package-lock.json'), viteLock);
  const ignored = ['transactions/', 'opsx-transactions/', '**/*.tmp', 'evidence/private/'].map((line) => `.project-constructor/${line}\n`);
  assert.equal(await read(root, '.gitignore'), `${vite['.gitignore']}${ignored.join('')}`, 'solo se suma lo que PEOS genera');
  assert.equal(applied.adoption.next, 'npm install');
  assert.deepEqual(applied.adoption.notes, []);

  // El diff mostrado es el diff real: solo agrega líneas y la coma de la anterior.
  const removed = changedLines(operation(applied, 'package.json').diff).filter((line) => line.startsWith('-'));
  assert.deepEqual(removed, ['-    "build": "vite build"', '-    "vite": "^8.4.5"']);
  const gitDiff = git(root, 'diff', '--no-color', '-U0', '--', 'package.json');
  assert.deepEqual(changedLines(operation(applied, 'package.json').diff).sort(), changedLines(gitDiff).sort());

  assert.equal(validState(await readInstalledState(root)), true, JSON.stringify(validState.errors));
  assert.equal(validJournal(await readTransaction(root, applied.transaction.transactionId)), true, JSON.stringify(validJournal.errors));
  assert.equal(await check(root), 'IN_SYNC');
  assert.equal((await adopt(root)).mutationPerformed, false);
  assert.doesNotMatch(git(root, 'status', '--short', '--untracked-files=all'), /transactions/);

  await runRollback({ targetRoot: root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(await snapshot(root), before);
  assert.equal(git(root, 'status', '--short'), '');
  assert.equal((await adopt(root)).mutationPerformed, true);
});

test('sin lock previo ninguna vía siembra uno ajeno', { timeout: 120_000 }, async (t) => {
  const root = await project(t, vite);
  const applied = await adopt(root);
  assert.equal((await snapshot(root))['package-lock.json'], undefined);
  assert.equal(await check(root), 'IN_SYNC');
  assert.equal(applied.adoption.next, 'npm install');
  const { files } = await readInstalledState(root);
  assert.equal(files['package-lock.json'], undefined);
  assert.deepEqual(Object.keys(files).filter((target) => files[target].hash === null), [], 'nada queda registrado como faltante');

  // npm install crea el lock: no es deriva, sync no lo toca y upgrade puede usarlo.
  const lock = '{"lockfileVersion":3,"name":"mi-web","packages":{"":{"name":"mi-web"}}}';
  await writeFile(path.join(root, 'package-lock.json'), lock);
  assert.equal(await check(root), 'IN_SYNC');
  assert.equal((await runBootstrapOrSync({ command: 'sync', targetRoot: root })).mutationPerformed, false);
  assert.equal(await read(root, 'package-lock.json'), lock);
  await runUpgrade({ apply: true, targetRoot: root });
  assert.equal((await readInstalledState(root)).files['package-lock.json'].adopted, true);
  assert.equal(await check(root), 'IN_SYNC');
  await rm(path.join(root, 'package-lock.json'));
  assert.equal(await check(root), 'DRIFT');

  const listed = await project(t, vite);
  const { plan } = await runBootstrapOrSync({ command: 'bootstrap', dryRun: true, targetRoot: listed });
  await runBootstrapOrSync({ adoptProjectSeeds: plan.adoptionCandidates, command: 'bootstrap', targetRoot: listed });
  assert.equal((await snapshot(listed))['package-lock.json'], undefined);
  assert.equal(await read(listed, 'package.json'), viteManifest);
  assert.equal(await check(listed), 'IN_SYNC');
});

test('un proyecto de solo HTML se puede adoptar y revertir', { timeout: 120_000 }, async (t) => {
  const root = await project(t, { 'index.html': '<h1>Hola</h1>\n', 'css/site.css': 'h1{}\n' });
  const before = await snapshot(root);
  const applied = await adopt(root);
  assert.deepEqual(JSON.parse(await read(root, 'package.json')).scripts, seed.scripts);
  assert.equal((await snapshot(root))['package-lock.json'], undefined);
  assert.equal(await read(root, 'index.html'), '<h1>Hola</h1>\n');
  assert.equal(await check(root), 'IN_SYNC');
  await runRollback({ targetRoot: root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(await snapshot(root), before);
});

test('AGENTS.md y CLAUDE.md propios conservan cada byte y PEOS solo mantiene su bloque', { timeout: 120_000 }, async (t) => {
  const own = '# Reglas de mi web\r\n\r\n- Usa español.\r\n- No toques /pagos.';
  const root = await project(t, { ...vite, 'AGENTS.md': own, 'CLAUDE.md': '@AGENTS.md\n@docs/estilo.md\n' });
  const before = await snapshot(root);
  const applied = await adopt(root);
  const adopted = await read(root, 'AGENTS.md');
  assert.equal(adopted.startsWith(`${own}\r\n\r\n${ADOPTED_SECTION.start}\r\n`), true);
  assert.equal(adopted.endsWith(`${ADOPTED_SECTION.end}\r\n`), true);
  assert.equal((await read(root, 'CLAUDE.md')).startsWith(`@AGENTS.md\n@docs/estilo.md\n\n${ADOPTED_SECTION.start}\n`), true);
  assert.equal(await check(root), 'IN_SYNC');
  assert.equal(validState(await readInstalledState(root)), true, JSON.stringify(validState.errors));

  // Una fuente nueva cambia el bloque y nada más, aunque el archivo mezcle fines de línea.
  const mixed = `línea LF\n${adopted}cierre propio\n`;
  await writeFile(path.join(root, 'AGENTS.md'), mixed);
  assert.equal(await check(root), 'IN_SYNC');
  const instructions = await read(root, '.project-os/instructions.md');
  await writeFile(path.join(root, '.project-os/instructions.md'), `${instructions}\n- Regla nueva del proyecto.\n`);
  const synced = await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  const updated = await read(root, 'AGENTS.md');
  assert.match(updated, /Regla nueva del proyecto\./);
  const outside = (text) => [text.slice(0, text.indexOf(ADOPTED_SECTION.start)), text.slice(text.indexOf(ADOPTED_SECTION.end))];
  assert.deepEqual(outside(updated), outside(mixed));
  const block = updated.slice(updated.indexOf(ADOPTED_SECTION.start), updated.indexOf(ADOPTED_SECTION.end));
  assert.doesNotMatch(block, /[^\r]\n/, 'el bloque sigue el fin de línea que ya tenía');

  await writeFile(path.join(root, 'AGENTS.md'), updated.replace('Regla nueva', 'Regla cambiada'));
  assert.equal((await runBootstrapOrSync({ check: true, command: 'sync', targetRoot: root })).plan.summary.conflicts, 1);

  await writeFile(path.join(root, 'AGENTS.md'), updated);
  await runRollback({ targetRoot: root, transactionId: synced.transaction.transactionId });
  await writeFile(path.join(root, 'AGENTS.md'), adopted);
  await writeFile(path.join(root, '.project-os/instructions.md'), instructions);
  await runRollback({ targetRoot: root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(await snapshot(root), before);
});

test('el diff de un AGENTS.md largo se muestra completo y sin líneas borradas', { timeout: 120_000 }, async (t) => {
  const long = Array.from({ length: 1500 }, (_, index) => `- Regla ${index}.\n`).join('');
  const root = await project(t, { ...vite, 'AGENTS.md': long });
  const item = operation(await adopt(root, { dryRun: true }), 'AGENTS.md');
  assert.match(item.diff, /^--- a\/AGENTS\.md\n\+\+\+ b\/AGENTS\.md\n - Regla 1498\.\n - Regla 1499\.\n\+/);
  assert.equal(changedLines(item.diff).some((line) => line.startsWith('-')), false);
  assert.equal(item.diff.endsWith(`+${ADOPTED_SECTION.end}`), true);
});

test('una configuración de agente propia se conserva y se avisa; una igual a la de PEOS queda gestionada', { timeout: 120_000 }, async (t) => {
  const mcp = '{ "mcpServers": { "mio": { "command": "node" } } }\n';
  const root = await project(t, { ...vite, '.claude/settings.json': '{}\n', '.mcp.json': mcp });
  const applied = await adopt(root);
  assert.equal(await read(root, '.mcp.json'), mcp);
  assert.deepEqual(applied.adoption.notes, ['Se conserva tu .mcp.json; PEOS no lo gestiona.']);
  const { files } = await readInstalledState(root);
  assert.equal(files['.mcp.json'].owner, 'project');
  assert.equal(files['.claude/settings.json'].owner, 'constructor');
  await writeFile(path.join(root, '.mcp.json'), '{}\n');
  assert.equal(await check(root), 'IN_SYNC');
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  assert.equal(await read(root, '.mcp.json'), '{}\n');
});

test('package.json conserva formato y decisiones propias', () => {
  const merge = (text, manager = 'npm') => {
    const adoption = { manager, notes: [] };
    const merged = adoptProjectFile('package.json', Buffer.from(text), Buffer.from(JSON.stringify(seed)), adoption).toString('utf8');
    const again = { manager, notes: [] };
    assert.equal(adoptProjectFile('package.json', Buffer.from(merged), Buffer.from(JSON.stringify(seed)), again).toString('utf8'), merged);
    return { ...adoption, json: JSON.parse(merged), text: merged };
  };
  const [script] = Object.keys(seed.scripts);

  const crlfTabs = viteManifest.replaceAll('  ', '\t').replaceAll('\n', '\r\n');
  const windows = merge(crlfTabs);
  assert.equal(windows.text.replaceAll('\r\n', '').includes('\n'), false);
  assert.match(windows.text, /\r\n\t"files": \["dist", "src"\],\r\n/);
  assert.match(windows.text, new RegExp(`\\r\\n\\t\\t"${script}": `));
  assert.equal(windows.text.endsWith('}\r\n'), true);
  assert.deepEqual(Object.keys(windows.json), ['name', 'private', 'type', 'files', 'scripts', 'devDependencies', 'overrides']);

  // Formas válidas que un formateador ingenuo rompe.
  for (const text of ['{}', '{\n}\n', '{"name":"x"}\n', '{"scripts":{},"name":"{\\"},"}', '{\n  "scripts": {},\n  "a": [1, {"scripts": {"no": "tocar"}}]\n}']) {
    const { json } = merge(text);
    assert.deepEqual(json.scripts, seed.scripts, text);
    assert.deepEqual({ ...json, devDependencies: undefined, overrides: undefined, scripts: undefined }, { ...JSON.parse(text), devDependencies: undefined, overrides: undefined, scripts: undefined });
  }

  const own = merge(JSON.stringify({ dependencies: { 'cross-spawn': '^7.0.3' }, devDependencies: { '@fission-ai/openspec': '2.4.2' }, scripts: { [script]: 'mi comando' } }));
  assert.equal(own.json.scripts[script], 'mi comando');
  assert.equal(own.json.devDependencies['@fission-ai/openspec'], '2.4.2');
  assert.equal(own.json.overrides, undefined, 'npm rechaza forzar una dependencia directa');
  assert.equal(own.notes.length, 3);
  assert.match(own.notes[0], new RegExp(`"${script}"`));

  assert.deepEqual(merge(viteManifest, 'yarn').json.resolutions, seed.overrides);
  const pnpm = merge(viteManifest, 'pnpm');
  assert.equal(pnpm.json.overrides, undefined);
  assert.match(pnpm.notes[0], /pnpm-workspace\.yaml/);
  const forced = merge('{"overrides":{"cross-spawn":"7.0.5"}}');
  assert.equal(forced.json.overrides['cross-spawn'], '7.0.5');
  assert.equal(forced.notes.length, 1);
});

test('pnpm, yarn y bun no reciben package-lock.json y se dice', { timeout: 120_000 }, async (t) => {
  const locks = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun']];
  for (const [lock, manager] of locks) {
    const root = await project(t, { ...vite, [lock]: '' });
    const { adoption, plan } = await adopt(root, { dryRun: true });
    assert.equal(adoption.next, `${manager} install`);
    assert.match(adoption.notes[0], /no se escribe package-lock\.json/);
    assert.equal(adoption.notes.some((note) => note.includes('pnpm approve-builds')), manager === 'pnpm');
    assert.equal(plan.operations.some((item) => item.target === 'package-lock.json' && item.operation === 'create'), false);
  }
  const declared = await project(t, { ...vite, 'package.json': '{"packageManager":"pnpm@11.15.0"}' });
  assert.equal((await adopt(declared, { dryRun: true })).adoption.manager, 'pnpm');
});

test('los casos inseguros se detienen sin escribir nada', { timeout: 120_000 }, async (t) => {
  const outside = await project(t, { 'package.json': viteManifest });
  const cases = [
    ['ADOPTION_PACKAGE_INVALID', { 'package.json': '{ "name": "x", }' }],
    ['ADOPTION_PACKAGE_INVALID', { 'package.json': '{ "scripts": [] }' }],
    ['ADOPTION_PACKAGE_INVALID', { 'package.json': '{ "scripts": null }' }],
    ['ADOPTION_PACKAGE_INVALID', { 'package.json': 'null' }],
    ['ADOPTION_PACKAGE_INVALID', { 'package.json': `\ufeff${viteManifest}` }],
    ['ADOPTION_ENCODING_UNSUPPORTED', { 'AGENTS.md': Buffer.from('\ufeffReglas', 'utf16le') }],
    ['PLAN_CONFLICT', { 'AGENTS.md': `a\n${ADOPTED_SECTION.start}\nb\n` }],
    ['ADOPTION_LINK_UNSAFE', {}, (root) => link(path.join(outside, 'package.json'), path.join(root, 'package.json'))],
    ['SYMLINK_ESCAPE', {}, (root) => symlink(outside, path.join(root, 'docs'), 'junction')],
  ];
  for (const [code, files, prepare] of cases) {
    const root = await project(t, { 'index.html': 'hola\n', ...files });
    if (prepare) { await prepare(root); git(root, 'add', '-A'); git(root, 'commit', '--quiet', '-m', 'enlace'); }
    const before = await snapshot(root);
    await assert.rejects(adopt(root), { code }, code);
    assert.deepEqual(await snapshot(root), before, code);
    assert.equal((await readdir(root)).includes('.project-constructor'), false, code);
  }
  assert.equal(await read(outside, 'package.json'), viteManifest);

  const dirty = await project(t, vite, { commit: false });
  await assert.rejects(adopt(dirty), { code: 'ADOPTION_REPO_DIRTY' });
  assert.equal((await readdir(dirty)).includes('.project-constructor'), false);
  assert.equal((await adopt(dirty, { dryRun: true })).status, 'DRIFT');
});

test('una adopción interrumpida se reanuda igual o se revierte completa', { timeout: 120_000 }, async (t) => {
  const files = { ...vite, 'AGENTS.md': '# Mías\n', '.mcp.json': '{"mio":1}\n' };
  const root = await project(t, files);
  const before = await snapshot(root);
  const planned = await adopt(root, { dryRun: true });
  const total = planned.plan.operations.filter((item) => item.diff).length;
  await assert.rejects(adopt(root, { injectFailureAfter: total - 1 }), { code: 'INJECTED_FAILURE' });
  const resumed = await adopt(root);
  assert.equal(resumed.transaction.resumed, true);

  const direct = await project(t, files);
  await adopt(direct);
  const state = async (from) => ({ ...await readInstalledState(from), lastTransaction: null });
  assert.deepEqual(await state(root), await state(direct));
  assert.deepEqual(await snapshot(root), await snapshot(direct));
  await runRollback({ targetRoot: root, transactionId: resumed.transaction.transactionId });
  assert.deepEqual(await snapshot(root), before);
});

test('la CLI muestra plan, avisos y siguiente paso, y limita --adopt a bootstrap', { timeout: 120_000 }, async (t) => {
  const cli = (...args) => spawnSync(process.execPath, ['bin/project-os.mjs', ...args], { encoding: 'utf8', windowsHide: true });
  const [script] = Object.keys(seed.scripts);
  const root = await project(t, { ...vite, 'package.json': viteManifest.replace('"dev": "vite"', `"${script}": "mio"`) });
  const refused = cli('bootstrap', '--target', root);
  assert.match(refused.stderr, /PLAN_CONFLICT[\s\S]*--adopt/);
  const shown = cli('bootstrap', '--target', root, '--adopt');
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /^PEOS quedó agregado a tu proyecto\./);
  assert.match(shown.stdout, /\+ {4}"@fission-ai\/openspec": /);
  assert.match(shown.stdout, new RegExp(`Se conserva tu script "${script}"`));
  assert.match(shown.stdout, /Sigue con: npm install\nPara deshacer: npx --yes create-project-engineering-os@\S+ rollback --target \. --transaction tx-/);
  assert.equal(JSON.parse(await read(root, 'package.json')).scripts[script], 'mio');
  for (const args of [['sync', '--adopt'], ['bootstrap', '--adopt', '--adopt-project-seeds', 'x.json']]) {
    assert.match(cli(...args, '--target', root).stderr, /CLI_ADOPTION_SCOPE/);
  }
});
