import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { run } from '../blueprint/core/project-constructor/run.mjs';
import { runBootstrapOrSync, runUpgrade } from '../src/commands.mjs';
import { CONSTRUCTOR_VERSION, STATE_RELATIVE_PATH } from '../src/constants.mjs';
import { ConstructorError } from '../src/errors.mjs';
import { runUpgradePullRequest } from '../src/git-upgrade-pr.mjs';

const BRANCH = `chore/project-os-v${CONSTRUCTOR_VERSION}`;
const URL_PR = 'https://example.test/pull/7';
const REGISTRY = '.project-constructor/opsx-transactions';
const TIMEOUT = { timeout: 300_000 };
const failed = (stderr = 'causa simulada') => ({ status: 1, stderr, stdout: '' });

let base;
let count = 0;
const git = (root, ...args) => {
  const result = run('git', args, { cwd: root });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};
const put = async (root, file, text) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
};
const read = (root, file) => readFile(path.join(root, file), 'utf8');

/** Un proyecto que instaló otra versión: le faltan carpetas enteras, le cambian archivos y le sobra uno. */
before(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'peos pr ñ-'));
  const root = path.join(base, 'plantilla');
  await mkdir(root);
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 't'], ['user.email', 't@example.test'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false'], ['core.hooksPath', '.git/hooks']]) {
    git(root, 'config', key, value);
  }
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  const state = JSON.parse(await read(root, STATE_RELATIVE_PATH));
  const install = async (file, text) => {
    await put(root, file, text);
    const hash = createHash('sha256').update(text).digest('hex');
    state.files[file] = { ...state.files[file] ?? { ...state.files['CLAUDE.md'], id: file }, hash, sourceHash: hash };
  };
  await install('CLAUDE.md', 'versión anterior\n');
  await install('OPENCODE.md', 'retirado\n');
  for (const file of Object.keys(state.files).filter((name) => name.startsWith('.githooks/'))) {
    await rm(path.join(root, file));
    delete state.files[file];
  }
  state.blueprintHash = '0'.repeat(64);
  await put(root, STATE_RELATIVE_PATH, JSON.stringify(state));
  // 1.0.0 no ignoraba el registro de opsx-adapt.
  await put(root, '.gitignore', (await read(root, '.gitignore')).split('\n').filter((line) => !line.startsWith(REGISTRY)).join('\n'));
  await put(root, 'app/año nuevo.txt', 'mío\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'proyecto');
});
after(() => rm(base, { recursive: true, force: true }));

/** Una copia con su propio remoto en disco. `gh` es simulado: nada sale de esta máquina. */
async function project() {
  const root = path.join(base, `proyecto ${count += 1}`);
  const remote = `${root}.git`;
  await cp(path.join(base, 'plantilla'), root, { recursive: true });
  run('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', 'origin', 'main');
  const calls = [];
  const world = { calls, pr: null, remote, root };
  world.upgrade = ({ breaks = () => null, targetRoot = root, ...options } = {}) => runUpgrade({
    apply: true,
    openPr: true,
    targetRoot,
    ...options,
    commandRunner(executable, args, settings) {
      calls.push([executable, ...args].join(' '));
      const broken = breaks([executable, ...args].join(' '));
      if (broken) return broken;
      if (executable === 'git') return run(executable, args, settings);
      if (args[0] === 'repo') return { status: 0, stderr: '', stdout: 'main\n' };
      if (args[1] === 'list') return { status: 0, stderr: '', stdout: world.pr ? `[{"number":7,"url":"${world.pr}"}]\n` : '[]\n' };
      if (args[1] === 'create') world.pr = URL_PR;
      return { status: 0, stderr: '', stdout: args[1] === 'create' ? `${URL_PR}\n` : '' };
    },
  });
  return world;
}

