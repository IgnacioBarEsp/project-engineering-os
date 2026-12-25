import assert from 'node:assert/strict';
import { rename } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { runUpgrade } from '../../src/commands.mjs';
import { CONSTRUCTOR_VERSION, STATE_RELATIVE_PATH } from '../../src/constants.mjs';
import { BRANCH, HAND, TIMEOUT, caught, commit, git, photo, project, put, read, untouched } from './helpers.mjs';
import { SHELLS, order, paste, within } from './shells.mjs';

test('si hay que instalar herramientas se detiene antes de actualizar y da el comando exacto', TIMEOUT, async () => {
  const world = await project(null, { real: true });
  const { root } = world;
  const peos = `create-project-engineering-os@${CONSTRUCTOR_VERSION}`;
  const edit = async (file, change) => put(root, file, JSON.stringify(change(JSON.parse(await read(root, file)))));
  const pin = (version) => () => edit('package.json', (owner) => ({ ...owner, devDependencies: { ...owner.devDependencies, 'create-project-engineering-os': version } }));
  for (const [install, message, prepare] of [
    [`npm install -D -E ${peos}`, /pide PEOS \^0\.5\.0/, pin('^0.5.0')],
    [`pnpm add --ignore-scripts -D -E ${peos}`, /instalar la versión nueva de PEOS/, async () => {
      await pin('0.9.0')();
      await rename(path.join(root, 'package-lock.json'), path.join(root, 'pnpm-lock.yaml'));
    }],
    [`npm install -D -E --ignore-scripts --prefix ".project-os/toolchain" ${peos} @fission-ai/openspec@1.6.0`, /instalar la versión nueva de PEOS/,
      () => edit('.project-constructor/config.json', (config) => ({ ...config, toolchainRoot: '.project-os/toolchain' }))],
  ]) {
    await prepare();
    commit(root, 'otras herramientas');
    git(root, 'push', '-q', 'origin', 'main');
    const was = await photo(root);
    const error = await caught(world.upgrade());
    assert.equal(error.code, 'UPGRADE_PR_BY_HAND');
    assert.match(error.message, message);
    // Después de pasar a la versión de GitHub y antes de actualizar.
    const said = ['git switch --detach FETCH_HEAD', install, `npx --yes ${peos} upgrade --target . --apply`].map((step) => order(error.remediation).indexOf(step));
    assert.ok(said[0] > 0 && said[0] < said[1] && said[1] < said[2], order(error.remediation));
    await untouched(world, was);
  }

  // Ya actualizado, no pide instalar nada.
  await edit('.project-constructor/state.json', (state) => ({ ...state, packageVersion: CONSTRUCTOR_VERSION }));
  git(root, 'commit', '-qam', 'actualizado a mano');
  git(root, 'push', '-q', 'origin', 'main');
  assert.equal((await caught(world.upgrade())).code, 'UPGRADE_PR_NOTHING_TO_PUBLISH');
  assert.deepEqual([world.pushes(), world.remoteBranches()], [0, ['main']]);
});

