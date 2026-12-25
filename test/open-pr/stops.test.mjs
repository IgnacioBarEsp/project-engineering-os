import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ConstructorError } from '../../src/errors.mjs';
import { runUpgradePullRequest } from '../../src/git-upgrade-pr.mjs';
import { BRANCH, HAND, TIMEOUT, URL_PR, at, caught, photo, project, untouched } from './helpers.mjs';

test('si se detiene antes de publicar, no hay nada que deshacer y al repetir abre el PR', TIMEOUT, async () => {
  const world = await project();
  const was = await photo(world.root);
  for (const [options, code, hand] of [
    [at('git worktree add'), 'UPGRADE_PR_COPY_FAILED'],
    [at('git ls-remote'), 'UPGRADE_PR_FETCH_FAILED'],
    [at('git ls-remote', { status: 0, stderr: '', stdout: '' }), 'UPGRADE_PR_FETCH_FAILED'],
    [at('git fetch'), 'UPGRADE_PR_FETCH_FAILED'],
    [at('git reset'), 'UPGRADE_PR_COPY_FAILED'],
    [{ injectFailureAfter: 3 }, 'INJECTED_FAILURE', true],
    [at('git status'), 'UPGRADE_PR_STAGE_FAILED', true],
    [at('git push'), 'UPGRADE_PR_PUSH_FAILED', true],
  ]) {
    const error = await caught(world.upgrade(options));
    assert.equal(error.code, code, error.stack);
    assert.match(error.remediation, / Tu carpeta no cambió\. (?:No se publicó nada|Si la rama alcanzó a subir, al repetir se sigue desde ella)\./);
    assert.equal(HAND.test(error.remediation), Boolean(hand), `${code}: ${error.remediation}`);
    // Lo que se borra con la copia no sirve de consejo.
    assert.doesNotMatch(`${error.details} ${error.remediation}`, /project-os-copia-|--transaction|transaction=|reanudar|null/);
    await untouched(world, was);
  }
  assert.deepEqual(world.remoteBranches(), ['main']);
  assert.deepEqual((await world.upgrade()).pullRequest, { created: true, url: URL_PR });
  await untouched(world, was);
});

test('si se detiene con la rama ya publicada, al repetir abre el PR que faltaba sin volver a publicar', TIMEOUT, async () => {
  const world = await project();
  const was = await photo(world.root);
  const lost = await caught(world.upgrade(at('gh pr create')));
  assert.equal(lost.code, 'UPGRADE_PR_CREATE_FAILED');
  assert.equal(lost.remediation, `Corrige esa causa y repite el comando. Tu carpeta no cambió. La rama ${BRANCH} ya está en GitHub: al repetir se abre su PR.`);
  for (const options of [at('gh pr list'), at('gh pr list', { status: 0, stderr: '', stdout: '<html>' })]) {
    assert.equal((await caught(world.upgrade(options))).code, 'UPGRADE_PR_QUERY_FAILED');
  }
  await untouched(world, was);
  assert.deepEqual([(await world.upgrade()).pullRequest, world.pushes()], [{ created: true, url: URL_PR }, 1]);
});

test('un error que nadie esperaba también borra la copia', TIMEOUT, async () => {
  const world = await project();
  const was = await photo(world.root);
  for (const [failure, code] of [[new Error('se acabó el disco'), 'UNEXPECTED_ERROR'], [new ConstructorError('SIN_CONSEJO', 'se acabó el disco'), 'SIN_CONSEJO']]) {
    const error = await caught(runUpgradePullRequest({ applyUpgrade: async () => { throw failure; }, runner: world.runner(), targetRoot: world.root }));
    assert.deepEqual([error.code, error.message], [code, 'se acabó el disco']);
    assert.match(error.remediation, /^Corrige esa causa y repite el comando\. Tu carpeta no cambió\. No se publicó nada\.\nPara hacerlo a mano/);
    await untouched(world, was);
  }
});
