import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { ADOPTED_SECTION, adoptProjectFile, adoptionText, toolchainRecovery } from '../src/adoption.mjs';
import { runBootstrapOrSync, runRollback, runUpgrade } from '../src/commands.mjs';
import { sha256 } from '../src/hash.mjs';
import { readInstalledState } from '../src/state.mjs';
import { readTransaction } from '../src/transaction.mjs';
import { resolveLocalToolchain } from '../blueprint/core/project-constructor/toolchain.mjs';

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

  await mkdir(path.join(root, '.project-constructor/opsx-transactions/1'));
  await writeFile(path.join(root, '.project-constructor/opsx-transactions/1/journal.json'), '{}');
  await runRollback({ targetRoot: root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(await snapshot(root), before);
  assert.equal(git(root, 'status', '--short'), '', 'ningún registro queda a la vista de Git');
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
  const lock = '{"lockfileVersion":3,"name":"mi-web","packages":{"":{"name":"mi-web"},"node_modules/@fission-ai/openspec":{"version":"1.6.0"}}}';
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
  assert.equal((await snapshot(root))['README.md'], undefined, 'el README sembrado dice que no hay producto');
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
  const claude = await readFile(new URL('../blueprint/core/harness/claude/settings.json', import.meta.url), 'utf8');
  const root = await project(t, { ...vite, '.claude/settings.json': claude, '.mcp.json': mcp });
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
  const merge = (text, options = { manager: 'npm' }) => {
    const adoption = { ...options, notes: [] };
    const merged = adoptProjectFile('package.json', Buffer.from(text), Buffer.from(JSON.stringify(seed)), adoption).toString('utf8');
    const again = { ...options, notes: [] };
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

  // Con herramientas separadas solo se agregan scripts, sin npm en la raíz.
  const isolated = merge(viteManifest, { manager: 'pnpm', toolchainRoot: '.project-os/toolchain' });
  assert.deepEqual({ ...isolated.json, scripts: undefined }, { ...JSON.parse(viteManifest), scripts: undefined });
  assert.deepEqual(Object.keys(isolated.json.scripts), ['dev', 'build', ...Object.keys(seed.scripts)]);
  assert.doesNotMatch(isolated.text, /npm run (?<!pnpm run )|"project-os /);
  const forced = merge('{"overrides":{"cross-spawn":"7.0.5"}}');
  assert.equal(forced.json.overrides['cross-spawn'], '7.0.5');
  assert.equal(forced.notes.length, 1);
});

test('con pnpm, yarn y bun las herramientas quedan aparte y la raíz no recibe nada de npm', { timeout: 120_000 }, async (t) => {
  const toolchain = '.project-os/toolchain';
  for (const [lock, manager] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun']]) {
    const root = await project(t, { ...vite, '.gitignore': '/node_modules\n', [lock]: '' });
    const before = await snapshot(root);
    const applied = await adopt(root);
    assert.equal(applied.adoption.next, `npm ci --ignore-scripts --prefix ${toolchain}`);
    assert.match(applied.adoption.notes.join('\n'), new RegExp(`usa ${manager}:[\\s\\S]*No se agregó el workflow`));
    assert.equal((await snapshot(root))['.github/workflows/project-constructor.yml'], undefined, 'su npm ci fallaría en la raíz');
    assert.equal((await snapshot(root))['package-lock.json'], undefined);
    assert.deepEqual(JSON.parse(await read(root, 'package.json')).devDependencies, { vite: '^8.4.5' });
    assert.match(await read(root, '.gitignore'), /^node_modules\/$/m, 'la carpeta separada también se ignora');

    const location = resolveLocalToolchain(root);
    assert.deepEqual([location.isolated, location.relative], [true, toolchain]);
    assert.deepEqual(JSON.parse(await read(root, `${toolchain}/package.json`)).devDependencies, seed.devDependencies);
    assert.match(toolchainRecovery(root), /`npm ci --ignore-scripts --prefix "\S+\/\.project-os\/toolchain"`/);
    assert.equal(await check(root), 'IN_SYNC');
    await runRollback({ targetRoot: root, transactionId: applied.transaction.transactionId });
    assert.deepEqual(await snapshot(root), before);
  }

  const manager = async (files) => (await adopt(await project(t, { ...vite, ...files }), { dryRun: true })).adoption.manager;
  assert.equal(await manager({ 'package.json': '{"packageManager":"pnpm@11.15.0"}' }), 'pnpm');
  assert.equal(await manager({ 'package-lock.json': viteLock, 'yarn.lock': '' }), 'npm', 'un lock viejo de yarn no decide');
  const pnp = await adopt(await project(t, { ...vite, '.pnp.cjs': '', 'yarn.lock': '' }), { dryRun: true });
  assert.match(pnp.adoption.notes[0], /pnpIgnorePatterns: \["\.\/\.project-os\/\*\*"\] a \.yarnrc\.yml y ejecuta yarn install/);
});

test('doctor no manda npm ci a un proyecto que usa otro gestor', { timeout: 120_000 }, async (t) => {
  const root = await project(t, { ...vite, 'pnpm-lock.yaml': '' });
  const run = spawnSync(process.execPath, ['bin/project-os.mjs', 'doctor', '--target', root], { encoding: 'utf8', windowsHide: true });
  assert.match(run.stdout, /Ejecuta `pnpm install --dir "/);
  assert.doesNotMatch(run.stdout, /npm ci/);
  const ci = async (target) => {
    const { stdout } = spawnSync(process.execPath, ['bin/project-os.mjs', 'doctor', '--target', target, '--json'], { encoding: 'utf8', windowsHide: true });
    return JSON.parse(stdout).results.find(({ id }) => id === 'ci.configuration').status;
  };
  assert.equal(await ci(root), 'FAIL');
  await adopt(root);
  assert.equal(await ci(root), 'SKIP', 'no se agregó a propósito');
  assert.match(toolchainRecovery(await project(t, { ...vite, 'package-lock.json': viteLock })), /^Ejecuta `npm ci --prefix "\S+"`\.$/);
});

test('Prettier no reformatea lo de PEOS; ESLint y Biome reciben la línea exacta', { timeout: 120_000 }, async (t) => {
  const root = await project(t, { ...vite, '.prettierrc': '{}\n', 'AGENTS.md': '# Mías\n', 'biome.json': '{}\n', 'eslint.config.js': '' });
  const before = await snapshot(root);
  const preview = await adopt(root, { dryRun: true });
  const applied = await adopt(root);
  const ignored = (await read(root, '.prettierignore')).split('\n');
  for (const line of ['/.project-os/', '/.project-constructor/', '/docs/engineering/', '/CLAUDE.md', '/.claude/commands/opsx/*.md']) {
    assert.equal(ignored.includes(line), true, line);
  }
  assert.equal(ignored.includes('/AGENTS.md'), false, 'el texto propio se sigue formateando');
  assert.match(await read(root, 'AGENTS.md'), /<!-- prettier-ignore-start -->\n\n[\s\S]+\n\n<!-- prettier-ignore-end -->\n<!-- project-os:end -->\n$/);
  assert.match(adoptionText({ adoption: preview.adoption, dryRun: true, plan: preview.plan }, { diff: true }), /\+\/\.project-os\//, 'el diff se muestra antes');
  assert.match(applied.adoption.notes.join('\n'), /En biome\.json, dentro de "files", deja: "includes": \["\*\*", .*"!AGENTS\.md".*"!docs\/engineering"/);
  assert.match(applied.adoption.notes.join('\n'), /agrega en eslint\.config\.js: globalIgnores\(\['\.project-\*'\]\)/);
  assert.equal(await read(root, 'biome.json'), '{}\n');
  assert.equal(await check(root), 'IN_SYNC');
  assert.equal((await readInstalledState(root)).files['.prettierignore'], undefined);
  await runRollback({ targetRoot: root, transactionId: applied.transaction.transactionId });
  assert.deepEqual(await snapshot(root), before);

  const own = await project(t, { ...vite, '.prettierignore': 'dist' });
  await adopt(own);
  assert.match(await read(own, '.prettierignore'), /^dist\n\n# project-os:start/);
  const none = await project(t, vite);
  assert.deepEqual((await adopt(none)).adoption.notes, []);
  assert.equal((await snapshot(none))['.prettierignore'], undefined);
});

test('rollback acepta fines de línea convertidos por Git, frena una edición real y respeta carpetas vacías', { timeout: 120_000 }, async (t) => {
  const root = await project(t, vite);
  await mkdir(path.join(root, 'docs'));
  await mkdir(path.join(root, '.github/workflows'), { recursive: true });
  const before = await snapshot(root);
  const { transaction: { transactionId } } = await adopt(root);
  const targets = ['CLAUDE.md', 'package.json', '.project-constructor/state.json'];
  for (const target of targets) {
    await writeFile(path.join(root, target), (await read(root, target)).replaceAll('\n', '\r\n'));
  }
  const intact = await read(root, 'CLAUDE.md');
  await writeFile(path.join(root, 'CLAUDE.md'), `${intact}mío\n`);
  const edited = await snapshot(root);
  await assert.rejects(runRollback({ targetRoot: root, transactionId }), (error) => (
    error.code === 'ROLLBACK_CONFLICT' && /Cambiaste estos archivos después de agregar PEOS/.test(error.message)
    && error.details.length === 1 && error.details[0].startsWith('CLAUDE.md')));
  assert.deepEqual(await snapshot(root), edited);
  await writeFile(path.join(root, 'CLAUDE.md'), intact);
  await runRollback({ targetRoot: root, transactionId });
  assert.deepEqual(await snapshot(root), before);
});

test('rollback termina aunque el original ya haya vuelto o la operación se haya cortado', { timeout: 120_000 }, async (t) => {
  const files = { ...vite, 'AGENTS.md': '# Mías\n' };
  const adopted = async () => {
    const root = await project(t, files);
    const before = await snapshot(root);
    const { transaction: { transactionId } } = await adopt(root);
    return { before, root, transactionId };
  };
  const edit = async (root, transactionId, change) => {
    const file = path.join(root, `.project-constructor/transactions/${transactionId}/journal.json`);
    const journal = JSON.parse(await readFile(file, 'utf8'));
    change(journal);
    await writeFile(file, JSON.stringify(journal));
  };

  // `git restore .` ya devolvió los archivos propios.
  const restored = await adopted();
  git(restored.root, 'restore', '.');
  await runRollback({ targetRoot: restored.root, transactionId: restored.transactionId });
  assert.deepEqual(await snapshot(restored.root), restored.before);

  // Rollback cortado: hizo el cambio, pero no llegó a anotarlo.
  const cut = await adopted();
  await writeFile(path.join(cut.root, 'package.json'), files['package.json']);
  await rm(path.join(cut.root, 'CLAUDE.md'));
  await rm(path.join(cut.root, '.project-constructor/state.json'));
  await edit(cut.root, cut.transactionId, (journal) => { journal.status = 'rolling-back'; });
  await runRollback({ targetRoot: cut.root, transactionId: cut.transactionId });
  assert.deepEqual(await snapshot(cut.root), cut.before);
  assert.equal((await readdir(path.join(cut.root, '.project-constructor'))).includes('state.json'), false);

  // Adopción cortada: escribió el último archivo y el estado, pero no llegó a anotarlos.
  const half = await adopted();
  await edit(half.root, half.transactionId, (journal) => {
    journal.status = 'applying';
    journal.operations.at(-1).status = 'pending';
    Object.assign(journal.state, { afterHash: null, status: 'pending' });
  });
  const temporary = '.claude/.settings.json.project-constructor-123-7f8c7f04-9d75-4b07-a13e-60844bce42c5.tmp';
  await writeFile(path.join(half.root, temporary), '{');
  await runRollback({ targetRoot: half.root, transactionId: half.transactionId });
  assert.deepEqual(await snapshot(half.root), half.before);
  assert.equal((await readdir(path.join(half.root, '.project-constructor'))).includes('state.json'), false);

  // Con otra operación encima, el mensaje da el id que hay que revertir primero.
  const stacked = await adopted();
  await writeFile(path.join(stacked.root, '.project-os/instructions.md'), `${await read(stacked.root, '.project-os/instructions.md')}\n- Mía.\n`);
  const later = (await runBootstrapOrSync({ command: 'sync', targetRoot: stacked.root })).transaction.transactionId;
  await assert.rejects(runRollback({ targetRoot: stacked.root, transactionId: stacked.transactionId }), (error) => (
    error.code === 'ROLLBACK_CONFLICT' && error.remediation.includes(`--transaction ${later}`)));
  await assert.rejects(runRollback({ targetRoot: stacked.root }), (error) => (
    error.code === 'ROLLBACK_TRANSACTION_REQUIRED' && error.remediation.endsWith(`--transaction ${later}`)));
});

test('--adopt sobre un proyecto que ya tiene PEOS completa los scripts o se detiene', { timeout: 120_000 }, async (t) => {
  const listed = async (files) => {
    const root = await project(t, files);
    const { plan } = await runBootstrapOrSync({ command: 'bootstrap', dryRun: true, targetRoot: root });
    await runBootstrapOrSync({ adoptProjectSeeds: plan.adoptionCandidates, command: 'bootstrap', targetRoot: root });
    return root;
  };
  const save = (root) => { git(root, 'add', '-A'); git(root, 'commit', '--quiet', '-m', 'peos'); };
  const root = await listed(vite);
  await assert.rejects(adopt(root), { code: 'ADOPTION_REPO_DIRTY' });
  assert.equal(await read(root, 'package.json'), viteManifest);
  save(root);
  assert.equal((await adopt(root)).mutationPerformed, true);
  assert.deepEqual(JSON.parse(await read(root, 'package.json')).scripts, { dev: 'vite', build: 'vite build', ...seed.scripts });
  assert.equal(await check(root), 'IN_SYNC');
  assert.equal((await adopt(root)).mutationPerformed, false, 'sin nada que escribir no exige un commit');

  save(root);
  await writeFile(path.join(root, '.project-os/instructions.md'), `${await read(root, '.project-os/instructions.md')}\n- Mía.\n`);
  save(root);
  const before = await snapshot(root);
  for (const options of [{}, { dryRun: true }]) await assert.rejects(adopt(root, options), { code: 'ADOPTION_ALREADY_INSTALLED' });
  assert.deepEqual(await snapshot(root), before);

  const pnpm = await listed({ ...vite, 'pnpm-lock.yaml': '' });
  save(pnpm);
  await assert.rejects(adopt(pnpm), { code: 'ADOPTION_TOOLCHAIN_REQUIRED' });
  assert.equal(await read(pnpm, 'package.json'), viteManifest);
  const config = JSON.parse(await read(pnpm, '.project-constructor/config.json'));
  await writeFile(path.join(pnpm, '.project-constructor/config.json'), JSON.stringify({ ...config, toolchainRoot: 'tools/peos' }));
  save(pnpm);
  assert.equal((await adopt(pnpm)).adoption.next, 'npm ci --ignore-scripts --prefix tools/peos');
  assert.match(JSON.parse(await read(pnpm, 'package.json')).scripts['project-os:doctor'], /^node \.\/tools\/peos\/node_modules\//);
});

test('los módulos sembrados declaran sus globales y pasan el ESLint recomendado', async () => {
  const core = new URL('../blueprint/core/', import.meta.url);
  const modules = (await readdir(core, { recursive: true })).filter((file) => file.endsWith('.mjs'));
  assert.equal(modules.length >= 3, true);
  for (const name of modules) {
    const source = await readFile(new URL(name.replaceAll('\\', '/'), core), 'utf8');
    const code = source.replace(/^\s*\/\/.*$/gm, '');
    const declared = [...source.matchAll(/^(?:\/\* global (.+) \*\/|import \{?(.+?)\}? from .+)$/gm)].flatMap((match) => (match[1] ?? match[2]).split(',').map((item) => item.trim()));
    for (const name of ['Buffer', 'URL', 'clearTimeout', 'console', 'document', 'fetch', 'getComputedStyle', 'process', 'setTimeout']) {
      if (new RegExp(`(?<![\\w.:'])${name}(?=[.(])`).test(code)) assert.equal(declared.includes(name), true, `${name} en un módulo sembrado`);
    }
    assert.doesNotMatch(source, /\/[^/\n]*\\(?:x[01]|u00[01])[^/\n]*\/\w*\.test/, `${name}: no-control-regex`);
  }
});

test('una web adoptada no le dice al agente que el proyecto está vacío', { timeout: 120_000 }, async (t) => {
  const root = await project(t, vite);
  const { plan } = await adopt(root);
  const received = plan.operations.filter(({ operation }) => operation !== 'preserve-missing').map(({ target }) => target)
    .filter((target) => /\.(?:mdc?|ya?ml)$/.test(target) && !['README.md', 'docs/engineering/CONTEXT_ENGINEERING.md'].includes(target));
  for (const target of ['AGENTS.md', 'openspec/config.yaml', '.project-os/instructions.md']) assert.equal(received.includes(target), true, target);
  for (const target of received) {
    assert.doesNotMatch(await read(root, target), /environment[- ]bootstrap|product discovery|no product, framework|asking what\s+product/i, target);
  }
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
    ['TARGET_PARENT_NOT_DIRECTORY', { docs: 'un archivo\n' }],
    ['TARGET_READ_ONLY', { 'package.json': viteManifest }, (root) => chmod(path.join(root, 'package.json'), 0o444)],
  ];
  for (const [code, files, prepare] of cases) {
    const root = await project(t, { 'index.html': 'hola\n', ...files });
    if (prepare) { await prepare(root); git(root, 'add', '-A'); git(root, 'commit', '--quiet', '--allow-empty', '-m', 'enlace'); }
    const before = await snapshot(root);
    await assert.rejects(adopt(root), { code }, code);
    assert.deepEqual(await snapshot(root), before, code);
    assert.equal((await readdir(root)).includes('.project-constructor'), false, code);
  }
  assert.equal(await read(outside, 'package.json'), viteManifest);

  const dirty = await project(t, vite, { commit: false });
  await assert.rejects(adopt(dirty), (error) => (
    error.code === 'ADOPTION_REPO_DIRTY' && error.details.includes('package.json') && /^Haz un commit con tu trabajo/.test(error.remediation)));
  await writeFile(path.join(dirty, '.env.local'), 'CLAVE=1\n');
  await assert.rejects(adopt(dirty), (error) => /^No guardes \.env\.local en Git:.*\.gitignore/.test(error.remediation));
  assert.equal((await readdir(dirty)).includes('.project-constructor'), false);
  assert.equal((await adopt(dirty, { dryRun: true })).status, 'DRIFT');
});

test('un enlace que Git guarda como tal se quita y la adopción sigue', { timeout: 120_000 }, async (t) => {
  const root = await project(t, { ...vite, 'AGENTS.md': '# Mías\n', 'CLAUDE.md': 'AGENTS.md' });
  git(root, 'config', 'core.symlinks', 'false');
  git(root, 'update-index', '--cacheinfo', `120000,${git(root, 'hash-object', 'CLAUDE.md').trim()},CLAUDE.md`);
  git(root, 'commit', '--quiet', '-m', 'enlace');
  const before = await snapshot(root);
  await assert.rejects(adopt(root), (error) => error.code === 'ADOPTION_LINK_UNSAFE' && error.remediation.includes('`git rm CLAUDE.md`'));
  assert.deepEqual(await snapshot(root), before);
  git(root, 'rm', '--quiet', 'CLAUDE.md');
  git(root, 'commit', '--quiet', '-m', 'sin enlace');
  await adopt(root);
  git(root, 'add', 'CLAUDE.md');
  assert.match(git(root, 'ls-files', '-s', 'CLAUDE.md'), /^100644 /);
});

test('un archivo propio con otras mayúsculas no cambia de nombre', { timeout: 120_000 }, async (t) => {
  const own = '.github/pull_request_template.md';
  const root = await project(t, { ...vite, [own]: 'Mi plantilla\n' });
  const sensitive = !(await readdir(path.join(root, '.GITHUB')).catch(() => null));
  if (sensitive) return t.skip('este disco distingue mayúsculas');
  const before = await snapshot(root);
  await assert.rejects(adopt(root), (error) => error.code === 'ADOPTION_NAME_CASE' && error.message.includes(own));
  assert.deepEqual(await snapshot(root), before);
  git(root, 'mv', own, '.github/PULL_REQUEST_TEMPLATE.md');
  git(root, 'commit', '--quiet', '-m', 'nombre');
  assert.equal((await adopt(root)).mutationPerformed, true);
});

test('una adopción interrumpida se reanuda igual o se revierte completa', { timeout: 120_000 }, async (t) => {
  const files = { ...vite, 'AGENTS.md': '# Mías\n', '.mcp.json': '{"mio":1}\n', '.prettierrc': '{}\n', 'pnpm-lock.yaml': '' };
  const root = await project(t, files);
  const before = await snapshot(root);
  const planned = await adopt(root, { dryRun: true });
  const total = planned.plan.operations.filter((item) => item.diff).length;
  await assert.rejects(adopt(root, { injectFailureAfter: total - 1 }), { code: 'INJECTED_FAILURE' });
  await writeFile(path.join(root, '.claude/.x.project-constructor-1-7f8c7f04-9d75-4b07-a13e-60844bce42c5.tmp'), '{');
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
  const root = await project(t, {
    ...vite, '.gitignore': 'node_modules\n.claude\n', 'AGENTS.md': '# Mías\n', 'docs/index.html': 'sitio\n',
    'package.json': viteManifest.replace('"dev": "vite"', `"${script}": "mio"`),
  });
  const refused = cli('bootstrap', '--target', root);
  assert.match(refused.stderr, /PLAN_CONFLICT[\s\S]*--adopt/);
  const shown = cli('bootstrap', '--target', root, '--adopt');
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /^PEOS quedó agregado a tu proyecto\./);
  assert.match(shown.stdout, /\n {2}package\.json: \+\d+ −\d+ líneas\.\n/);
  assert.match(shown.stdout, new RegExp(`Se conserva tu script "${script}"`));
  assert.match(shown.stdout, /AGENTS\.md: tu texto queda igual; el bloque de PEOS va entre sus marcas \(\d+ líneas\)\./);
  assert.equal(shown.stdout.includes(ADOPTED_SECTION.start), false, 'el bloque completo solo sale con --diff');
  for (const notice of [/workflow project-constructor/, /plantillas de PEOS/, /docs\/engineering\/\./, /Tu \.gitignore excluye archivos de PEOS en \.claude\/:/]) {
    assert.match(shown.stdout, notice);
  }
  assert.match(shown.stdout, /Revisa con `git status` y `git diff`\.\nFalta: 1\) npm install 2\) npm run openspec:init 3\) npm run project-os:opsx:adapt 4\) npm run project-os:check 5\) node \.project-constructor\/project-os\.mjs hooks, una vez por clon: revisa cada commit 6\) guarda todo con un commit\.\nGuía: https:\S+EXISTING_PROJECTS\.md\nPara deshacer: npx --yes create-project-engineering-os@\S+ rollback --target \S+ --transaction tx-/);
  assert.equal(JSON.parse(await read(root, 'package.json')).scripts[script], 'mio');
  for (const args of [['sync', '--adopt'], ['bootstrap', '--adopt', '--adopt-project-seeds', 'x.json']]) {
    assert.match(cli(...args, '--target', root).stderr, /CLI_ADOPTION_SCOPE/);
  }
});