/** Rama, commits y cada archivo con sus bytes; fuera, el registro interno de PEOS y lo de Git. */
async function photo(root) {
  const files = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const file = path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/');
    if (entry.isFile() && !/^\.git\/|transactions\//.test(file)) files[file] = await read(root, file);
  }
  return { branch: git(root, 'branch', '--show-current'), files, head: git(root, 'rev-parse', 'HEAD'), status: git(root, 'status', '--porcelain', '-uall') };
}
const branches = (root) => git(root, 'branch', '--format=%(refname:short)').split('\n');
const planned = async (root) => (await runUpgrade({ check: true, targetRoot: root })).plan.operations
  .filter(({ operation }) => ['create', 'delete', 'update'].includes(operation)).map(({ target }) => target);
const published = (root) => git(root, '-c', 'core.quotepath=false', 'diff', '--name-only', 'origin/main', `origin/${BRANCH}`).split('\n');
const caught = (promise) => promise.then(() => assert.fail('debía fallar'), (error) => error);

test('--open-pr falla antes de mutar cuando gh no está autenticado', async () => {
  let applied = false;
  const calls = [];
  const result = { status: 0, stderr: '', stdout: '' };
  await assert.rejects(
    runUpgradePullRequest({
      applyUpgrade: async () => { applied = true; },
      runner(executable, args) {
        calls.push([executable, ...args]);
        return args[0] === 'auth' ? failed('not logged in') : result;
      },
      targetRoot: '/fixture',
    }),
    (error) => error.code === 'UPGRADE_PR_GH_AUTH_REQUIRED',
  );
  assert.equal(applied, false);
  assert.equal(calls.some((call) => call.includes('switch')), false);
});

test('--open-pr abre el PR solo con los archivos del plan, también los de carpetas nuevas', TIMEOUT, async () => {
  const world = await project();
  const plan = await planned(world.root);
  assert.ok(plan.some((file) => file.startsWith('.githooks/')) && plan.includes('OPENCODE.md'));
  const output = await world.upgrade();
  assert.deepEqual([output.branch, output.baseBranch, output.pullRequest], [BRANCH, 'main', { created: true, url: URL_PR }]);
  assert.deepEqual(published(world.root).sort(), [...plan, STATE_RELATIVE_PATH].sort());
  assert.deepEqual([git(world.root, 'branch', '--show-current'), git(world.root, 'status', '--porcelain', '-uall')], [BRANCH, '']);
  assert.equal(world.calls.some((call) => /merge|--force/.test(call)), false);

  // Repetirlo, desde la rama o desde main, encuentra el mismo PR y no publica otra vez.
  const pushes = world.calls.filter((call) => call.startsWith('git push')).length;
  for (const branch of [BRANCH, 'main']) {
    git(world.root, 'switch', '-q', branch);
    assert.deepEqual((await world.upgrade()).pullRequest, { created: false, number: 7, url: URL_PR });
  }
  assert.equal(world.calls.filter((call) => call.startsWith('git push')).length, pushes);
});

test('el registro de opsx-adapt que 1.0.0 no ignora no entra en el PR ni queda a la vista', TIMEOUT, async () => {
  const { root } = await project();
  await runUpgradePullRequest({
    applyUpgrade: async () => {
      const applied = await runUpgrade({ apply: true, targetRoot: root });
      await put(root, `${REGISTRY}/uno/journal.json`, '{}\n');
      return applied;
    },
    runner: (executable, args, settings) => (executable === 'git' ? run(executable, args, settings) : { status: 0, stderr: '', stdout: args[0] === 'repo' ? 'main' : '' }),
    targetRoot: root,
  });
  assert.equal(published(root).some((file) => file.startsWith(REGISTRY)), false);
  assert.equal(git(root, 'status', '--porcelain', '-uall'), '');
});

