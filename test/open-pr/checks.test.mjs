import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { HAND, TIMEOUT, caught, git, photo, project, put, untouched } from './helpers.mjs';

const hook = (root, name, text) => put(root, `.git/hooks/${name}`, `#!/bin/sh\n${text}\n`, { mode: 0o755 });

test('la compuerta del proyecto revisa el commit de la copia, donde su hook no puede', TIMEOUT, async () => {
  const change = (scope) => `## Why\nx\n\n## Pedido\n- P1: «algo»\n\n## Alcance\n- \`app/**\`\n${scope}\n## What Changes\n- x\n`;
  const world = await project(async (root) => {
    await put(root, '.project-os/gate.json', '{}\n');
    await put(root, 'openspec/changes/otro/proposal.md', change('- No tocar: `.claude/commands/**`\n'));
  });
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
    assert.match(error.remediation, HAND);
    assert.equal(error.remediation.includes('Si es un hook que necesita algo que no está en GitHub, hazlo a mano'), code !== 'UPGRADE_PR_BY_HAND');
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
