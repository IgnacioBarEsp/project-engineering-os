import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { runUpgrade } from '../../src/commands.mjs';
import { CONSTRUCTOR_VERSION } from '../../src/constants.mjs';
import { BRANCH, TIMEOUT, caught, commit, failed, git, photo, project, put, read, untouched } from './helpers.mjs';

const commands = (error) => error.remediation.split('Para hacerlo a mano, ')[1].split('\n').slice(1).map((line) => line.trim());

test('con trabajo a medias en la carpeta, el PR sale igual y nada de eso cambia ni se publica', TIMEOUT, async () => {
  const world = await project();
  const { root } = world;
  // Una rama que solo difiere en mayúsculas, un stash, commits sin subir y sin saber qué hay en GitHub.
  git(root, 'switch', '-qc', BRANCH.replace('chore', 'Chore'));
  await put(root, 'app/rama.txt', 'mío\n');
  commit(root, 'en mi rama');
  git(root, 'switch', '-q', 'main');
  await put(root, 'app/guardado.txt', 'mío\n');
  git(root, 'stash', '-qu');
  await put(root, 'app/privado.txt', 'mío\n');
  commit(root, 'sin subir');
  git(root, 'merge', '-q', '--no-commit', '-s', 'ours', BRANCH.replace('chore', 'Chore'));
  git(root, 'update-ref', '-d', 'refs/remotes/origin/main');
  // Cambios preparados y sin preparar, también en archivos del plan, y otro programa usando el índice.
  await put(root, 'CLAUDE.md', 'mis reglas\r\n');
  git(root, 'add', 'CLAUDE.md');
  await put(root, 'CLAUDE.md', 'mis reglas\r\nmás\r\n');
  await put(root, 'app/nuevo.txt', 'mío\n');
  await put(root, '.git/index.lock', '');
  const was = await photo(root);
  assert.ok(was.files['.git/MERGE_HEAD'] && was.files['.git/refs/stash'] && was.files['.env']);

  assert.equal((await world.upgrade()).pullRequest.created, true);
  await untouched(world, was);
  assert.deepEqual(world.remoteBranches(), [BRANCH, 'main']);
  assert.equal(git(root, 'log', '--format=%s', `origin/${BRANCH}`), `chore(project-os): upgrade to v${CONSTRUCTOR_VERSION}\nproyecto`);
  assert.equal(git(root, 'ls-tree', '-r', '--name-only', `origin/${BRANCH}`).includes('privado'), false);
});

test('un commit que alguien hace mientras se publica sigue ahí aunque la publicación falle', TIMEOUT, async () => {
  const world = await project();
  const { root } = world;
  const error = await caught(world.upgrade({
    breaks(call) {
      if (!call.startsWith('git push')) return null;
      writeFileSync(path.join(root, 'nota.txt'), 'mía\n');
      commit(root, 'de la persona');
      return failed();
    },
  }));
  assert.equal(error.code, 'UPGRADE_PR_PUSH_FAILED');
  assert.deepEqual([git(root, 'log', '--format=%s'), git(root, 'status', '--porcelain'), git(root, 'branch', '--format=%(refname:short)')], ['de la persona\nproyecto', '', 'main']);
  assert.equal(await read(root, 'nota.txt'), 'mía\n');
});

test('las variables que deja un hook de Git no llevan el PR a otro repositorio', TIMEOUT, async () => {
  const [world, other] = [await project(), await project()];
  const [was, wasOther] = [await photo(world.root), await photo(other.root)];
  const left = { GIT_DIR: path.join(other.root, '.git'), GIT_INDEX_FILE: path.join(other.root, '.git/index'), GIT_WORK_TREE: other.root };
  Object.assign(process.env, left);
  try {
    assert.equal((await world.upgrade()).pullRequest.created, true);
    assert.deepEqual(Object.keys(left).map((name) => process.env[name]), Object.values(left), 'al terminar quedan como estaban');
    assert.equal('GIT_OPTIONAL_LOCKS' in process.env, false);
  } finally {
    for (const name of Object.keys(left)) delete process.env[name];
  }
  await untouched(world, was);
  await untouched(other, wasOther);
  assert.deepEqual([world.remoteBranches(), other.remoteBranches()], [[BRANCH, 'main'], ['main']]);
});

