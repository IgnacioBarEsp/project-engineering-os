import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before } from 'node:test';

import { run } from '../../blueprint/core/project-constructor/run.mjs';
import { runBootstrapOrSync, runUpgrade } from '../../src/commands.mjs';
import { CONSTRUCTOR_VERSION, STATE_RELATIVE_PATH } from '../../src/constants.mjs';

export const BRANCH = `chore/project-os-v${CONSTRUCTOR_VERSION}`;
export const URL_PR = 'https://example.test/pull/7';
export const TIMEOUT = { timeout: 120_000 };
export const OPSX = '.project-os/openspec-ownership.json';
const COPY = 'project-os-copia-';
/** Los comandos para seguir a mano. */
export const HAND = /\nPara hacerlo a mano, guarda antes tu trabajo con un commit y ejecuta en tu carpeta:\n {2}git fetch origin main\n/;
export const failed = (stderr = 'causa simulada') => ({ status: 1, stderr, stdout: '' });
/** Detiene la orden que empieza así, con ese resultado. */
export const at = (start, answer = failed()) => ({ breaks: (call) => call.startsWith(start) && answer });

// Un hook de Git deja variables que cambiarían en qué repositorio se trabaja aquí.
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];

let base;
let count = 0;
export const git = (root, ...args) => {
  const result = run('git', args, { cwd: root });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};
export const put = async (root, file, text, options) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text, options);
};
export const read = (root, file) => readFile(path.join(root, file), 'utf8');
export const commit = (root, message) => { git(root, 'add', '-A'); git(root, 'commit', '-qm', message); };
export const caught = (promise) => promise.then(() => assert.fail('debía fallar'), (error) => error);
export const copies = async () => (await readdir(tmpdir())).filter((name) => name.startsWith(COPY));

/** Un proyecto que instaló otra versión: le faltan carpetas enteras, le cambian archivos y le sobra uno. */
before(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'peos pr ñ-')));
  // Las copias de cada archivo de pruebas van en su carpeta: otro que corra a la vez no cuenta como resto.
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = path.join(base, 'tmp');
  await mkdir(process.env.TEMP);
  const root = path.join(base, 'plantilla');
  await mkdir(root);
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 't'], ['user.email', 't@example.test'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) {
    git(root, 'config', key, value);
  }
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  const state = JSON.parse(await read(root, STATE_RELATIVE_PATH));
  const install = async (file, text) => {
    await put(root, file, text);
    const hash = createHash('sha256').update(text).digest('hex');
    state.files[file] = { ...state.files[file] ?? { ...state.files['CLAUDE.md'], id: file }, hash, sourceHash: hash };
  };
  for (const file of ['package.json', 'package-lock.json']) {
    await put(root, file, (await read(root, file)).replaceAll(new RegExp(`("create-project-engineering-os": )"${CONSTRUCTOR_VERSION}"`, 'g'), '$1"0.9.0"'));
  }
  const lock = JSON.parse(await read(root, 'package-lock.json'));
  lock.packages['node_modules/create-project-engineering-os'].version = '0.9.0';
  await put(root, 'package-lock.json', JSON.stringify(lock));
  state.packageVersion = '0.9.0';
  await install('CLAUDE.md', 'versión anterior\n');
  await install('OPENCODE.md', 'retirado\n');
  await install(OPSX, await readFile(new URL('../fixtures/seeds-1.0.0/openspec-ownership.json', import.meta.url), 'utf8'));
  for (const file of Object.keys(state.files).filter((name) => name.startsWith('.githooks/'))) {
    await rm(path.join(root, file));
    delete state.files[file];
  }
  state.blueprintHash = '0'.repeat(64);
  await put(root, STATE_RELATIVE_PATH, JSON.stringify(state));
  // 1.0.0 no ignoraba el registro de opsx-adapt; un proyecto adoptado tampoco ignora el otro.
  await put(root, '.gitignore', 'node_modules/\n.env\n');
  await put(root, 'app/año nuevo.txt', 'mío\n');
  await rm(path.join(root, '.project-constructor/transactions'), { recursive: true });
  await rm(path.join(root, '.git/hooks'), { recursive: true });
  for (const target of await opsxTargets(root)) await put(root, target, 'generado: `openspec status`\n');
  commit(root, 'proyecto');
  await put(root, '.env', 'CLAVE=mía\n');
  await put(root, 'node_modules/@fission-ai/openspec/package.json', '{"name":"@fission-ai/openspec","version":"1.6.0"}');
  await put(root, 'node_modules/@fission-ai/openspec/bin/openspec.js', '');
});
after(() => rm(base, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 }));

