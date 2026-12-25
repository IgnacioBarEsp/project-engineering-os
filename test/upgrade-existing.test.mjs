import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { PINNED_OPENSPEC_VERSION } from '../blueprint/core/project-constructor/toolchain.mjs';
import { CONSTRUCTOR_VERSION as NEW, PACKAGE_NAME as PEOS } from '../src/constants.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(path.join(tmpdir(), 'project os upgrade-'));
const OLD = '0.5.0';
const TOOLS = '.project-os/toolchain';
const OPENSPEC = '@fission-ai/openspec';
const SPEC = PINNED_OPENSPEC_VERSION;
const PIN = `npm install -D -E ${PEOS}@${NEW}`;
const PIN_TOOLS = `npm install -D -E --ignore-scripts --prefix "${TOOLS}" ${PEOS}@${NEW}`;
const ALL = `${PEOS}@${NEW} ${OPENSPEC}@${SPEC}`;
const LAUNCHER = '.project-constructor/project-os.mjs';
const LOCAL = /^(?:\.git|node_modules|\.project-constructor\/(?:opsx-)?transactions)$|\/node_modules$/;
let count = 0;
let env;
let server;

// Sin bloquear: el registro responde desde este mismo proceso.
const execute = (cwd, command, args = [], options = {}) => new Promise((done, fail) => {
  const child = spawn(command, args, { cwd, env, windowsHide: true, ...options });
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => { out += text; });
  child.on('error', fail).on('close', (code) => done({ code, out }));
});
const peos = (root, ...args) => execute(root, process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), ...args]);
const launcher = (root, ...args) => execute(root, process.execPath, [LAUNCHER, ...args]);
const git = (root, ...args) => execute(root, 'git', ['-c', 'core.longpaths=true', '-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args]);
const save = async (root) => {
  await git(root, 'add', '-A');
  const { code, out } = await git(root, 'commit', '--no-verify', '-qm', 'x');
  assert.equal(code, 0, out);
};
// Lo que hace la persona: copiar lo que salió entre comillas invertidas y ejecutarlo.
const follow = async (root, { out }, expected) => {
  assert.ok(out.includes(`\`${expected}\``), out);
  const result = await execute(root, expected, [], { shell: true });
  assert.equal(result.code, 0, result.out);
};

const json = (root, file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const write = (root, file, value) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
};
const installed = (root, tools = '.') => json(root, `${tools}/node_modules/${PEOS}/package.json`).version;
// Todo el proyecto, byte a byte, menos lo que Git no guarda.
const snapshot = (root, folder = '') => Object.assign({}, ...readdirSync(path.join(root, folder), { withFileTypes: true }).map((entry) => {
  const file = path.posix.join(folder, entry.name);
  if (LOCAL.test(file)) return {};
  return entry.isDirectory() ? snapshot(root, file) : { [file]: readFileSync(path.join(root, file), 'latin1') };
}));

// npm contra un registro local con dos versiones: la vieja no conoce los comandos nuevos y da todo por bueno.
// Y con un OpenSpec que solo existe: aquí importa que esté instalado, no lo que hace.
before(async () => {
  const registry = path.join(workspace, 'registro');
  const old = `const [command] = process.argv.slice(2);
if (command === 'sync') console.log('[IN_SYNC] sync');
else { console.error('[FAIL] COMMAND_UNKNOWN: Comando desconocido: ' + command); process.exitCode = 2; }
`;
  const packages = [
    [PEOS, NEW, 'bin/project-os.mjs', `await import(${JSON.stringify(pathToFileURL(path.join(packageRoot, 'bin/project-os.mjs')).href)});\n`],
    [PEOS, OLD, 'bin/project-os.mjs', old],
    [OPENSPEC, SPEC, 'bin/openspec.js', ''],
    [OPENSPEC, '1.5.0', 'bin/openspec.js', ''],
  ].map(([name, version, bin, content]) => {
    const folder = path.join(registry, name, version);
    mkdirSync(path.join(folder, 'package/bin'), { recursive: true });
    writeFileSync(path.join(folder, 'package/package.json'), JSON.stringify({ name, version, bin: { [path.parse(bin).name]: bin } }));
    writeFileSync(path.join(folder, 'package', bin), content);
    assert.equal(spawnSync('tar', ['-czf', 'package.tgz', 'package'], { cwd: folder }).status, 0);
    return { bin, name, tarball: readFileSync(path.join(folder, 'package.tgz')), version };
  });
  server = createServer((request, response) => {
    const url = decodeURIComponent(request.url);
    const file = packages.find(({ name, version }) => url === `/${name}/-/${path.posix.basename(name)}-${version}.tgz`);
    if (file) return response.end(file.tarball);
    const found = packages.filter(({ name }) => url === `/${name}`);
    if (found.length === 0) return response.writeHead(404).end('{}');
    return response.end(JSON.stringify({
      name: found[0].name,
      'dist-tags': { latest: found[0].version },
      versions: Object.fromEntries(found.map(({ bin, name, tarball, version }) => [version, {
        name, version, bin: { [path.parse(bin).name]: bin }, dist: {
          integrity: `sha512-${createHash('sha512').update(tarball).digest('base64')}`,
          tarball: `http://127.0.0.1:${server.address().port}/${name}/-/${path.posix.basename(name)}-${version}.tgz`,
        },
      }])),
    }));
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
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

const manifest = (range) => ({ name: 'mi-web', private: true, ...(range ? { devDependencies: { [PEOS]: range } } : {}) });

// Un proyecto que ya tenía PEOS en `version`, instalado de verdad en la raíz o en su propia carpeta.
async function project({ isolated = false, spec = SPEC, version = OLD, rootDeclares = !isolated } = {}) {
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
  // Solo lo que PEOS usa: el registro local no tiene lo demás.
  const { scripts } = json(root, 'package.json');
  write(root, 'package.json', { ...manifest(), scripts });
  if (isolated) {
    rmSync(path.join(root, TOOLS, 'package-lock.json'));
    write(root, `${TOOLS}/package.json`, { private: true });
    assert.equal((await execute(root, `npm install -D -E --prefix "${TOOLS}" ${PEOS}@${version} ${OPENSPEC}@${spec}`, [], { shell: true })).code, 0);
  }
  if (rootDeclares) {
    if (isolated) rmSync(path.join(root, 'pnpm-lock.yaml'));
    assert.equal((await execute(root, `npm install -D -E ${PEOS}@${version} ${OPENSPEC}@${spec}`, [], { shell: true })).code, 0);
  }
  await save(root);
  return root;
}

test('con las herramientas aparte, upgrade se detiene sin escribir y su comando lo resuelve', { timeout: 180_000 }, async () => {
  const root = await project({ isolated: true });
  const original = snapshot(root);
  let stopped;
  for (const mode of ['--check', '--apply']) {
    stopped = await peos(root, 'upgrade', mode);
    assert.equal(stopped.code, 2, stopped.out);
    assert.match(stopped.out, new RegExp(`TOOLCHAIN_OUTDATED: Las herramientas de PEOS en ${TOOLS} no están listas: falta fijar o instalar ${PEOS} ${NEW} \\(hay ${OLD}\\)\\.[\\s\\S]*repite el comando\\. No se escribió nada\\.`));
    assert.deepEqual(snapshot(root), original);
  }
  await follow(root, stopped, PIN_TOOLS);

  // Fijada pero sin instalar, como en un clon nuevo: basta con el lock.
  rmSync(path.join(root, TOOLS, 'node_modules'), { recursive: true });
  const missing = await peos(root, 'upgrade', '--apply');
  assert.ok(missing.out.includes(`${PEOS} ${NEW} y ${OPENSPEC} ${SPEC}.`), missing.out);
  await follow(root, missing, `npm ci --ignore-scripts --prefix "${TOOLS}"`);

  const applied = await peos(root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.match(applied.out, /Falta: 1\) pnpm run project-os:check 2\)/, 'la raíz no usa npm: no hay nada que instalar en ella');
  assert.equal(existsSync(path.join(root, 'package-lock.json')), false);
  assert.equal(snapshot(root)['package.json'], original['package.json']);
  for (const args of [['hooks'], ['status'], ['sync', '--check'], ['upgrade', '--check']]) {
    const result = await launcher(root, ...args);
    assert.equal(result.code, 0, `${args}: ${result.out}`);
  }
  assert.match((await launcher(root, 'gate', '--base', 'main')).out, /huella/);
});

test('con las herramientas aparte y PEOS también en la raíz, quedan las dos al día', { timeout: 180_000 }, async () => {
  const root = await project({ isolated: true, rootDeclares: true });
  await follow(root, await peos(root, 'upgrade', '--apply'), PIN_TOOLS);
  const applied = await peos(root, 'upgrade', '--apply');
  assert.match(applied.out, /Falta: 1\) npm ci 2\) npm run project-os:check/);
  assert.equal((await execute(root, 'npm ci', [], { shell: true })).code, 0);
  assert.deepEqual([installed(root), installed(root, TOOLS)], [NEW, NEW]);
  assert.equal((await execute(root, 'npm run project-os:sync:check', [], { shell: true })).code, 0);
  assert.equal((await launcher(root, 'hooks')).code, 0);

  // Al revertir hay que devolver las dos.
  const reverted = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(applied.out)[1]);
  await follow(root, reverted, PIN_TOOLS.replace(NEW, OLD));
  await follow(root, reverted, 'npm ci');
  assert.deepEqual([installed(root), installed(root, TOOLS)], [OLD, OLD]);

  // Sin lock de npm en la raíz, PEOS no puede fijarla: lo hace el gestor del proyecto.
  assert.equal((await execute(root, PIN_TOOLS, [], { shell: true })).code, 0);
  rmSync(path.join(root, 'package-lock.json'));
  write(root, 'pnpm-lock.yaml', '');
  const original = snapshot(root);
  const foreign = await peos(root, 'upgrade', '--apply');
  assert.equal(foreign.code, 2, foreign.out);
  assert.ok(foreign.out.includes(`\`pnpm add -D -E ${PEOS}@${NEW}\``), foreign.out);
  assert.deepEqual(snapshot(root), original);
  write(root, 'package.json', { ...json(root, 'package.json'), devDependencies: { [PEOS]: NEW } });
  const last = await peos(root, 'upgrade', '--apply');
  assert.equal(last.code, 0, last.out);
  write(root, `node_modules/${PEOS}/package.json`, { version: NEW });
  const undone = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(last.out)[1]);
  assert.ok(undone.out.includes(`\`pnpm add -D -E ${PEOS}@${OLD}\``), undone.out);
  assert.doesNotMatch(undone.out, /`npm (?:ci|install)(?! -D -E --ignore-scripts --prefix)/, 'la raíz es del otro gestor: no se manda npm ahí');
});

test('adoptar con una versión vieja fijada se detiene y dice el comando', { timeout: 180_000 }, async () => {
  const root = path.join(workspace, 'fijado');
  mkdirSync(root);
  await git(root, 'init', '-q', '-b', 'main');
  write(root, '.gitignore', 'node_modules/\n');
  write(root, 'package.json', manifest(OLD));
  await save(root);
  const original = snapshot(root);
  for (const mode of [['--dry-run'], []]) {
    const stopped = await peos(root, 'bootstrap', '--adopt', ...mode);
    assert.equal(stopped.code, 2, stopped.out);
    assert.match(stopped.out, new RegExp(`Tu package\\.json fija PEOS ${OLD} y hace falta ${NEW}[\\s\\S]*commit y repite`));
    assert.deepEqual(snapshot(root), original);
    if (mode.length === 0) await follow(root, stopped, `npm install -D -E ${ALL}`);
  }
  await save(root);
  // Lo que deja \`npm install\` sin -E es la misma versión.
  write(root, 'package.json', manifest(`^${NEW}`));
  await save(root);
  const adopted = await peos(root, 'bootstrap', '--adopt');
  assert.equal(adopted.code, 0, adopted.out);
  assert.doesNotMatch(adopted.out, new RegExp(`Se conserva tu ${PEOS}`));
  assert.equal(json(root, 'package.json').devDependencies[PEOS], `^${NEW}`);

  // Con otro gestor las herramientas van aparte: la versión de la raíz no decide nada.
  write(root, 'package.json', manifest(OLD));
  rmSync(path.join(root, '.project-constructor'), { recursive: true });
  rmSync(path.join(root, 'package-lock.json'));
  write(root, 'pnpm-lock.yaml', '');
  assert.doesNotMatch((await peos(root, 'bootstrap', '--adopt', '--dry-run')).out, /ADOPTION_VERSION_PINNED/);
});

test('lo que ya escribió npm no choca ni cuenta como deriva', { timeout: 180_000 }, async () => {
  const root = await project();
  assert.equal((await execute(root, `npm install -D ${PEOS}@${NEW}`, [], { shell: true })).code, 0);
  assert.equal(json(root, 'package.json').devDependencies[PEOS], `^${NEW}`);
  const written = ['package.json', 'package-lock.json'].map((file) => snapshot(root)[file]);
  assert.match(written[1], /"integrity"/);
  const applied = await peos(root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.match(applied.out, /Falta: 1\) npm run project-os:check 2\)/, 'ya está instalada');
  assert.deepEqual(['package.json', 'package-lock.json'].map((file) => snapshot(root)[file]), written);
  assert.equal((await peos(root, 'upgrade', '--check')).code, 0);

  // Reordenar no es cambiar.
  const lock = json(root, 'package-lock.json');
  write(root, 'package-lock.json', { packages: lock.packages, ...Object.fromEntries(Object.entries(lock).reverse()) });
  assert.equal((await peos(root, 'upgrade', '--check')).code, 0);

  // Y cuando sí hay que fijarla, el archivo conserva su orden, su sangría y sus saltos de línea.
  const state = json(root, '.project-constructor/state.json');
  write(root, '.project-constructor/state.json', { ...state, packageVersion: OLD });
  const own = `{\r\n\t"private": true,\r\n\t"dependencies": {\r\n\t\t"${PEOS}": "~${OLD}",\r\n\t\t"${OPENSPEC}": "${SPEC}"\r\n\t},\r\n\t"name": "mi-web"\r\n}\r\n`;
  write(root, 'package.json', own);
  assert.equal((await peos(root, 'upgrade', '--apply')).code, 0);
  assert.equal(snapshot(root)['package.json'],
    `{\r\n\t"private": true,\r\n\t"dependencies": {\r\n\t\t"${OPENSPEC}": "${SPEC}"\r\n\t},\r\n\t"name": "mi-web",\r\n\t"devDependencies": {\r\n\t\t"${PEOS}": "${NEW}"\r\n\t}\r\n}\r\n`);
});

test('si upgrade no puede empezar, imprime el comando que sigue', { timeout: 180_000 }, async () => {
  const root = await project();
  const stops = async (code) => {
    const original = snapshot(root);
    const stopped = await peos(root, 'upgrade', '--apply');
    assert.equal(stopped.code, 2, stopped.out);
    assert.match(stopped.out, new RegExp(`${code}[\\s\\S]*No se escribió nada`));
    assert.deepEqual(snapshot(root), original);
    return stopped;
  };
  write(root, 'package.json', { ...json(root, 'package.json'), devDependencies: { [OPENSPEC]: SPEC, [PEOS]: '0.4.0' } });
  await follow(root, await stops('UPGRADE_DEPENDENCY_COLLISION'), PIN);
  rmSync(path.join(root, 'package-lock.json'));
  await follow(root, await stops('UPGRADE_LOCKFILE_UNUSABLE'), `npm install -D -E ${ALL}`);

  // Un archivo de PEOS editado por su dueño: mover su versión basta, y se conserva.
  const [governed, own] = ['.github/workflows/project-constructor.yml', '.github/workflows/mio.yml'];
  write(root, governed, `${snapshot(root)[governed]}# mi cambio\n`);
  const edited = snapshot(root);
  const refused = await peos(root, 'upgrade', '--apply');
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /project-constructor\.yml[\s\S]*Mueve tu versión a otro archivo y repite el comando/);
  assert.deepEqual(snapshot(root), edited);
  renameSync(path.join(root, governed), path.join(root, own));
  assert.equal((await peos(root, 'upgrade', '--apply')).code, 0);
  assert.equal(snapshot(root)[own], edited[governed]);
  assert.doesNotMatch(snapshot(root)[governed], /mi cambio/);

  // Aún sin PEOS: el comando es el de agregarlo. Lo ejecuta este mismo CLI, sin pasar por npx.
  rmSync(path.join(root, '.project-constructor'), { recursive: true });
  const fresh = await peos(root, 'upgrade', '--check');
  assert.equal(fresh.code, 2);
  const [, args] = new RegExp(`\`npx --yes ${PEOS}@${NEW} (bootstrap --target \\. --adopt)\``).exec(fresh.out) ?? [];
  assert.ok(args, fresh.out);
  await save(root);
  assert.equal((await peos(root, ...args.split(' '))).code, 0);
  const again = await peos(root, 'bootstrap', '--adopt');
  assert.equal(again.code, 0, again.out);
});

test('con herramientas viejas nada sale en verde y todo dice el mismo comando', { timeout: 180_000 }, async () => {
  for (const isolated of [false, true]) {
    const root = await project({ isolated, version: NEW });
    const command = isolated ? PIN_TOOLS : PIN;
    const current = await peos(root, 'sync', '--check');
    assert.equal(current.code, 0, current.out);
    // Alguien vuelve a instalar la vieja.
    assert.equal((await execute(root, command.replace(NEW, OLD), [], { shell: true })).code, 0);
    const original = snapshot(root);
    for (const args of [['sync', '--check'], ['sync'], ['bootstrap']]) {
      const stale = await peos(root, ...args);
      assert.equal(stale.code, 2, `${args}: ${stale.out}`);
      assert.ok(stale.out.includes(`\`${command}\``), stale.out);
    }
    for (const args of [['hooks'], ['status'], ['gate', '--base', 'main']]) {
      const stale = await launcher(root, ...args);
      assert.equal(stale.code, 2, `${args}: ${stale.out}`);
      assert.ok(stale.out.includes(`PEOS ${OLD} está instalado y este proyecto usa ${NEW}; ejecuta \`${command}\`.`), stale.out);
    }
    assert.ok((await launcher(root, 'session-start')).out.includes(command));
    const commit = await launcher(root, 'gate', '--staged');
    assert.equal(commit.code, 0, 'un commit no se detiene por esto');
    assert.ok(commit.out.startsWith('AVISO Este commit no se revisó; lo hará la CI. PEOS'), commit.out);
    assert.deepEqual(snapshot(root), original);

    // Con archivos distintos manda la deriva, como siempre.
    rmSync(path.join(root, 'CLAUDE.md'));
    assert.equal((await peos(root, 'sync', '--check')).code, 1);
    await follow(root, commit, command);
    assert.equal((await peos(root, 'sync')).code, 0);
    assert.equal((await launcher(root, 'hooks')).code, 0);
  }
});

test('rollback devuelve cada byte, dice qué reinstalar y nada de eso entra en Git', { timeout: 180_000 }, async () => {
  const root = await project();
  rmSync(path.join(root, '.project-constructor/transactions/.gitignore'), { force: true });
  rmSync(path.join(root, '.project-constructor/opsx-transactions'), { force: true, recursive: true });
  write(root, '.project-constructor/opsx-transactions/1/journal.json', '{}');
  write(root, '.gitignore', 'node_modules/\n');
  await save(root);
  const original = snapshot(root);
  const adopted = await peos(root, 'bootstrap', '--adopt');
  assert.equal(adopted.code, 2);
  const [, upgrade] = new RegExp(`para actualizarlo ejecuta \`npx --yes ${PEOS}@${NEW} (upgrade --target \\. --apply)\``).exec(adopted.out) ?? [];
  assert.ok(upgrade, adopted.out);
  const applied = await peos(root, ...upgrade.split(' '));
  assert.match(applied.out, /Falta: 1\) npm ci 2\)/);
  assert.doesNotMatch((await git(root, 'status', '--porcelain', '-uall')).out, /transactions/);
  const undo = ['rollback', '--transaction', /Transacción: (\S+)/.exec(applied.out)[1]];
  const early = await peos(root, ...undo);
  assert.doesNotMatch(early.out, /Falta un paso/, 'aún está instalada la versión que vuelve');
  assert.deepEqual(snapshot(root), original);

  const repeated = await peos(root, 'upgrade', '--apply');
  assert.equal((await execute(root, 'npm ci', [], { shell: true })).code, 0);
  const reverted = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(repeated.out)[1]);
  assert.match(reverted.out, new RegExp(`Falta un paso: está instalado PEOS ${NEW} y el proyecto volvió a ${OLD}`));
  assert.deepEqual(snapshot(root), original);
  await follow(root, reverted, 'npm ci');
  assert.equal(installed(root), OLD);
  assert.deepEqual(snapshot(root), original, 'instalar tampoco cambia el lock devuelto');

  // Con la configuración rota no se sabe qué reinstalar, pero revertir funciona igual.
  const third = await peos(root, 'upgrade', '--apply');
  write(root, '.project-constructor/config.json', '{');
  assert.equal((await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(third.out)[1])).code, 0);
});

test('un recibo de CI de otro workflow avisa y no falla', { timeout: 180_000 }, async () => {
  const root = await project({ version: NEW });
  const receipt = '.project-os/evidence/ci-local.json';
  write(root, receipt, { schemaVersion: '1.0.0', configHash: 'otro', status: 'PASS' });
  const { out } = await peos(root, 'doctor', '--json');
  const execution = JSON.parse(out).results.find(({ id }) => id === 'ci.execution');
  assert.equal(execution.status, 'WARN');
  assert.ok(execution.remediation.includes(`Borra ${receipt}`), execution.remediation);
});
