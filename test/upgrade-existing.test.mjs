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
const CONTRACT = '.project-os/openspec-ownership.json';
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
// Los módulos van en .txt: `node --test` ejecutaría un .mjs de esta carpeta.
const former = (file) => readFileSync(path.join(packageRoot, 'test/fixtures/seeds-1.0.0', file), 'utf8').replaceAll('\r\n', '\n');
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
  write(root, '.gitignore', 'node_modules/\n');
  await save(root);
  const original = snapshot(root);
  const adopted = await peos(root, 'bootstrap', '--adopt');
  assert.equal(adopted.code, 2);
  const [, upgrade] = new RegExp(`para actualizarlo ejecuta \`npx --yes ${PEOS}@${NEW} (upgrade --target \\. --apply)\``).exec(adopted.out) ?? [];
  assert.ok(upgrade, adopted.out);
  // El .gitignore de 1.0.0 no nombra las de OpenSpec: Git las vería como archivos nuevos.
  write(root, '.project-constructor/opsx-transactions/1/journal.json', '{}');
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
  // Un recibo viejo no guardó de qué workflow era: no se afirma lo que no se sabe.
  assert.match(execution.remediation, /no dice que sea de este workflow/);
});

test('los módulos de PEOS se reemplazan aunque no haya registro, y nunca queda en verde un lanzador que no arranca', { timeout: 180_000 }, async () => {
  const root = await project({ version: NEW });
  const [tools, wrapper] = ['.project-constructor/toolchain.mjs', '.project-constructor/openspec.mjs'];
  const STATE = '.project-constructor/state.json';
  const current = snapshot(root);
  const restored = async () => {
    assert.deepEqual([snapshot(root)[tools], snapshot(root)[wrapper]], [current[tools], current[wrapper]]);
    const started = await launcher(root, 'hooks');
    assert.equal(started.code, 0, started.out);
    assert.equal((await peos(root, 'sync', '--check')).code, 0);
  };
  write(root, tools, former('toolchain.mjs.txt').replaceAll('\n', '\r\n'));
  write(root, wrapper, former('openspec.mjs.txt'));
  rmSync(path.join(root, STATE));
  await save(root);
  const adopted = await peos(root, 'bootstrap', '--adopt');
  assert.equal(adopted.code, 0, adopted.out);
  for (const file of [tools, wrapper]) assert.match(adopted.out, new RegExp(`\\nCambian \\(\\d+\\):[\\s\\S]*\\n {2}${file}: `));
  await restored();

  // Así lo dejó una adopción anterior: el módulo viejo, anotado como del proyecto.
  write(root, tools, former('toolchain.mjs.txt'));
  const state = json(root, STATE);
  const record = { ...state.files[tools], adopted: true, hash: createHash('sha256').update(former('toolchain.mjs.txt')).digest('hex'), owner: 'project' };
  write(root, STATE, { ...state, files: { ...state.files, [tools]: record } });
  assert.notEqual((await launcher(root, 'hooks')).code, 0);
  const seen = await peos(root, 'sync', '--check');
  assert.equal(seen.code, 1, seen.out);
  assert.match(seen.out, /toolchain\.mjs/);
  assert.equal((await peos(root, 'sync')).code, 0);
  await restored();

  // Si no es de ninguna versión publicada, no se sabe de quién es: se detiene y dice cuál mover.
  write(root, tools, `${former('toolchain.mjs.txt')}// mío\n`);
  rmSync(path.join(root, STATE));
  await save(root);
  const original = snapshot(root);
  const refused = await peos(root, 'bootstrap', '--adopt');
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /- \.project-constructor\/toolchain\.mjs: PEOS lo necesita con ese nombre[\s\S]*Mueve tu versión a otro archivo y repite el comando\. Las reglas/);
  assert.deepEqual(snapshot(root), original);
  renameSync(path.join(root, tools), path.join(root, 'mio.mjs'));
  await save(root);
  assert.equal((await peos(root, 'bootstrap', '--adopt')).code, 0);
  await restored();
});

test('listas son todas las herramientas que PEOS fija, no solo PEOS', { timeout: 180_000 }, async () => {
  for (const [isolated, spec] of [[true, null], [true, '1.5.0'], [false, '1.5.0']]) {
    const root = await project({ isolated, spec });
    const original = snapshot(root);
    const stopped = await peos(root, 'upgrade', '--apply');
    assert.equal(stopped.code, 2, stopped.out);
    assert.ok(stopped.out.includes(`${PEOS} ${NEW} (hay ${OLD}) y ${OPENSPEC} ${SPEC}${spec ? ` (hay ${spec})` : ''}.`), stopped.out);
    assert.deepEqual(snapshot(root), original);
    await follow(root, stopped, `npm install -D -E ${isolated ? `--ignore-scripts --prefix "${TOOLS}" ` : ''}${ALL}`);
    const applied = await peos(root, 'upgrade', '--apply');
    assert.equal(applied.code, 0, applied.out);
    assert.match(applied.out, /Falta: 1\) p?npm run project-os:check 2\)/, 'no queda nada por instalar');
  }
});

