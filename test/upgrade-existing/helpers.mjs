import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { PINNED_OPENSPEC_VERSION } from '../../blueprint/core/project-constructor/toolchain.mjs';
import { CONSTRUCTOR_VERSION as NEW, PACKAGE_NAME as PEOS } from '../../src/constants.mjs';

export { NEW, PEOS };

export const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const workspace = mkdtempSync(path.join(tmpdir(), 'project os upgrade-'));
export const OLD = '0.5.0';
export const TOOLS = '.project-os/toolchain';
export const OPENSPEC = '@fission-ai/openspec';
export const SPEC = PINNED_OPENSPEC_VERSION;
export const PIN = `npm install -D -E ${PEOS}@${NEW}`;
export const PIN_TOOLS = `npm install -D -E --ignore-scripts --prefix "${TOOLS}" ${PEOS}@${NEW}`;
export const ALL = `${PEOS}@${NEW} ${OPENSPEC}@${SPEC}`;
export const CONTRACT = '.project-os/openspec-ownership.json';
const LAUNCHER = '.project-constructor/project-os.mjs';
const LOCAL = /^(?:\.git|node_modules|\.project-constructor\/(?:opsx-)?transactions)$|\/node_modules$/;
let count = 0;
let env;
let server;

// Sin bloquear: el registro responde desde este mismo proceso.
export const execute = (cwd, command, args = [], options = {}) => new Promise((done, fail) => {
  const child = spawn(command, args, { cwd, env, windowsHide: true, ...options });
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => { out += text; });
  child.on('error', fail).on('close', (code) => done({ code, out }));
});
export const peos = (root, ...args) => execute(root, process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), ...args]);
export const launcher = (root, ...args) => execute(root, process.execPath, [LAUNCHER, ...args]);
export const git = (root, ...args) => execute(root, 'git', ['-c', 'core.longpaths=true', '-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args]);
export const save = async (root) => {
  await git(root, 'add', '-A');
  const { code, out } = await git(root, 'commit', '--no-verify', '-qm', 'x');
  assert.equal(code, 0, out);
};
// Lo que hace la persona: copiar lo que salió entre comillas invertidas y ejecutarlo.
export const follow = async (root, { out }, expected) => {
  assert.ok(out.includes(`\`${expected}\``), out);
  const result = await execute(root, expected, [], { shell: true });
  assert.equal(result.code, 0, result.out);
};

export const json = (root, file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
export const write = (root, file, value) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
};
// Los módulos van en .txt: `node --test` ejecutaría un .mjs de esta carpeta.
export const former = (file) => readFileSync(path.join(packageRoot, 'test/fixtures/seeds-1.0.0', file), 'utf8').replaceAll('\r\n', '\n');
export const installed = (root, tools = '.') => json(root, `${tools}/node_modules/${PEOS}/package.json`).version;
// Todo el proyecto, byte a byte, menos lo que Git no guarda.
export const snapshot = (root, folder = '') => Object.assign({}, ...readdirSync(path.join(root, folder), { withFileTypes: true }).map((entry) => {
  const file = path.posix.join(folder, entry.name);
  if (LOCAL.test(file)) return {};
  return entry.isDirectory() ? snapshot(root, file) : { [file]: readFileSync(path.join(root, file), 'latin1') };
}));

const packages = [];
/** Agrega un paquete al registro local, o lo cambia, y devuelve su huella. */
export function publish(name, version, { bin = 'bin/nada.js', content = '', dependencies = {} } = {}) {
  const folder = path.join(workspace, 'registro', name, version);
  mkdirSync(path.join(folder, 'package/bin'), { recursive: true });
  const manifest = { name, version, bin: { [path.parse(bin).name]: bin }, dependencies };
  writeFileSync(path.join(folder, 'package/package.json'), JSON.stringify(manifest));
  writeFileSync(path.join(folder, 'package', bin), `#!/usr/bin/env node\n${content}`); // Sin esa línea, `npx` no lo corre.
  assert.equal(spawnSync('tar', ['-czf', 'package.tgz', 'package'], { cwd: folder }).status, 0);
  const tarball = readFileSync(path.join(folder, 'package.tgz'));
  const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
  const known = packages.findIndex((item) => item.name === name && item.version === version);
  packages.splice(known < 0 ? packages.length : known, 1, { integrity, manifest, name, tarball, version });
  return integrity;
}

// npm contra un registro local con dos versiones: la vieja no conoce los comandos nuevos y da todo por bueno.
// Y con un OpenSpec que solo existe: aquí importa que esté instalado, no lo que hace.
before(async () => {
  const old = `const [command] = process.argv.slice(2);
if (command === 'sync') console.log('[IN_SYNC] sync');
else { console.error('[FAIL] COMMAND_UNKNOWN: Comando desconocido: ' + command); process.exitCode = 2; }
`;
  publish(PEOS, NEW, { bin: 'bin/project-os.mjs', content: `await import(${JSON.stringify(pathToFileURL(path.join(packageRoot, 'bin/project-os.mjs')).href)});\n` });
  publish(PEOS, OLD, { bin: 'bin/project-os.mjs', content: old });
  for (const version of [SPEC, '1.5.0']) publish(OPENSPEC, version, { bin: 'bin/openspec.js' });
  server = createServer((request, response) => {
    const url = decodeURIComponent(request.url);
    const file = packages.find(({ name, version }) => url === `/${name}/-/${path.posix.basename(name)}-${version}.tgz`);
    if (file) return response.end(file.tarball);
    const found = packages.filter(({ name }) => url === `/${name}`);
    if (found.length === 0) return response.writeHead(404).end('{}');
    return response.end(JSON.stringify({
      name: found[0].name,
      'dist-tags': { latest: found[0].version },
      versions: Object.fromEntries(found.map(({ integrity, manifest: own, name, version }) => [version, {
        ...own, dist: { integrity, tarball: `http://127.0.0.1:${server.address().port}/${name}/-/${path.posix.basename(name)}-${version}.tgz` },
      }])),
    }));
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  server.unref(); // `node --test` corre también este archivo, sin pruebas: sin esto no terminaría nunca.
  env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$|npm_)/i.test(name))),
    npm_config_audit: 'false',
    npm_config_cache: path.join(workspace, 'cache'),
    npm_config_fund: 'false',
    npm_config_registry: `http://127.0.0.1:${server.address().port}/`,
    npm_config_update_notifier: 'false',
  };
});
after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(workspace, { force: true, maxRetries: 3, recursive: true });
});

