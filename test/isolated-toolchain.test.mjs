import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Ajv from 'ajv';
import { inspectLocalPackage, inspectTools, projectManager, readProjectManifest, resolveLocalToolchain, resolvePinnedOpenSpec, validateToolchainRoot } from '../blueprint/core/project-constructor/toolchain.mjs';
import { checkLocalOpenSpec } from '../src/opsx-check.mjs';
import { runBootstrapOrSync } from '../src/commands.mjs';

const name = '@fission-ai/openspec';
const contract = { package: name, version: '1.6.0' };
const selected = '.project-os/toolchain';
async function write(root, relative, content) {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}
async function json(root, relative, value) { await write(root, relative, JSON.stringify(value)); }
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'project-os-toolchain-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('project-os-toolchain-'));
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(path.join(root, '.project-constructor'));
  for (const file of ['openspec.mjs', 'run.mjs', 'toolchain.mjs']) {
    await cp(new URL(`../blueprint/core/project-constructor/${file}`, import.meta.url), path.join(root, '.project-constructor', file));
  }
  return root;
}
async function install(root, location = '.') {
  const target = path.join(root, location);
  await json(target, 'package.json', { name: 'engineering-tools', devDependencies: { [name]: '1.6.0' } });
  await json(target, 'package-lock.json', { name: 'engineering-tools', lockfileVersion: 3, packages: { [`node_modules/${name}`]: { version: '1.6.0' } } });
  await json(target, `node_modules/${name}/package.json`, { name, version: '1.6.0' });
  await write(target, `node_modules/${name}/bin/openspec.js`, `console.log(${JSON.stringify(location)});`);
}
async function snapshot(root, relative = '') {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  const output = {};
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(output, await snapshot(root, child));
    else output[child] = createHash('sha256').update(await readFile(path.join(root, child))).digest('hex');
  }
  return output;
}
function invoke(root) {
  return spawnSync(process.execPath, [path.join(root, '.project-constructor/openspec.mjs'), '--version'], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10_000,
  });
}

test('isolated wrapper and read-only check select the same entry; switching preserves both installations', async t => {
  const root = await fixture(t);
  await install(root);
  await install(root, selected);
  const initial = await snapshot(root);
  for (const choice of [selected, '.', selected]) {
    await json(root, '.project-constructor/config.json', choice === '.' ? {} : { toolchainRoot: choice });
    const before = await snapshot(root);
    const location = resolveLocalToolchain(root);
    assert.equal(location.relative, choice);
    const checked = await checkLocalOpenSpec(root, contract);
    assert.equal(checked.status, 'PASS', checked.cause);
    assert.equal(checked.evidence.bin, resolvePinnedOpenSpec(root));
    const execution = invoke(root);
    assert.equal(execution.status, 0, execution.stderr);
    assert.equal(execution.stdout.trim(), choice);
    assert.deepEqual(await snapshot(root), before);
  }
  const final = await snapshot(root);
  delete final[path.join('.project-constructor', 'config.json')];
  assert.deepEqual(final, initial);
});

test('explicit missing installation never falls back to a healthy product-root package', async t => {
  const root = await fixture(t);
  await install(root);
  await json(root, '.project-constructor/config.json', { toolchainRoot: selected });
  await json(root, '.project-constructor/state.json', { packageVersion: '1.10.0' });
  const before = await snapshot(root);
  const checked = await checkLocalOpenSpec(root, contract);
  assert.equal(checked.status, 'FAIL');
  assert.match(checked.cause, /missing/);
  const execution = invoke(root);
  assert.equal(execution.status, 1);
  assert.equal(execution.stdout, '');
  assert.match(execution.stderr, /no está verificado/);
  assert.match(execution.stderr, /Ejecuta `npm install -D -E --ignore-scripts --prefix "\.project-os\/toolchain" create-project-engineering-os@1\.10\.0 @fission-ai\/openspec@1\.6\.0`/);
  assert.deepEqual(await snapshot(root), before);
});