test('si .gitignore excluye archivos de PEOS se detiene, y la orden que imprime termina el trabajo', TIMEOUT, async () => {
  const world = await project(async (root) => {
    await put(root, '.gitignore', 'node_modules/\n.env\nCLAUDE.md\n');
    git(root, 'rm', '-q', '--cached', 'CLAUDE.md');
  }, { real: true });
  const { root } = world;
  const was = await photo(root);
  const halfway = await caught(world.upgrade({ injectFailureAfter: 3 }));
  assert.equal(halfway.code, 'INJECTED_FAILURE');
  // Lo que se borra con la copia no sirve de consejo.
  assert.doesNotMatch(`${halfway.details} ${halfway.remediation}`, /project-os-copia-|--transaction|transaction=|reanudar|null/);
  assert.match(halfway.remediation, HAND);
  const shell = SHELLS.at(-1);
  const error = await within(shell, () => caught(world.upgrade()));
  assert.deepEqual([error.code, error.details], ['UPGRADE_PR_BY_HAND', ['CLAUDE.md']]);
  assert.match(error.remediation, /^Tu carpeta no cambió\. No se publicó nada\.\nPara hacerlo a mano, /);
  assert.deepEqual([world.pushes(), world.remoteBranches()], [0, ['main']]);
  await untouched(world, was);

  const pasted = await paste(world, order(error.remediation), { real: true, shell });
  assert.equal(pasted.gh.length, 1, pasted.output);
  assert.ok(world.published().includes('.githooks/pre-commit'));
  assert.equal(world.published().some((file) => /transactions|CLAUDE\.md/.test(file)), false);
  // Al fusionarlo y traerlo, la carpeta queda al día, también la copia ignorada.
  git(root, 'merge', '-q', '--ff-only', `origin/${BRANCH}`);
  assert.notEqual(await read(root, 'CLAUDE.md'), 'versión anterior\n');
  assert.equal((await runUpgrade({ check: true, targetRoot: root })).status, 'IN_SYNC');
});

test('un archivo que choca detiene --open-pr con su consejo; si ya está al día, lo dice', TIMEOUT, async () => {
  const world = await project(null, { real: true });
  const { root } = world;
  await put(root, 'CLAUDE.md', 'editado por la persona\n');
  commit(root, 'edición');
  git(root, 'push', '-q', 'origin', 'main');
  const was = await photo(root);
  const alone = await caught(runUpgrade({ apply: true, targetRoot: root }));
  const error = await caught(world.upgrade());
  assert.deepEqual([error.code, error.details], ['PLAN_CONFLICT', alone.details]);
  // A mano chocaría igual: lo que cuenta es lo que hay en GitHub.
  assert.equal(error.remediation, `${alone.remediation} Repítelo cuando ese cambio esté en main de GitHub. Tu carpeta no cambió. No se publicó nada.`);
  await untouched(world, was);

  await put(root, 'CLAUDE.md', 'versión anterior\n');
  await runUpgrade({ apply: true, targetRoot: root });
  git(root, 'add', '-A', '--', '.', ':!.project-constructor/*transactions');
  git(root, 'commit', '-qm', 'actualizado');
  git(root, 'push', '-q', 'origin', 'main');
  const current = await caught(world.upgrade());
  assert.deepEqual([current.code, current.remediation, world.pushes()], ['UPGRADE_PR_NOTHING_TO_PUBLISH', 'No falta nada. Tu carpeta no cambió. No se publicó nada.', 0]);
});

test('si GitHub tiene una versión más nueva de PEOS, o ninguna, lo dice y no escribe', TIMEOUT, async () => {
  const world = await project(async (root) => {
    const state = JSON.parse(await read(root, STATE_RELATIVE_PATH));
    await put(root, STATE_RELATIVE_PATH, JSON.stringify({ ...state, packageVersion: '99.0.0' }));
  }, { real: true });
  const newer = await caught(world.upgrade());
  assert.equal(newer.code, 'CLI_OUTDATED');
  assert.equal(newer.remediation, 'Ejecuta `npx --yes create-project-engineering-os@99.0.0 upgrade --target . --apply --open-pr`. No se escribió nada. Tu carpeta no cambió. No se publicó nada.');

  // PEOS está en la carpeta, pero nadie lo subió.
  git(world.root, 'rm', '-rq', '--cached', '.project-constructor');
  git(world.root, 'commit', '-qm', 'sin PEOS');
  git(world.root, 'push', '-q', 'origin', 'main');
  const was = await photo(world.root);
  const none = await caught(world.upgrade());
  assert.deepEqual([none.code, none.remediation], ['UPGRADE_PR_BASE_WITHOUT_PEOS', 'Si ya lo tienes en tu carpeta, súbelo a esa rama y repite el comando. Tu carpeta no cambió. No se publicó nada.']);
  assert.equal(world.pushes(), 0);
  await untouched(world, was);
});