// Cada sitio donde puede detenerse: qué falla, con qué código, y si la rama ya se había publicado.
const stops = [
  ['al cambiar de rama', { breaks: (call) => call.startsWith('git switch') && failed() }, 'UPGRADE_PR_BRANCH_FAILED'],
  ['a mitad de escribir', { injectFailureAfter: 3 }, 'INJECTED_FAILURE'],
  ['al revisar los cambios', { breaks: (call) => call.includes('-z') && call.includes('=all') && failed() }, 'UPGRADE_PR_GIT_STATUS_FAILED'],
  ['al preparar el commit', { breaks: (call) => call.startsWith('git add') && failed() }, 'UPGRADE_PR_STAGE_FAILED'],
  ['al publicar', { breaks: (call) => call.startsWith('git push') && failed() }, 'UPGRADE_PR_PUSH_FAILED'],
  ['al buscar el PR', { breaks: (call) => call.startsWith('gh pr list') && failed() }, 'UPGRADE_PR_QUERY_FAILED', true],
  ['al leer la respuesta de GitHub', { breaks: (call) => call.startsWith('gh pr list') && { status: 0, stderr: '', stdout: '<html>' } }, 'UPGRADE_PR_QUERY_INVALID', true],
  ['al crear el PR', { breaks: (call) => call.startsWith('gh pr create') && failed() }, 'UPGRADE_PR_CREATE_FAILED', true],
];
for (const [name, options, code, pushed = false] of stops) {
  test(`si --open-pr se detiene ${name}, deja la rama y los archivos como estaban y al repetir abre el PR`, TIMEOUT, async () => {
    const world = await project();
    const was = await photo(world.root);
    const error = await caught(world.upgrade(options));
    assert.equal(error.code, code, error.stack);
    assert.deepEqual(await photo(world.root), was);
    assert.deepEqual(branches(world.root), pushed ? [BRANCH, 'main'] : ['main']);
    assert.match(error.remediation, /repite el comando.* Sigues en main y tus archivos están como antes\.$/);
    assert.doesNotMatch(error.remediation, /reanudar|rollback|null/);

    assert.deepEqual((await world.upgrade()).pullRequest, { created: true, url: URL_PR });
    assert.ok(published(world.root).includes('CLAUDE.md'));
  });
}

test('un hook que rechaza el commit deja todo como estaba, también desde una rama vieja de PEOS', TIMEOUT, async () => {
  const world = await project();
  git(world.root, 'branch', BRANCH);
  await put(world.root, 'app/otro.txt', 'mío\n');
  git(world.root, 'add', '-A');
  git(world.root, 'commit', '-qm', 'otro');
  git(world.root, 'push', '-q', 'origin', 'main');
  const old = git(world.root, 'rev-parse', BRANCH);
  const unmoved = await photo(world.root);
  assert.equal((await caught(world.upgrade({ breaks: (call) => call.startsWith('git switch') && failed() }))).code, 'UPGRADE_PR_BRANCH_FAILED');
  assert.deepEqual([await photo(world.root), git(world.root, 'rev-parse', BRANCH)], [unmoved, old], 'main no retrocede al commit de la rama vieja');

  const hook = path.join(world.root, '.git/hooks/pre-commit');
  await writeFile(hook, '#!/bin/sh\necho "el hook dice no" >&2\nexit 1\n', { mode: 0o755 });
  const was = await photo(world.root);

  const error = await caught(world.upgrade());
  assert.deepEqual([error.code, error.details], ['UPGRADE_PR_COMMIT_FAILED', ['el hook dice no']]);
  assert.deepEqual(await photo(world.root), was);
  assert.equal(git(world.root, 'rev-parse', BRANCH), old, 'una rama que ya existía no se mueve ni se borra');

  await rm(hook);
  const rejected = await caught(world.upgrade({ breaks: (call) => call.startsWith('git push') && failed() }));
  assert.equal(rejected.code, 'UPGRADE_PR_PUSH_FAILED');
  assert.deepEqual([await photo(world.root), git(world.root, 'rev-parse', BRANCH)], [was, old]);

  git(world.root, 'switch', '-q', BRANCH);
  const inside = await photo(world.root);
  assert.equal((await caught(world.upgrade({ breaks: (call) => call.startsWith('git push') && failed() }))).code, 'UPGRADE_PR_PUSH_FAILED');
  assert.deepEqual(await photo(world.root), inside, 'tampoco si la persona ya estaba en ella');
  const unlisted = await caught(world.upgrade({ breaks: (call) => call.startsWith('gh pr list') && failed() }));
  assert.match(unlisted.remediation, new RegExp(` Sigues en ${BRANCH}, con la actualización ya publicada\\.$`));
});

