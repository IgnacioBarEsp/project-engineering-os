import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before } from 'node:test';

import { run } from '../../blueprint/core/project-constructor/run.mjs';
import { runBootstrapOrSync, runUpgrade } from '../../src/commands.mjs';
import { CONSTRUCTOR_VERSION, STATE_RELATIVE_PATH } from '../../src/constants.mjs';
import { runUpgradePullRequest } from '../../src/git-upgrade-pr.mjs';
import { OPSX_FILE, smallUpgrade } from './small-upgrade.mjs';

export const BRANCH = `chore/project-os-v${CONSTRUCTOR_VERSION}`;
export const URL_PR = 'https://example.test/pull/7';
export const TIMEOUT = { timeout: 120_000 };
export const OPSX = '.project-os/openspec-ownership.json';
const COPY = 'project-os-copia-';
/** La orden para seguir a mano. */
export const HAND = /\nPara hacerlo a mano, ejecuta en tu carpeta esta orden de (?:PowerShell|bash o zsh)\. Si un paso falla, no sigue:\n {2}\S.* git fetch origin main.* gh pr create .*\n/;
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

before(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'peos pr ñ-')));
  // Las copias de cada archivo de pruebas van en su carpeta: otro que corra a la vez no cuenta como resto.
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = path.join(base, 'tmp');
  await mkdir(process.env.TEMP);
});
after(() => rm(base, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 }));

/** Con su remoto en disco y sin los hooks de esta máquina. Al copiarla solo hay que cambiar la ruta en su configuración. */
async function repository(name) {
  const root = path.join(base, name).replaceAll('\\', '/');
  run('git', ['init', '-q', '-b', 'main', root]);
  run('git', ['init', '-q', '--bare', '-b', 'main', `${root}.git`]);
  await appendFile(path.join(root, '.git/config'), ['[user]', 'name = t', 'email = t@example.test', '[commit]', 'gpgsign = false', '[core]', 'autocrlf = false',
    `hooksPath = "${root}/.git/hooks"`, '[remote "origin"]', `url = "${root}.git"`, 'fetch = +refs/heads/*:refs/remotes/origin/*', ''].join('\n'));
  await rm(path.join(root, '.git/hooks'), { recursive: true });
  return root;
}
/** Lo que hay en la carpeta y no en Git. */
async function untracked(root) {
  await put(root, '.env', 'CLAVE=mía\n');
  await put(root, 'node_modules/@fission-ai/openspec/package.json', '{"name":"@fission-ai/openspec","version":"1.6.0"}');
  await put(root, 'node_modules/@fission-ai/openspec/bin/openspec.js', '');
}

/** Lo justo para `smallUpgrade`: sembrar PEOS entero cuesta mucho más que todo lo que hace Git. */
async function small() {
  const root = await repository('plantilla');
  const contract = await readFile(new URL('../../blueprint/core/openspec/ownership.json', import.meta.url), 'utf8');
  for (const [file, text] of Object.entries({
    '.gitignore': 'node_modules/\n.env\n', [OPSX]: contract, [OPSX_FILE]: 'generado\n', [STATE_RELATIVE_PATH]: '{"packageVersion":"0.9.0"}',
    'CLAUDE.md': 'versión anterior\n', 'OPENCODE.md': 'retirado\n', 'README.md': 'mío\n', 'app/año nuevo.txt': 'mío\n',
  })) await put(root, file, text);
  commit(root, 'proyecto');
  git(root, 'push', '-q', 'origin', 'main');
  await untracked(root);
  return root;
}

/** Un proyecto que instaló otra versión: le faltan carpetas enteras, le cambian archivos y le sobra uno. */
async function seeded() {
  const root = await repository('plantilla sembrada');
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
  for (const target of await opsxTargets(root)) await put(root, target, 'generado: `openspec status`\n');
  commit(root, 'proyecto');
  git(root, 'push', '-q', 'origin', 'main');
  await untracked(root);
  return root;
}
const templates = {};

/** Los comandos de OpenSpec que llevan un bloque de PEOS. */
export const opsxTargets = async (root) => JSON.parse(await read(root, OPSX)).managedBlocks.flatMap(({ targets }) => targets);

/** Una copia con su propio remoto en disco. `gh` es simulado: nada sale de esta máquina. Con `real` corre el `upgrade` de verdad. */
export async function project(prepare = null, { real = false } = {}) {
  const template = await (templates[real] ??= real ? seeded() : small());
  const root = path.join(base, `proyecto ${count += 1}`);
  const remote = `${root}.git`;
  await cp(template, root, { recursive: true });
  await cp(`${template}.git`, remote, { recursive: true });
  await put(root, '.git/config', (await read(root, '.git/config')).replaceAll(template, root.replaceAll('\\', '/')));
  await prepare?.(root);
  if (prepare && git(root, 'status', '--porcelain')) {
    commit(root, 'preparado');
    git(root, 'push', '-q', 'origin', 'main');
  }
  return open(root, remote, real);
}

/** `breaks` recibe cada orden antes de correr: puede hacer algo, o devolver el resultado que la sustituye. */
export function open(root, remote, real = false) {
  const calls = [];
  const world = { calls, pr: null, remote, root };
  world.runner = (breaks = () => null) => (executable, args, settings) => {
    const call = [executable, ...args].join(' ').replace(/^git (?:-c \S+ )+/, 'git ');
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
  world.upgrade = ({ breaks, ...options } = {}) => (real
    ? runUpgrade({ apply: true, commandRunner: world.runner(breaks), openPr: true, targetRoot: root, ...options })
    : runUpgradePullRequest({ applyUpgrade: (copy) => smallUpgrade(copy, root), runner: world.runner(breaks), targetRoot: root, ...options }));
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