test('declared, locked and installed identity, and the actual entry are all required', async t => {
  const root = await fixture(t);
  await json(root, '.project-constructor/config.json', { toolchainRoot: selected });
  const target = path.join(root, selected);
  for (const change of [
    () => json(target, 'package.json', { devDependencies: { [name]: '^1.6.0' } }),
    () => json(target, 'package-lock.json', { packages: { [`node_modules/${name}`]: { version: '1.5.0' } } }),
    () => json(target, `node_modules/${name}/package.json`, { name: 'unrelated', version: '1.6.0' }),
    () => json(target, `node_modules/${name}/package.json`, { name, version: '9.0.0' }),
    () => rm(path.join(target, `node_modules/${name}/bin/openspec.js`)),
  ]) {
    await install(root, selected);
    await change();
    await write(target, 'node_modules/.bin/openspec.cmd', 'a shim alone is not the package entry');
    const before = await snapshot(root);
    assert.equal((await checkLocalOpenSpec(root, contract)).status, 'FAIL');
    assert.equal(invoke(root).status, 1);
    assert.deepEqual(await snapshot(root), before);
  }
  await install(root, selected);
  assert.equal((await checkLocalOpenSpec(root, { ...contract, version: '9.0.0' })).status, 'FAIL');
  assert.equal((await checkLocalOpenSpec(root, { ...contract, package: 'unrelated' })).status, 'FAIL');
});

