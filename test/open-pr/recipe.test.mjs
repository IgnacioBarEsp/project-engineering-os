import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { CONSTRUCTOR_VERSION, STATE_RELATIVE_PATH } from '../../src/constants.mjs';
import { runUpgradePullRequest } from '../../src/git-upgrade-pr.mjs';
import { BRANCH, HAND, TIMEOUT, caught, commit, git, photo, project, put, read, untouched } from './helpers.mjs';
import { SHELLS, order, paste, within } from './shells.mjs';
import { CHANGES, OPSX_FILE } from './small-upgrade.mjs';

const TITLE = `chore(project-os): upgrade to v${CONSTRUCTOR_VERSION}`;
const tips = (root) => git(root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/stash');

const text = (error) => { assert.match(error.remediation, HAND); return error.remediation; };

/** Lo que imprime para esa terminal. No depende del proyecto: aquí Git y `gh` son simulados. */
const printed = (shell, targetRoot) => within(shell, async () => text(await caught(runUpgradePullRequest({
  applyUpgrade: () => { throw new Error('no se pudo'); },
  runner(_, args, { cwd }) {
    if (args.includes('reset')) { mkdirSync(path.join(cwd, '.project-constructor')); writeFileSync(path.join(cwd, STATE_RELATIVE_PATH), '{}'); }
    return { status: 0, stderr: '', stdout: args.includes('ls-remote') ? 'abc\trefs/heads/main' : args[0] === 'repo' ? 'main' : '' };
  },
  targetRoot,
}))));

/** La persona trabaja en otra rama. Ya hay una que se llama como la de la actualización, y algo apartado de antes. */
async function working(prepare) {
  const world = await project(prepare);
  const { root } = world;
  await put(root, 'app/viejo.txt', 'mío\n');
  git(root, 'stash', '-qu');
  git(root, 'branch', BRANCH);
  git(root, 'switch', '-qc', 'mía');
  await put(root, 'app/privado.txt', 'mío\n');
  commit(root, 'sin subir');
  return world;
}

test('un hook que necesita la carpeta detiene el PR, y la orden a mano lo termina y deja a la persona en su rama', TIMEOUT, async () => {
  // Husky 8: una parte del hook no está en Git, así que en la copia falla siempre.
  const world = await working(async (root) => {
    await put(root, '.gitignore', 'node_modules/\n.env\n.husky/_/\n');
    await put(root, '.husky/pre-commit', '#!/bin/sh\n. "$(dirname -- "$0")/_/husky.sh"\n', { mode: 0o755 });
    await put(root, '.husky/_/husky.sh', '');
  });
  const { root } = world;
  git(root, 'config', 'core.hooksPath', '.husky');
  git(root, 'tag', '-a', 'privada', '-m', 'mía', 'main');
  git(root, 'config', 'push.followTags', 'true');
  const before = tips(root);
  for (const shell of SHELLS) {
    const was = await photo(root);
    const error = await within(shell, () => caught(world.upgrade()));
    assert.equal(error.code, 'UPGRADE_PR_COMMIT_FAILED');
    assert.match(error.remediation, /^Corrige esa causa y repite el comando\. Si es un hook que necesita algo que no está en GitHub, hazlo a mano: /);
    await untouched(world, was);

    const { gh, npx, output } = await paste(world, order(text(error)), { shell });
    assert.deepEqual(npx, [`--yes create-project-engineering-os@${CONSTRUCTOR_VERSION} upgrade --target . --apply`], output);
    assert.deepEqual(gh.map((line) => line.replaceAll('"', '')), [`pr create --base main --head ${BRANCH} --title ${TITLE} --body Actualiza PEOS a ${CONSTRUCTOR_VERSION}.`], output);
    assert.deepEqual([world.published(), git(world.remote, 'tag')], [[STATE_RELATIVE_PATH, OPSX_FILE, ...Object.keys(CHANGES)].sort(), '']);
    assert.deepEqual([tips(root), git(root, 'branch', '--show-current'), git(root, 'status', '--porcelain')], [before, 'mía', '']);
    git(world.remote, 'branch', '-qD', BRANCH);
    git(root, 'update-ref', '-d', `refs/remotes/origin/${BRANCH}`);
  }
});

test('la orden a mano no empieza si hay algo sin guardar: lo nombra y no publica nada', TIMEOUT, async () => {
  const world = await working();
  await put(world.root, 'notas-privadas.txt', 'mías\n');
  git(world.root, 'config', 'status.showUntrackedFiles', 'no');
  const was = await photo(world.root);
  for (const shell of SHELLS) {
    const { gh, npx, output } = await paste(world, order(await printed(shell, world.root)), { shell });
    assert.match(output, /notas-privadas\.txt/);
    assert.deepEqual([gh, npx, world.remoteBranches()], [[], [], ['main']], output);
    assert.deepEqual(await photo(world.root), was);
  }
  // Pegada en la otra terminal es un error de sintaxis, aunque no haya nada pendiente.
  if (SHELLS.length === 1) return;
  await rm(path.join(world.root, 'notas-privadas.txt'));
  const clean = await photo(world.root);
  for (const [index, shell] of SHELLS.entries()) {
    const { gh, npx, output } = await paste(world, order(await printed(shell, world.root)), { shell: SHELLS[1 - index] });
    assert.deepEqual([gh, npx, world.remoteBranches()], [[], [], ['main']], output);
    assert.deepEqual(await photo(world.root), clean);
  }
});

test('la orden a mano no publica ni pisa lo que solo tu rama ignora', TIMEOUT, async () => {
  // En GitHub todavía se sigue `config.json`; en la rama de la persona ya no, y además ignora sus claves.
  const world = await project((root) => put(root, 'config.json', 'el de todos\n'));
  const { root } = world;
  git(root, 'switch', '-qc', 'mía');
  await put(root, '.gitignore', 'node_modules/\n.env\nclaves.txt\nconfig.json\n');
  git(root, 'rm', '-q', '--cached', 'config.json');
  commit(root, 'ignora lo mío');
  await put(root, 'config.json', 'el mío\n');
  for (const shell of SHELLS) {
    const said = order(await printed(shell, root));
    for (const [prepare, name] of [[() => {}, 'config.json'], [async () => { await rm(path.join(root, 'config.json')); await put(root, 'claves.txt', 'mías\n'); }, 'claves.txt']]) {
      await prepare();
      const { gh, npx, output } = await paste(world, said, { shell });
      assert.match(output, new RegExp(name.replace('.', '\\.')));
      assert.deepEqual([gh, npx, world.remoteBranches()], [[], [], ['main']], output);
      assert.deepEqual([await read(root, name), git(root, 'branch', '--show-current'), git(root, 'status', '--porcelain')], [name === 'claves.txt' ? 'mías\n' : 'el mío\n', 'mía', '']);
    }
    await rm(path.join(root, 'claves.txt'));
    await put(root, 'config.json', 'el mío\n');
  }
});

test('la orden a mano se detiene en el paso que falla, y lo que dice devuelve la carpeta a su rama', TIMEOUT, async () => {
  const world = await working();
  const { root } = world;
  const branches = () => git(root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads');
  const before = branches();
  for (const shell of SHELLS) {
    const said = await printed(shell, root);
    for (const [prepare, undo, env] of [
      [() => {}, () => {}, { NPX_FALLA: '1' }],
      [() => put(root, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n', { mode: 0o755 }), () => rm(path.join(root, '.git/hooks/pre-commit'))],
      [() => git(root, 'remote', 'set-url', '--push', 'origin', './no-existe'), () => git(root, 'config', '--unset', 'remote.origin.pushurl')],
    ]) {
      await prepare();
      const { gh, output } = await paste(world, order(said), { env, shell });
      await undo();
      assert.deepEqual([gh, world.remoteBranches()], [[], ['main']], output);
      assert.equal(git(root, 'branch', '--show-current'), '', output);
      const [apart, back] = said.match(/`git [^`]+`/g).map((command) => command.slice(5, -1).split(' '));
      git(root, ...apart);
      git(root, ...back);
      assert.deepEqual([git(root, 'branch', '--show-current'), git(root, 'status', '--porcelain'), branches()], ['mía', '', before]);
    }
  }
});