test('con sparse-checkout el PR lleva también lo que esa carpeta no muestra', TIMEOUT, async () => {
  const world = await project();
  git(world.root, 'sparse-checkout', 'set', 'app');
  assert.equal(existsSync(path.join(world.root, 'docs')), false);
  const was = await photo(world.root);
  await world.upgrade();
  assert.ok(world.published().some((file) => file.startsWith('.githooks/')) && world.published().includes('CLAUDE.md'));
  await untouched(world, was);
});

test('si .gitignore excluye archivos de PEOS se detiene, y los comandos que imprime terminan el trabajo', TIMEOUT, async () => {
  const world = await project(async (root) => {
    await put(root, '.gitignore', 'node_modules/\n.env\n.project-constructor/*transactions/\nCLAUDE.md\n');
    git(root, 'rm', '-q', '--cached', 'CLAUDE.md');
  });
  const { root } = world;
  const was = await photo(root);
  const error = await caught(world.upgrade());
  assert.deepEqual([error.code, error.details], ['UPGRADE_PR_BY_HAND', ['CLAUDE.md']]);
  assert.match(error.remediation, /^Tu carpeta no cambió\. No se publicó nada\.\nPara hacerlo a mano, guarda antes tu trabajo/);
  assert.deepEqual([world.pushes(), world.remoteBranches()], [0, ['main']]);
  await untouched(world, was);

  for (const command of commands(error)) {
    if (command.startsWith('git ')) git(root, ...command.slice(4).match(/"[^"]+"|\S+/g).map((word) => word.replaceAll('"', '')));
    else if (command.startsWith('npx ')) {
      assert.equal(command, `npx --yes create-project-engineering-os@${CONSTRUCTOR_VERSION} upgrade --target . --apply`);
      await runUpgrade({ apply: true, targetRoot: root });
    } else assert.equal(command, `gh pr create --base main --head ${BRANCH} --fill`);
  }
  assert.ok(world.published().includes('.githooks/pre-commit'));
  assert.notEqual(await read(root, 'CLAUDE.md'), 'versión anterior\n', 'la copia ignorada también queda al día');
  assert.equal((await runUpgrade({ check: true, targetRoot: root })).status, 'IN_SYNC');
});

test('con otro gestor o las herramientas aparte se detiene antes de actualizar y da el comando del gestor', TIMEOUT, async () => {
  const packages = `create-project-engineering-os@${CONSTRUCTOR_VERSION} @fission-ai/openspec@1.6.0`;
  const world = await project();
  const { root } = world;
  for (const [install, prepare] of [
    [`pnpm add -D -E ${packages}`, () => rename(path.join(root, 'package-lock.json'), path.join(root, 'pnpm-lock.yaml'))],
    [`npm install -D -E --ignore-scripts --prefix ".project-os/toolchain" ${packages}`, async () => {
      const config = JSON.parse(await read(root, '.project-constructor/config.json'));
      await put(root, '.project-constructor/config.json', JSON.stringify({ ...config, toolchainRoot: '.project-os/toolchain' }));
    }],
  ]) {
    await prepare();
    commit(root, 'otras herramientas');
    git(root, 'push', '-q', 'origin', 'main');
    const was = await photo(root);
    const error = await caught(world.upgrade());
    assert.equal(error.code, 'UPGRADE_PR_BY_HAND');
    // Después de cambiar de rama y antes de actualizar.
    assert.deepEqual(commands(error).slice(1, 4), [
      `git switch --no-track -c ${BRANCH} FETCH_HEAD`, install, `npx --yes create-project-engineering-os@${CONSTRUCTOR_VERSION} upgrade --target . --apply`,
    ]);
    await untouched(world, was);
  }
  assert.deepEqual([world.pushes(), world.remoteBranches()], [0, ['main']]);
});