test('configuration is bounded and unsafe locations fail before constructor mutation', async t => {
  const root = await fixture(t);
  const git = spawnSync('git', ['init', '--quiet'], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(git.status, 0, git.stderr);
  for (const value of ['', '.', '..', '../outside', '/absolute', 'C:/tools', 'a\\b', 'a//b', 'a/./b', 'a/../b', '.git/tools', 'x/.PROJECT-CONSTRUCTOR', 'tools/', 'tools.', 'tools ', 'a\u0000b', 't"; echo PWNED; "', 'a$b', 'a`b', '%a%', 'a!b', null, 4, {}, 'a'.repeat(2049)]) {
    assert.throws(() => validateToolchainRoot(value), { code: 'TOOLCHAIN_LOCATION_INVALID' });
    await json(root, '.project-constructor/config.json', { toolchainRoot: value });
    const before = await snapshot(root);
    assert.equal((await checkLocalOpenSpec(root, contract)).status, 'FAIL');
    assert.equal(invoke(root).status, 1);
    await assert.rejects(runBootstrapOrSync({ targetRoot: root, command: 'sync', check: true }), /toolchainRoot/);
    assert.deepEqual(await snapshot(root), before);
  }
  for (const content of ['{invalid', '[]', 'null', JSON.stringify({ padding: 'x'.repeat(65536) })]) {
    await write(root, '.project-constructor/config.json', content);
    assert.throws(() => resolveLocalToolchain(root), { code: 'TOOLCHAIN_METADATA_INVALID' });
    assert.equal(invoke(root).status, 1);
  }
});

test('schema and runtime agree on portable location validation', async () => {
  const schema = JSON.parse(await readFile(new URL('../blueprint/schema/config.schema.json', import.meta.url)));
  const validate = new Ajv({ strict: true }).compile(schema.properties.toolchainRoot);
  for (const value of [selected, 'références/工具', 'tools-2/local', '.GIT/tools', 'a/.PROJECT-CONSTRUCTOR',
    'a\u2028b', 'a\u2029b', '', '.', '..', '../out', '/absolute', 'C:/tools', 'a\\b', 'a//b', 'a/./b', 'a/../b',
    'tools/', 'tools.', 'tools ', 'a\u0000b', 't"; echo PWNED; "', 'a$b', 'a`b', '%a%', 'a!b', null, 4, {}, 'a'.repeat(2049)]) {
    let accepted = true;
    try { validateToolchainRoot(value); } catch { accepted = false; }
    assert.equal(validate(value), accepted, JSON.stringify(value));
  }
});

test('root classification metadata is subject to the same bounded read as selected packages', async t => {
  const root = await fixture(t);
  await json(root, 'package.json', { name: 'create-project-engineering-os', padding: 'x'.repeat(16 * 1024 * 1024) });
  assert.throws(() => readProjectManifest(root), { code: 'TOOLCHAIN_METADATA_INVALID' });
});

test('linked selected locations and package entries outside the selected tree are rejected', async t => {
  const root = await fixture(t);
  const outside = await fixture(t);
  await install(outside);
  await mkdir(path.join(root, '.project-os'));
  await symlink(outside, path.join(root, selected), process.platform === 'win32' ? 'junction' : 'dir');
  await json(root, '.project-constructor/config.json', { toolchainRoot: selected });
  assert.throws(() => resolveLocalToolchain(root), { code: 'TOOLCHAIN_LOCATION_INVALID' });
  // Remove only this known link, not its target.
  await rm(path.join(root, selected));
  await install(root, selected);
  const packageRoot = path.join(root, selected, `node_modules/${name}`);
  await rm(path.join(packageRoot, 'bin/openspec.js'));
  await rmdir(path.join(packageRoot, 'bin'));
  await symlink(path.join(outside, `node_modules/${name}/bin`), path.join(packageRoot, 'bin'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => resolvePinnedOpenSpec(root), { code: 'TOOLCHAIN_PATH_UNSAFE' });
  assert.equal((await checkLocalOpenSpec(root, contract)).status, 'FAIL');
  assert.equal(invoke(root).status, 1);
});

test('metadata cannot impersonate a package through a link outside its selected installation', async t => {
  const root = await fixture(t);
  const outside = await fixture(t);
  await install(outside);
  await json(root, '.project-constructor/config.json', { toolchainRoot: selected });
  await mkdir(path.join(root, selected), { recursive: true });
  await symlink(path.join(outside, 'node_modules'), path.join(root, selected, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => inspectLocalPackage(resolveLocalToolchain(root), name, '1.6.0'), { code: 'TOOLCHAIN_PATH_UNSAFE' });
});

test('un solo cálculo dice qué herramientas hay y el comando que las corrige', async t => {
  const peos = 'create-project-engineering-os';
  const root = await realpath(await fixture(t));
  const put = async (location, { declared, locked, installed, field = 'devDependencies', openspec = '1.6.0' }) => {
    const target = path.join(root, location);
    await rm(path.join(target, 'node_modules'), { force: true, recursive: true });
    const versions = { [peos]: installed, ...(openspec ? { [name]: openspec } : {}) };
    await json(target, 'package.json', { [field]: { ...versions, [peos]: declared } });
    await json(target, 'package-lock.json', { packages: Object.fromEntries(Object.entries({ ...versions, [peos]: locked }).map(([tool, version]) => [`node_modules/${tool}`, { version }])) });
    for (const [tool, version] of Object.entries(versions)) await json(target, `node_modules/${tool}/package.json`, { name: tool, version });
    await write(target, `node_modules/${peos}/bin/project-os.mjs`, '');
    await write(target, `node_modules/${name}/bin/openspec.js`, '');
  };
  for (const isolated of [false, true]) {
    const location = isolated ? selected : '.';
    await json(root, '.project-constructor/config.json', isolated ? { toolchainRoot: selected } : {});
    await json(root, '.project-constructor/state.json', { packageVersion: '1.10.0' });
    // El comando vale desde donde se ejecutó este proceso, no desde el proyecto.
    const where = `${isolated ? ' --ignore-scripts' : ''} --prefix "${path.relative(process.cwd(), path.join(root, location)).replaceAll('\\', '/')}"`;
    const [pin, spec, restore] = [`npm install -D -E${where} ${peos}@1.10.0`, `npm install -D -E${where} ${name}@1.6.0`, `npm ci${where}`];
    for (const [state, command, outdated, ready, missing] of [
      [{ declared: '1.10.0', locked: '1.10.0', installed: '1.10.0' }, restore, false, true, []],
      [{ declared: '^1.10.0', locked: '1.10.0', installed: '1.10.0' }, restore, false, true, []],
      [{ declared: '~1.10.0', locked: '1.10.0', installed: '1.10.0', field: 'dependencies' }, restore, false, true, []],
      [{ declared: '1.10.0', locked: '1.10.0', installed: '1.9.0' }, restore, true, false, [`${peos} 1.10.0 (hay 1.9.0)`]],
      [{ declared: '1.10.0', locked: '1.9.0', installed: '1.10.0' }, pin, false, false, [`${peos} 1.10.0`]],
      [{ declared: '1.9.0', locked: '1.10.0', installed: '1.10.0' }, pin, false, false, [`${peos} 1.10.0`]],
      [{ declared: '*', locked: '1.10.0', installed: '1.11.0' }, pin, false, false, [`${peos} 1.10.0 (hay 1.11.0)`]],
      [{ declared: '1.10.0', locked: '1.10.0', installed: '1.10.0', openspec: '1.5.0' }, spec, false, false, [`${name} 1.6.0 (hay 1.5.0)`]],
      [{ declared: '1.9.0', locked: '1.9.0', installed: '1.9.0', openspec: null }, `${pin} ${name}@1.6.0`, true, false, [`${peos} 1.10.0 (hay 1.9.0)`, `${name} 1.6.0`]],
    ]) {
      await put(location, state);
      const tools = inspectTools(resolveLocalToolchain(root));
      assert.deepEqual([tools.command, tools.outdated, tools.ready, tools.installed, tools.missing], [command, outdated, ready, state.installed, missing], JSON.stringify(state));
      if (state.openspec === undefined) assert.equal(inspectLocalPackage(resolveLocalToolchain(root), peos, '1.10.0').ok, ready, JSON.stringify(state));
    }
    // Un registro ausente o alterado nunca llega al comando que alguien va a copiar.
    for (const packageVersion of [undefined, 'latest', '1.0.0 && calc', '1.0.0`']) {
      await json(root, '.project-constructor/state.json', { packageVersion });
      const tools = inspectTools(resolveLocalToolchain(root));
      assert.deepEqual([tools.command, tools.outdated, tools.version], [restore, false, null]);
    }
    await write(root, '.project-constructor/state.json', '{');
    await rm(path.join(root, location, 'package-lock.json'));
    await rm(path.join(root, location, 'node_modules'), { recursive: true });
    const bare = inspectTools(resolveLocalToolchain(root));
    assert.deepEqual([bare.command, bare.installed], [restore.replace('npm ci', 'npm install'), null]);
    // Con package.json roto npm falla siempre: se dice cuál es y no se ofrece ninguno.
    await write(path.join(root, location), 'package.json', '{\n<<<<<<< HEAD\n}');
    assert.throws(() => inspectTools(resolveLocalToolchain(root)), (error) => error.message.includes(`${isolated ? `${selected}/` : ''}package.json`)
      && error.message.includes('<<<<<<<') && !/npm/.test(error.message + error.remediation));
  }
});

test('en la raíz manda el gestor del proyecto, y su lock no lo lee PEOS', async t => {
  const root = await realpath(await fixture(t));
  await json(root, '.project-constructor/state.json', { packageVersion: '1.10.0' });
  const manifest = (version) => json(root, 'package.json', { devDependencies: { 'create-project-engineering-os': version, [name]: '1.6.0' } });
  for (const [tool, version] of [['create-project-engineering-os', '1.10.0'], [name, '1.6.0']]) await json(root, `node_modules/${tool}/package.json`, { name: tool, version });
  await write(root, 'node_modules/create-project-engineering-os/bin/project-os.mjs', '');
  await write(root, `node_modules/${name}/bin/openspec.js`, '');
  const folder = path.relative(process.cwd(), root).replaceAll('\\', '/');
  for (const [lock, manager, option] of [['pnpm-lock.yaml', 'pnpm', '--dir'], ['yarn.lock', 'yarn', '--cwd'], ['bun.lock', 'bun', '--cwd'], ['bun.lockb', 'bun', '--cwd']]) {
    await write(root, lock, '');
    await manifest('1.10.0');
    const ready = inspectTools(resolveLocalToolchain(root));
    assert.deepEqual([ready.ready, ready.command], [true, `${manager} install ${option} "${folder}"`]);
    assert.equal(invoke(root).status, 0, 'OpenSpec arranca sin package-lock.json');
    await manifest('1.9.0');
    assert.equal(inspectTools(resolveLocalToolchain(root)).command, `${manager} add -D -E ${option} "${folder}" create-project-engineering-os@1.10.0`);
    await rm(path.join(root, lock));
  }
  await write(root, 'yarn.lock', '');
  await write(root, 'package-lock.json', '{}');
  assert.equal(projectManager(root), 'npm', 'un lock viejo de otro gestor no decide');
  await json(root, 'package.json', { packageManager: 'pnpm@11.15.0' });
  assert.equal(projectManager(root), 'pnpm');
});