test('sin una rama con nombre vuelve al mismo commit', TIMEOUT, async () => {
  const world = await project();
  git(world.root, 'checkout', '-q', '--detach');
  const was = await photo(world.root);
  const error = await caught(world.upgrade({ injectFailureAfter: 1 }));
  assert.deepEqual([error.code, was.branch, await photo(world.root)], ['INJECTED_FAILURE', '', was]);
});

test('un archivo que choca detiene --open-pr sin cambiar de rama y conserva su consejo', TIMEOUT, async () => {
  const world = await project();
  await put(world.root, 'CLAUDE.md', 'editado por la persona\n');
  git(world.root, 'commit', '-qam', 'edición');
  git(world.root, 'push', '-q', 'origin', 'main');
  const was = await photo(world.root);
  const alone = await caught(runUpgrade({ apply: true, targetRoot: world.root }));
  const error = await caught(world.upgrade());
  assert.equal(error.code, 'PLAN_CONFLICT');
  assert.equal(error.remediation, `${alone.remediation} Sigues en main y tus archivos están como antes.`);
  assert.deepEqual([await photo(world.root), branches(world.root)], [was, ['main']]);
});

test('un error inesperado también deja todo como estaba', TIMEOUT, async () => {
  const { root } = await project();
  const was = await photo(root);
  const stop = (failure, blocked) => caught(runUpgradePullRequest({
    applyUpgrade: async () => { throw failure; },
    runner(executable, args, settings) {
      if (args[0] === blocked) return failed();
      return executable === 'git' ? run(executable, args, settings) : { status: 0, stderr: '', stdout: 'main' };
    },
    targetRoot: root,
  }));
  for (const [failure, code] of [[new Error('se acabó el disco'), 'UNEXPECTED_ERROR'], [new ConstructorError('SIN_CONSEJO', 'se acabó el disco'), 'SIN_CONSEJO']]) {
    const error = await stop(failure);
    assert.deepEqual([error.code, error.message], [code, 'se acabó el disco']);
    assert.equal(error.remediation, 'Corrige esa causa y repite el comando. Sigues en main y tus archivos están como antes.');
    assert.deepEqual(await photo(root), was);
  }
  // Si Git no deja volver, no dice que volvió.
  const stuck = await stop(new Error('se acabó el disco'), 'checkout');
  assert.equal(git(root, 'branch', '--show-current'), BRANCH);
  assert.equal(stuck.remediation, `Corrige esa causa y repite el comando. Estás en ${BRANCH}. Vuelve con \`git checkout main\`.`);
});

/** Detiene la orden con algo que otra persona u otro programa hizo mientras se actualizaba. */
async function meanwhile(change) {
  const { root } = await project();
  const calls = [];
  const error = await caught(runUpgradePullRequest({
    applyUpgrade: async () => {
      const applied = await runUpgrade({ apply: true, targetRoot: root });
      await change(root);
      return applied;
    },
    runner(executable, args, settings) {
      calls.push([executable, ...args].join(' '));
      return executable === 'git' ? run(executable, args, settings) : { status: 0, stderr: '', stdout: 'main' };
    },
    targetRoot: root,
  }));
  assert.equal(calls.some((call) => /^git (?:add|commit|push)|^gh pr/.test(call)), false);
  return { error, root };
}