test('lo que manda el lanzador no estorba a rollback', { timeout: 180_000 }, async () => {
  const root = await project();
  const original = snapshot(root);
  const applied = await peos(root, 'upgrade', '--apply');
  for (const absent of [false, true]) {
    if (absent) rmSync(path.join(root, 'node_modules'), { recursive: true });
    await follow(root, await launcher(root, 'hooks'), 'npm ci');
  }
  const reverted = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(applied.out)[1]);
  assert.equal(reverted.code, 0, reverted.out);
  assert.deepEqual(snapshot(root), original);
});

test('con las herramientas aparte, los avisos sobre una semilla editada nombran rutas que existen', { timeout: 180_000 }, async () => {
  const root = await project({ isolated: true, version: NEW });
  write(root, CONTRACT, former('openspec-ownership.json').replace('TLDR.md', 'TLDR.md y NOTAS.md'));
  const applied = await peos(root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.doesNotMatch(applied.out, /npx project-os/);
  const [, command, bin] = /Después ejecuta `(node "([^"]+)" opsx-adapt --target \.)`/.exec(applied.out);
  assert.equal(bin, `${TOOLS}/node_modules/${PEOS}/bin/project-os.mjs`);
  assert.doesNotMatch((await execute(root, command, [], { shell: true })).out, /Cannot find module/);
  const [, template] = new RegExp(`está en ${TOOLS}/node_modules/${PEOS}/(\\S+\\.json)\\.`).exec(applied.out);
  assert.ok(existsSync(path.join(packageRoot, template)), template);
});

test('desde 0.1.x se renuevan el contrato y los scripts que nadie tocó, con upgrade y con --adopt', { timeout: 180_000 }, async () => {
  // Lo único que cambió entre 0.1.x y 0.2.0 fue cómo se llama a OpenSpec.
  const raw = 'npm exec --yes=false -- openspec';
  const contract = former('openspec-ownership.json').replaceAll('node ./.project-constructor/openspec.mjs', raw)
    .replace('"npm run openspec:init"', `"${raw} init --tools codex,claude,cursor,github-copilot,opencode"`).replace('"npm run openspec:update"', `"${raw} update"`);
  for (const adopt of [false, true]) {
    const root = await project({ version: adopt ? NEW : OLD });
    const [current, seeded] = [json(root, 'package.json').scripts, snapshot(root)[CONTRACT]];
    const own = 'npm exec --yes=false -- openspec list';
    write(root, 'package.json', readFileSync(path.join(root, 'package.json'), 'utf8')
      .replaceAll('"node ./.project-constructor/openspec.mjs ', `"${raw} `).replace('"scripts": {', `"scripts": {\n    "mio": "${own}",`));
    assert.equal(json(root, 'package.json').scripts['openspec:update'], `${raw} update`);
    write(root, CONTRACT, contract);
    if (adopt) rmSync(path.join(root, '.project-constructor/state.json'));
    await save(root);
    const done = await peos(root, ...(adopt ? ['bootstrap', '--adopt'] : ['upgrade', '--apply']));
    assert.equal(done.code, 0, done.out);
    assert.doesNotMatch(done.out, /tiene cambios tuyos/);
    assert.match(done.out, /\) npm run openspec:init \d\) npm run project-os:opsx:adapt \d\) npm run project-os:check/);
    assert.deepEqual(json(root, 'package.json').scripts, { mio: own, ...current });
    assert.equal(snapshot(root)[CONTRACT], seeded);
  }
});

