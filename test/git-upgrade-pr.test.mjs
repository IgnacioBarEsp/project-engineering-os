import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { readFile, rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { humanPlan } from '../src/cli.mjs';
import { runUpgrade } from '../src/commands.mjs';
import { STATE_RELATIVE_PATH } from '../src/constants.mjs';
import { runUpgradePullRequest } from '../src/git-upgrade-pr.mjs';
import { OPSX_PENDING } from '../src/superseded-seeds.mjs';
import { BRANCH, HAND, TIMEOUT, URL_PR, caught, failed, git, opsxTargets, photo, project, put, read, untouched } from './open-pr/helpers.mjs';
import { CHANGES, OPSX_FILE, smallUpgrade } from './open-pr/small-upgrade.mjs';

const planned = async (root) => [
  STATE_RELATIVE_PATH,
  ...(await runUpgrade({ check: true, targetRoot: root })).plan.operations
    .filter(({ operation }) => ['create', 'delete', 'update'].includes(operation)).map(({ target }) => target),
];

test('--open-pr falla antes de mutar cuando gh no está autenticado', async () => {
  for (const [result, code, advice] of [
    [failed('not logged in'), 'UPGRADE_PR_GH_AUTH_REQUIRED', /gh auth login/],
    [{ error: { code: 'ENOENT' }, status: null, stderr: '', stdout: '' }, 'UPGRADE_PR_GH_AUTH_REQUIRED_NOT_FOUND', /^Instálalo desde https:\/\/cli\.github\.com/],
  ]) {
    const calls = [];
    const error = await caught(runUpgradePullRequest({
      applyUpgrade: () => assert.fail('no debía actualizar'),
      runner(...call) { calls.push(call); return result; },
      targetRoot: '/fixture',
    }));
    assert.deepEqual([error.code, calls.length], [code, 1]);
    assert.match(error.remediation, advice);
    assert.match(error.remediation, / Tu carpeta no cambió\. No se publicó nada\.$/);
  }
});


test('--open-pr abre el PR solo con los archivos del plan, también los de carpetas nuevas', TIMEOUT, async () => {
  const world = await project(null, { real: true });
  const plan = await planned(world.root);
  assert.ok(plan.some((file) => file.startsWith('.githooks/')) && plan.includes('OPENCODE.md'));
  await utimes(path.join(world.root, 'README.md'), 1, 1); // Con esto, mirar el estado reescribiría el índice.
  const was = await photo(world.root);
  // Lo que otro programa deje en la copia no entra.
  const output = await world.upgrade({ breaks: (call, cwd) => { if (call.startsWith('git status')) writeFileSync(path.join(cwd, 'resto.txt'), ''); } });
  assert.deepEqual([output.branch, output.baseBranch, output.pullRequest], [BRANCH, 'main', { created: true, url: URL_PR }]);
  // OpenSpec está instalado en la carpeta de la persona: con eso basta para llevar también sus comandos.
  assert.deepEqual(world.published(), [...plan, ...await opsxTargets(world.root)].sort());
  await untouched(world, was);
  assert.equal(world.calls.some(({ call }) => /merge|--force |--no-verify/.test(call.replace('worktree remove --force', ''))), false);
  // En la carpeta de la persona solo se crea y se quita la copia.
  assert.deepEqual(world.calls.filter(({ call, cwd }) => cwd === world.root && call.startsWith('git')).map(({ call }) => call.split(' ').slice(1, 3).join(' ')), ['worktree add', 'worktree remove']);

  const text = humanPlan(output);
  assert.match(text, /\nTu carpeta no cambió: [^\n]+`git pull` y ejecuta `npm ci`\.\nFalta: revisar y fusionar https:\/\/example\.test\/pull\/7\n$/);
  assert.doesNotMatch(text, /rollback|Transacción/);

  // Repetirlo encuentra el mismo PR y no publica otra vez.
  const again = await world.upgrade();
  assert.deepEqual([again.pullRequest, again.mutationPerformed, world.pushes()], [{ created: false, number: 7, url: URL_PR }, false, 1]);
  await untouched(world, was);
});


test('el PR lleva los avisos que necesita quien lo fusiona, y ninguna ruta de tu equipo', TIMEOUT, async () => {
  const world = await project();
  const notices = ['viejo.yml se borra: cambia el control obligatorio.', `${OPSX_PENDING} falla C:/mi equipo.`];
  await world.upgrade({ applyUpgrade: async (copy) => ({ ...await smallUpgrade(copy, world.root), notices }) });
  const { call } = world.calls.find((entry) => entry.call.startsWith('gh pr create'));
  assert.match(call, /contiene solo los archivos de la actualización\.\n\nviejo\.yml se borra: cambia el control obligatorio\.$/);
});

test('el PR lleva las versiones corregidas, y lo que dice vale en la carpeta de la persona', TIMEOUT, async () => {
  const world = await project(async (root) => {
    const [owner, lock] = [JSON.parse(await read(root, 'package.json')), JSON.parse(await read(root, 'package-lock.json'))];
    delete owner.overrides;
    owner.dependencies = lock.packages[''].dependencies = { zod: '^4.4.3' };
    lock.packages['node_modules/cross-spawn'].version = '7.0.6';
    lock.packages['node_modules/zod'].version = '4.4.3';
    await put(root, 'package.json', JSON.stringify(owner));
    await put(root, 'package-lock.json', JSON.stringify(lock));
  }, { real: true });
  const was = await photo(world.root);
  const text = humanPlan(await world.upgrade());
  await untouched(world, was);
  const { packages } = JSON.parse(await readFile(new URL('../blueprint/core/package-lock.json', import.meta.url), 'utf8'));
  const [spawn, zod] = ['cross-spawn', 'zod'].map((name) => packages[`node_modules/${name}`].version);
  const [owner, lock] = ['package.json', 'package-lock.json'].map((file) => JSON.parse(git(world.root, 'show', `origin/${BRANCH}:${file}`)));
  assert.deepEqual(owner.overrides, { '@fission-ai/openspec': { 'cross-spawn': spawn } });
  assert.deepEqual(['cross-spawn', 'zod', '@fission-ai/openspec/node_modules/zod'].map((name) => lock.packages[`node_modules/${name}`].version), [spawn, '4.4.3', zod]);
  assert.ok(text.includes(`OpenSpec pasa a usar cross-spawn ${spawn} (antes 7.0.6) y zod ${zod} (antes 4.4.3).`), text);
  assert.ok(text.includes(`Cuando quieras corregir el tuyo: \`npm install zod@${zod}\`.`), text);
  assert.doesNotMatch(text, /project-os-copia-/);
});


test('sin OpenSpec instalado abre el PR y dice qué hacer después de fusionarlo', TIMEOUT, async () => {
  const world = await project(null, { real: true });
  await rm(path.join(world.root, 'node_modules'), { recursive: true });
  // Si la actualización se corta a la mitad, tampoco queda nada.
  const halfway = await caught(world.upgrade({ injectFailureAfter: 3 }));
  assert.equal(halfway.code, 'INJECTED_FAILURE');
  // Lo que se borra con la copia no sirve de consejo.
  assert.doesNotMatch(`${halfway.details} ${halfway.remediation}`, /project-os-copia-|--transaction|transaction=|reanudar|null/);
  assert.match(halfway.remediation, HAND);
  const { notices } = await world.upgrade();
  assert.equal(world.published().includes('.claude/commands/opsx/apply.md'), false);
  assert.match(notices.join('\n'), /^con el PR ya fusionado, sigue esto\. Los comandos de OpenSpec .*`npm ci.* Después ejecuta `node "node_modules\/[\w-]+\/bin\/project-os\.mjs" opsx-adapt --target \.`\.$/);
  assert.doesNotMatch(notices.join('\n'), /project-os-copia-/);
});


test('una carpeta con otras mayúsculas no impide abrir el PR', TIMEOUT, async () => {
  const world = await project((root) => put(root, 'Docs/guía.md', 'mío\n'));
  await world.upgrade();
  const lower = (names) => names.map((name) => name.toLowerCase()).sort();
  assert.deepEqual(lower(world.published()), lower([STATE_RELATIVE_PATH, OPSX_FILE, ...Object.keys(CHANGES)]));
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