test('--open-pr no publica ni borra lo que otro cambió mientras tanto, y dice que sigue ahí', TIMEOUT, async () => {
  const { error, root } = await meanwhile(async (target) => {
    await put(target, 'app/año nuevo.txt', 'otra edición\n');
    await put(target, 'nueva carpeta/nota.md', 'mía\n');
  });
  assert.equal(error.code, 'UPGRADE_PR_SCOPE_VIOLATION');
  assert.deepEqual(error.details, ['app/año nuevo.txt', 'nueva carpeta/nota.md']);
  assert.match(error.remediation, / Estás en main, con cambios sin guardar: míralos con `git status`\.$/);
  assert.deepEqual([await read(root, 'app/año nuevo.txt'), await read(root, 'nueva carpeta/nota.md')], ['otra edición\n', 'mía\n']);
  assert.deepEqual([git(root, 'branch', '--show-current'), git(root, 'status', '--porcelain', '-uall').split('\n').length, branches(root)], ['main', 2, ['main']]);
});

test('si no puede deshacer porque editaron un archivo del plan, lo conserva y dice dónde quedó y cómo volver', TIMEOUT, async () => {
  const { error, root } = await meanwhile(async (target) => {
    await put(target, 'CLAUDE.md', 'editado mientras tanto\n');
    await put(target, 'nota.md', 'mía\n');
  });
  assert.equal(await read(root, 'CLAUDE.md'), 'editado mientras tanto\n');
  assert.equal(git(root, 'branch', '--show-current'), BRANCH);
  assert.match(error.remediation, new RegExp(` Estás en ${BRANCH}, con cambios sin guardar: míralos con \`git status\`\\. \nNo se pudo deshacer: .*CLAUDE\\.md cambió\\..*\nPara deshacer: npx --yes .* rollback --target .* --transaction tx-\\S+\nVuelve con \`git checkout main\`\\.$`));
});

test('con commits que no están en GitHub no abre el PR, porque los incluiría', TIMEOUT, async () => {
  const world = await project();
  await put(world.root, 'app/otro.txt', 'mío\n');
  git(world.root, 'add', '-A');
  git(world.root, 'commit', '-qm', 'sin publicar');
  const error = await caught(world.upgrade());
  assert.equal(error.code, 'UPGRADE_PR_BRANCH_AHEAD');
  assert.match(error.remediation, /^Súbelos con `git push` y repite el comando\./);
  git(world.root, 'switch', '-qc', 'otra');
  const was = await photo(world.root);
  assert.match((await caught(world.upgrade())).remediation, /^Cambia de rama con `git switch main` y repite el comando\./);
  assert.deepEqual([await photo(world.root), branches(world.root)], [was, ['main', 'otra']]);
  git(world.root, 'push', '-q', 'origin', 'otra:main');
  assert.deepEqual((await world.upgrade()).pullRequest, { created: true, url: URL_PR });
});

test('si la versión ya está aplicada no deja una rama vacía', TIMEOUT, async () => {
  const world = await project();
  await runUpgrade({ apply: true, targetRoot: world.root });
  git(world.root, 'add', '-A');
  git(world.root, 'commit', '-qm', 'actualizado');
  git(world.root, 'push', '-q', 'origin', 'main');
  const was = await photo(world.root);
  const error = await caught(world.upgrade());
  assert.equal(error.code, 'UPGRADE_PR_NOTHING_TO_PUBLISH');
  assert.deepEqual([await photo(world.root), branches(world.root)], [was, ['main']]);
  assert.equal(world.calls.some((call) => /^git push|^gh pr create/.test(call)), false);
});

test('--open-pr nombra los archivos sin guardar y no empieza', TIMEOUT, async () => {
  const world = await project();
  await put(world.root, 'app/año nuevo.txt', 'a medias\n');
  const was = await photo(world.root);
  const error = await caught(world.upgrade());
  assert.deepEqual([error.code, error.details], ['UPGRADE_PR_WORKTREE_DIRTY', ['app/año nuevo.txt']]);
  assert.deepEqual([await photo(world.root), branches(world.root)], [was, ['main']]);
});
