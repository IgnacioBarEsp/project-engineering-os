import assert from 'node:assert/strict';
import { rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { humanPlan } from '../src/cli.mjs';
import { runUpgrade } from '../src/commands.mjs';
import { STATE_RELATIVE_PATH } from '../src/constants.mjs';
import { runUpgradePullRequest } from '../src/git-upgrade-pr.mjs';
import { BRANCH, TIMEOUT, URL_PR, caught, failed, git, opsxTargets, photo, project, put, untouched } from './open-pr/helpers.mjs';

const planned = async (root) => [
  STATE_RELATIVE_PATH,
  ...(await runUpgrade({ check: true, targetRoot: root })).plan.operations
    .filter(({ operation }) => ['create', 'delete', 'update'].includes(operation)).map(({ target }) => target),
];
const hook = (root, name, text) => put(root, `.git/hooks/${name}`, `#!/bin/sh\n${text}\n`, { mode: 0o755 });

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
  const world = await project();
  const plan = await planned(world.root);
  assert.ok(plan.some((file) => file.startsWith('.githooks/')) && plan.includes('OPENCODE.md'));
  await utimes(path.join(world.root, 'README.md'), 1, 1); // Con esto, mirar el estado reescribiría el índice.
  const was = await photo(world.root);
  const output = await world.upgrade();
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

test('sin OpenSpec instalado abre el PR y dice qué hacer después de fusionarlo', TIMEOUT, async () => {
  const world = await project();
  await rm(path.join(world.root, 'node_modules'), { recursive: true });
  const { notices } = await world.upgrade();
  assert.equal(world.published().includes('.claude/commands/opsx/apply.md'), false);
  assert.match(notices.join('\n'), /siguen como antes: OpenSpec .* Con el PR ya fusionado: .*npm ci.* Después ejecuta `npm run project-os:opsx:adapt` y guárdalo con un commit\.$/);
  assert.doesNotMatch(notices.join('\n'), /project-os-copia-/);
});

test('una carpeta con otras mayúsculas no impide abrir el PR', TIMEOUT, async () => {
  const world = await project(async (root) => {
    git(root, 'mv', 'docs', 'docs-2');
    git(root, 'mv', 'docs-2', 'Docs');
  });
  const lower = (names) => names.map((name) => name.toLowerCase()).sort();
  const plan = await planned(world.root);
  assert.ok(plan.some((file) => file.startsWith('docs/')) || git(world.root, 'config', 'core.ignorecase') === 'true');
  await world.upgrade();
  assert.deepEqual(lower(world.published()), lower([...plan, ...await opsxTargets(world.root)]));
});

test('la compuerta del proyecto revisa el commit de la copia, donde su hook no puede', TIMEOUT, async () => {
  const change = (scope) => `## Why\nx\n\n## Pedido\n- P1: «algo»\n\n## Alcance\n- \`app/**\`\n${scope}\n## What Changes\n- x\n`;
  const world = await project((root) => put(root, 'openspec/changes/otro/proposal.md', change('- No tocar: `.claude/commands/**`\n')));
  const was = await photo(world.root);
  const error = await caught(world.upgrade());
  assert.equal(error.code, 'UPGRADE_PR_GATE_REJECTED');
  assert.match(error.details.join('\n'), /\.claude\/commands.*Qué hacer: /);
  assert.equal(world.pushes(), 0);
  await untouched(world, was);

  // Sin esa prohibición en GitHub, el mismo comando pasa.
  await put(world.root, 'openspec/changes/otro/proposal.md', change(''));
  git(world.root, 'commit', '-qam', 'sin prohibición');
  git(world.root, 'push', '-q', 'origin', 'main');
  assert.equal((await world.upgrade()).pullRequest.created, true);
});

test('los hooks del proyecto corren en la copia, y se dice cuando no están en GitHub', TIMEOUT, async () => {
  const world = await project();
  const was = async () => photo(world.root);
  for (const [name, text, code, detail] of [
    ['pre-commit', 'echo "el hook dice no" >&2; exit 1', 'UPGRADE_PR_COMMIT_FAILED', 'el hook dice no'],
    ['pre-commit', 'echo x > extra.txt; git add extra.txt', 'UPGRADE_PR_BY_HAND', 'extra.txt'],
    ['pre-push', 'echo "aún no" >&2; exit 1', 'UPGRADE_PR_PUSH_FAILED', 'aún no'],
  ]) {
    await hook(world.root, name, text);
    const before = await was();
    const error = await caught(world.upgrade());
    assert.equal(error.code, code);
    assert.match(error.details[0], new RegExp(`^${detail}`));
    assert.match(error.remediation, /\nPara hacerlo a mano, .*\n {2}git fetch origin main\n/);
    assert.deepEqual([await was(), world.remoteBranches()], [before, ['main']]);
    await rm(path.join(world.root, '.git/hooks', name));
  }

  // Como husky: los hooks viven en una carpeta que Git ignora.
  git(world.root, 'config', 'core.hooksPath', '.husky/_');
  await put(world.root, '.husky/_/.gitignore', '*\n');
  const { notices, pullRequest } = await world.upgrade();
  assert.equal(pullRequest.created, true);
  assert.match(notices.join('\n'), /^mira la CI del PR\. Tus hooks de \.husky\/_ no están en main de GitHub/);
});
