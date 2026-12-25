import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { run } from '../../blueprint/core/project-constructor/run.mjs';
import { BRANCH, TIMEOUT, URL_PR, caught, commit, git, open, photo, project, put, untouched } from './helpers.mjs';

/** Otra computadora con el mismo repositorio. */
function clone({ remote, root }) {
  const other = `${root} otra`;
  const settings = ['user.name=otra', 'user.email=otra@example.test', 'core.autocrlf=false', 'commit.gpgsign=false', `core.hooksPath=${path.join(other, '.git/hooks')}`];
  const result = run('git', ['clone', '-q', ...settings.flatMap((setting) => ['-c', setting]), remote, other]);
  assert.equal(result.status, 0, result.stderr);
  return other;
}
const tip = (world) => git(world.remote, 'rev-parse', BRANCH);

test('la rama de esta orden se reconoce desde otra computadora, aunque main avance o le unan main, y deja de serlo si la editan', TIMEOUT, async () => {
  const world = await project();
  await world.upgrade();
  const sent = tip(world);
  const other = open(clone(world), world.remote);
  await put(other.root, 'app/nuevo.txt', 'avance\n');
  commit(other.root, 'avance');
  git(other.root, 'push', '-q', 'origin', 'main');

  // Solo existe en GitHub: ni rama local ni PR que la nombre.
  const was = await photo(other.root);
  assert.deepEqual([(await other.upgrade()).pullRequest, other.pushes(), tip(world)], [{ created: true, url: URL_PR }, 0, sent]);
  await untouched(other, was);

  // El botón «Update branch» de GitHub agrega un merge.
  git(other.root, 'switch', '-q', BRANCH);
  git(other.root, 'merge', '-q', '--no-edit', 'main');
  git(other.root, 'push', '-q', 'origin', BRANCH);
  assert.deepEqual([(await other.upgrade()).pullRequest.created, other.pushes()], [false, 0]);

  // `--amend` conserva el sello, pero el contenido ya no es el que dice.
  git(other.root, 'reset', '-q', '--hard', sent);
  await put(other.root, 'CLAUDE.md', 'cambiado en el PR\n');
  git(other.root, 'commit', '-qa', '--amend', '--no-edit');
  git(other.root, 'push', '-q', '--force', 'origin', BRANCH);
  const edited = tip(world);
  assert.equal((await caught(other.upgrade())).code, 'UPGRADE_PR_BRANCH_FOREIGN');
  assert.deepEqual([other.pushes(), tip(world)], [0, edited]);
});

test('una rama con commits ajenos no se toca: los nombra y dice cómo seguir', TIMEOUT, async () => {
  const world = await project();
  const { root } = world;
  git(root, 'switch', '-qc', BRANCH);
  await put(root, 'app/ajeno.txt', 'mío\n');
  commit(root, 'trabajo ajeno');
  git(root, 'push', '-q', 'origin', BRANCH);
  git(root, 'switch', '-q', 'main');
  const [sent, was] = [tip(world), await photo(root)];
  const error = await caught(world.upgrade());
  assert.equal(error.code, 'UPGRADE_PR_BRANCH_FOREIGN');
  assert.match(error.details.join(), /^[0-9a-f]+ trabajo ajeno$/);
  assert.match(error.remediation, new RegExp(`abre su PR con \`gh pr create --base main --head ${BRANCH} --fill\`.*cámbiale el nombre`));
  world.pr = URL_PR;
  assert.ok((await caught(world.upgrade())).remediation.startsWith(`Sigue en su PR: ${URL_PR} Tu carpeta no cambió.`));
  assert.deepEqual([world.pushes(), tip(world)], [0, sent]);
  await untouched(world, was);

  // Si en GitHub esa rama ya no tiene nada propio, se adelanta: nunca se fuerza.
  git(root, 'push', '-q', '--force', 'origin', `main:${BRANCH}`);
  world.pr = null;
  assert.equal((await world.upgrade()).pullRequest.created, true);
  assert.match(git(world.remote, 'log', '--format=%s', `main..${BRANCH}`), /^chore\(project-os\): upgrade to v[\d.]+$/);
});