test('con otro gestor en la raíz todo dice el mismo comando, y es de ese gestor', { timeout: 180_000 }, async () => {
  const root = await project();
  rmSync(path.join(root, 'package-lock.json'));
  write(root, 'pnpm-lock.yaml', '');
  await save(root);
  const original = snapshot(root);
  const command = `\`pnpm add -D -E ${PEOS}@${NEW}\``;
  const said = [];
  for (const args of [['upgrade', '--check'], ['upgrade', '--apply'], ['sync']]) {
    const stopped = await peos(root, ...args);
    assert.equal(stopped.code, 2, stopped.out);
    assert.ok(stopped.out.includes(command), stopped.out);
    assert.doesNotMatch(stopped.out, /`npm /);
    said.push(stopped.out);
  }
  assert.deepEqual(said, Array(3).fill(said[0]), 'un solo mensaje');
  assert.deepEqual(snapshot(root), original);
  // Lo que hace ese comando, sin exigir que pnpm esté instalado aquí.
  assert.equal((await execute(root, `npm install --no-package-lock -D -E ${PEOS}@${NEW}`, [], { shell: true })).code, 0);
  const applied = await peos(root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.match(applied.out, /Falta: 1\) pnpm run project-os:check 2\)/);
  assert.equal(existsSync(path.join(root, 'package-lock.json')), false);
  for (const args of [['hooks'], ['sync', '--check'], ['upgrade', '--check']]) assert.equal((await launcher(root, ...args)).code, 0, String(args));
  const report = JSON.parse((await peos(root, 'doctor', '--json')).out).results;
  assert.equal(report.find(({ id }) => id === 'dependencies.lockfile').status, 'PASS');
  // Fijada, pero sin instalar.
  rmSync(path.join(root, 'node_modules'), { recursive: true });
  assert.ok((await launcher(root, 'hooks')).out.includes('ejecuta `pnpm install`.'));
  assert.ok((await peos(root, 'upgrade', '--apply')).out.includes('`pnpm install`'));
});

test('con el lock roto se dice el comando que lo rehace, y con package.json roto cuál corregir', { timeout: 240_000 }, async () => {
  const conflict = (text) => text.replace('\n', '\n<<<<<<< HEAD\n  "private": true,\n=======\n  "private": false,\n>>>>>>> otra\n');
  const bom = (text) => `\ufeff${text}`;
  const v1 = (text) => JSON.stringify({
    lockfileVersion: 1,
    dependencies: Object.fromEntries(Object.entries(JSON.parse(text).packages).filter(([name]) => name).map(([name, entry]) => [name.replace('node_modules/', ''), entry])),
  });
  for (const isolated of [false, true]) {
    const root = await project({ isolated });
    const folder = isolated ? `${TOOLS}/` : '';
    const read = (file) => readFileSync(path.join(root, file), 'utf8');
    const [lock, manifestFile] = [`${folder}package-lock.json`, `${folder}package.json`];
    const good = { [lock]: read(lock), [manifestFile]: read(manifestFile) };
    for (const damage of [conflict, bom]) {
      write(root, manifestFile, damage(good[manifestFile]));
      const stopped = await peos(root, 'upgrade', '--apply');
      assert.equal(stopped.code, 2, stopped.out);
      assert.ok(stopped.out.includes(`Corrige ${manifestFile}, guárdalo en UTF-8 sin BOM y repite el comando.`), stopped.out);
      assert.doesNotMatch(stopped.out, /npm|UNEXPECTED/);
    }
    for (const damage of [conflict, bom, v1]) {
      write(root, manifestFile, good[manifestFile]);
      write(root, lock, damage(good[lock]));
      const original = snapshot(root);
      const stopped = await peos(root, 'upgrade', '--apply');
      assert.equal(stopped.code, 2, stopped.out);
      assert.deepEqual(snapshot(root), original);
      await follow(root, stopped, `npm install -D -E ${isolated ? `--ignore-scripts --prefix "${TOOLS}" ` : ''}${ALL}`);
    }
    assert.equal((await peos(root, 'upgrade', '--apply')).code, 0);
  }
});

test('un comando más viejo que el proyecto no lo baja de versión', { timeout: 180_000 }, async () => {
  const root = await project({ version: NEW });
  const [STATE, NEWER] = ['.project-constructor/state.json', '9.9.9'];
  const [state, own] = [json(root, STATE), json(root, 'package.json')];
  const cases = {
    declarada: () => write(root, 'package.json', { ...own, devDependencies: { ...own.devDependencies, [PEOS]: `^${NEWER}` } }),
    instalada: () => write(root, `node_modules/${PEOS}/package.json`, { name: PEOS, version: NEWER }),
    registrada: () => write(root, STATE, { ...state, packageVersion: NEWER }),
  };
  for (const [name, prepare] of Object.entries(cases)) {
    write(root, 'package.json', own);
    prepare();
    const original = snapshot(root);
    for (const args of [['upgrade', '--check'], ['upgrade', '--apply'], ['sync', '--check'], ['sync'], ['bootstrap', '--adopt'], ['bootstrap', '--adopt', '--dry-run']]) {
      const [command, ...flags] = args;
      const stopped = await peos(root, ...args);
      assert.equal(stopped.code, 2, `${name} ${args}: ${stopped.out}`);
      assert.ok(stopped.out.includes(`\`npx --yes ${PEOS}@${NEWER} ${[command, '--target .', ...flags].join(' ')}\`. No se escribió nada.`), stopped.out);
    }
    assert.deepEqual(snapshot(root), original);
  }
  // Si lo viejo es lo instalado, primero hay que instalar la que toca.
  write(root, `node_modules/${PEOS}/package.json`, { name: PEOS, version: NEW });
  assert.ok((await peos(root, 'upgrade', '--apply')).out.includes(`\`npm install -D -E ${PEOS}@${NEWER}\` y repite`));
});

test('el comando impreso vale en la carpeta donde se ejecutó', { timeout: 180_000 }, async () => {
  const root = await project({ isolated: true });
  const elsewhere = path.join(workspace, 'otra carpeta');
  mkdirSync(elsewhere);
  const target = `../${path.basename(root)}`;
  await follow(elsewhere, await peos(elsewhere, 'upgrade', '--target', target, '--apply'), PIN_TOOLS.replace(TOOLS, `${target}/${TOOLS}`));
  const applied = await peos(elsewhere, 'upgrade', '--target', target, '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.deepEqual(readdirSync(elsewhere), []);
  // Los pasos que quedan son todos para la carpeta del proyecto, y así van escritos.
  const plain = await project();
  assert.match((await peos(elsewhere, 'upgrade', '--target', `../${path.basename(plain)}`, '--apply')).out, /Falta: 1\) npm ci 2\) npm run/);
});