export const manifest = (range) => ({ name: 'mi-web', private: true, ...(range ? { devDependencies: { [PEOS]: range } } : {}) });

// Un proyecto que ya tenía PEOS en `version`, instalado de verdad en la raíz o en su propia carpeta.
export async function project({ isolated = false, spec = SPEC, version = OLD, rootDeclares = !isolated } = {}) {
  const root = path.join(workspace, `mi proyecto ${count += 1}`);
  mkdirSync(root);
  await git(root, 'init', '-q', '-b', 'main');
  await git(root, 'config', 'core.autocrlf', 'false');
  write(root, 'package.json', manifest());
  if (isolated) write(root, 'pnpm-lock.yaml', '');
  await save(root);
  const adopted = await peos(root, 'bootstrap', '--adopt');
  assert.equal(adopted.code, 0, adopted.out);
  const state = json(root, '.project-constructor/state.json');
  write(root, '.project-constructor/state.json', { ...state, packageVersion: version });
  // Solo lo que PEOS usa: el registro local no tiene lo demás. Con `spec` en null, sin OpenSpec.
  const { scripts } = json(root, 'package.json');
  write(root, 'package.json', { ...manifest(), scripts });
  if (isolated) {
    rmSync(path.join(root, TOOLS, 'package-lock.json'));
    write(root, `${TOOLS}/package.json`, { private: true });
    assert.equal((await execute(root, `npm install -D -E --prefix "${TOOLS}" ${PEOS}@${version}${spec ? ` ${OPENSPEC}@${spec}` : ''}`, [], { shell: true })).code, 0);
  }
  if (rootDeclares) {
    if (isolated) rmSync(path.join(root, 'pnpm-lock.yaml'));
    assert.equal((await execute(root, `npm install -D -E ${PEOS}@${version}${spec ? ` ${OPENSPEC}@${spec}` : ''}`, [], { shell: true })).code, 0);
  }
  await save(root);
  return root;
}
