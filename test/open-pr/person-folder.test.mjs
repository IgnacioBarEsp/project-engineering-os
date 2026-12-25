import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { CONSTRUCTOR_VERSION, STATE_RELATIVE_PATH } from '../../src/constants.mjs';
import { BRANCH, TIMEOUT, caught, commit, failed, git, photo, project, put, read, untouched } from './helpers.mjs';
import { CHANGES, OPSX_FILE } from './small-upgrade.mjs';

test('con trabajo a medias en la carpeta, el PR sale igual y nada de eso cambia ni se publica', TIMEOUT, async () => {
  const world = await project();
  const { root } = world;
  // Una etiqueta sin subir, que Git subiría con el PR si la persona lo pidió así para sus commits.
  git(root, 'tag', '-a', 'privada', '-m', 'mía');
  git(root, 'config', 'push.followTags', 'true');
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
  assert.deepEqual([world.remoteBranches(), git(world.remote, 'tag')], [[BRANCH, 'main'], '']);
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

test('con sparse-checkout, un submódulo o rutas largas, el PR lleva la actualización completa y nada más', TIMEOUT, async () => {
  const world = await project(async (root) => {
    // En la carpeta cabe en los 260 caracteres de Windows; en la copia, ya no.
    await put(root, `largo/${'a'.repeat(100)}/`.padEnd(250 - root.length, 'b'), 'mío\n');
    git(root, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', path.join(path.dirname(root), 'plantilla.git'), 'sub');
    git(root, 'config', 'submodule.recurse', 'true');
  });
  git(world.root, 'sparse-checkout', 'set', 'app');
  assert.equal(existsSync(path.join(world.root, '.claude')), false);
  const was = await photo(world.root);
  await world.upgrade();
  assert.deepEqual(world.published(), [STATE_RELATIVE_PATH, OPSX_FILE, ...Object.keys(CHANGES)].sort());
  await untouched(world, was);
});