/** Los comandos de OpenSpec que llevan un bloque de PEOS. */
export const opsxTargets = async (root) => JSON.parse(await read(root, OPSX)).managedBlocks.flatMap(({ targets }) => targets);

/** Una copia con su propio remoto en disco. `gh` es simulado: nada sale de esta máquina. */
export async function project(prepare = () => {}) {
  const root = path.join(base, `proyecto ${count += 1}`);
  const remote = `${root}.git`;
  await cp(path.join(base, 'plantilla'), root, { recursive: true });
  git(root, 'config', 'core.hooksPath', path.join(root, '.git/hooks')); // No los de esta máquina.
  await prepare(root);
  if (git(root, 'status', '--porcelain')) commit(root, 'preparado');
  run('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', 'origin', 'main');
  return open(root, remote);
}

/** `breaks` recibe cada orden antes de correr: puede hacer algo, o devolver el resultado que la sustituye. */
export function open(root, remote) {
  const calls = [];
  const world = { calls, pr: null, remote, root };
  world.runner = (breaks = () => null) => (executable, args, settings) => {
    const call = [executable, ...args].join(' ').replace('-c core.sparseCheckout=false ', '');
    calls.push({ call, cwd: settings.cwd });
    const broken = breaks(call, settings.cwd);
    if (broken) return broken;
    if (executable === 'git') return run(executable, args, settings);
    if (args[0] === 'repo') return { status: 0, stderr: '', stdout: 'main\n' };
    if (args[1] === 'list') return { status: 0, stderr: '', stdout: world.pr ? `[{"number":7,"url":"${world.pr}"}]\n` : '[]\n' };
    if (args[1] === 'create') {
      run('git', ['status', '--porcelain'], settings); // El de verdad mira si hay cambios sin guardar.
      world.pr = URL_PR;
    }
    return { status: 0, stderr: '', stdout: args[1] === 'create' ? `${URL_PR}\n` : '' };
  };
  world.upgrade = ({ breaks, ...options } = {}) => runUpgrade({ apply: true, commandRunner: world.runner(breaks), openPr: true, targetRoot: root, ...options });
  world.pushes = () => calls.filter(({ call }) => call.startsWith('git push')).length;
  world.published = () => git(root, '-c', 'core.quotepath=false', 'diff', '--name-only', 'origin/main', `origin/${BRANCH}`).split('\n').sort();
  world.remoteBranches = () => git(remote, 'branch', '--format=%(refname:short)').split('\n').sort();
  return world;
}

/**
 * Cada byte de la carpeta de la persona, también lo ignorado y lo que Git guarda de ella: HEAD, índice, ramas, stash, merge
 * a medias y configuración. Quedan fuera los objetos sueltos y la referencia remota de la rama publicada.
 */
export async function photo(root) {
  const files = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const file = path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/');
    if (entry.isFile() && !file.startsWith('.git/objects/') && !/^\.git\/(?:logs\/)?refs\/remotes\/origin\/chore\//.test(file)) {
      files[file] = createHash('sha256').update(await readFile(path.join(root, file))).digest('hex');
    }
  }
  return { files, status: git(root, '--no-optional-locks', 'status', '--porcelain', '--branch', '-uall') };
}

/** La comprobación central: la carpeta queda igual y no sobra ninguna copia. */
export async function untouched({ root }, was) {
  assert.deepEqual(await photo(root), was);
  assert.deepEqual(await copies(), []);
  assert.equal(git(root, 'worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
}
