import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  ALL, CONTRACT, execute, follow, former, installed, json, launcher, NEW, OLD, OPENSPEC, packageRoot,
  peos, PEOS, PIN_TOOLS, project, snapshot, SPEC, TOOLS, workspace, write,
} from './helpers.mjs';

test('con las herramientas aparte, upgrade se detiene sin escribir y su comando lo resuelve', { timeout: 180_000 }, async () => {
  const root = await project({ isolated: true });
  const original = snapshot(root);
  let stopped;
  for (const mode of ['--check', '--apply']) {
    stopped = await peos(root, 'upgrade', mode);
    assert.equal(stopped.code, 2, stopped.out);
    assert.match(stopped.out, new RegExp(`TOOLCHAIN_OUTDATED: Las herramientas de PEOS en ${TOOLS} no están listas: falta fijar o instalar ${PEOS} ${NEW} \\(hay ${OLD}\\)\\.[\\s\\S]*repite el comando\\. No se escribió nada\\.`));
    assert.deepEqual(snapshot(root), original);
  }
  await follow(root, stopped, PIN_TOOLS);

  // Fijada pero sin instalar, como en un clon nuevo: basta con el lock.
  rmSync(path.join(root, TOOLS, 'node_modules'), { recursive: true });
  const missing = await peos(root, 'upgrade', '--apply');
  assert.ok(missing.out.includes(`${PEOS} ${NEW} y ${OPENSPEC} ${SPEC}.`), missing.out);
  await follow(root, missing, `npm ci --ignore-scripts --prefix "${TOOLS}"`);

  const applied = await peos(root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.match(applied.out, /Falta: 1\) pnpm run project-os:check 2\)/, 'la raíz no usa npm: no hay nada que instalar en ella');
  assert.equal(existsSync(path.join(root, 'package-lock.json')), false);
  assert.equal(snapshot(root)['package.json'], original['package.json']);
  for (const args of [['hooks'], ['status'], ['sync', '--check'], ['upgrade', '--check']]) {
    const result = await launcher(root, ...args);
    assert.equal(result.code, 0, `${args}: ${result.out}`);
  }
  assert.match((await launcher(root, 'gate', '--base', 'main')).out, /huella/);
});

test('con las herramientas aparte y PEOS también en la raíz, quedan las dos al día', { timeout: 180_000 }, async () => {
  const root = await project({ isolated: true, rootDeclares: true });
  await follow(root, await peos(root, 'upgrade', '--apply'), PIN_TOOLS);
  const applied = await peos(root, 'upgrade', '--apply');
  assert.match(applied.out, /Falta: 1\) npm ci 2\) npm run project-os:check/);
  assert.equal((await execute(root, 'npm ci', [], { shell: true })).code, 0);
  assert.deepEqual([installed(root), installed(root, TOOLS)], [NEW, NEW]);
  assert.equal((await execute(root, 'npm run project-os:sync:check', [], { shell: true })).code, 0);
  assert.equal((await launcher(root, 'hooks')).code, 0);

  // Al revertir hay que devolver las dos.
  const reverted = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(applied.out)[1]);
  await follow(root, reverted, PIN_TOOLS.replace(NEW, OLD));
  await follow(root, reverted, 'npm ci');
  assert.deepEqual([installed(root), installed(root, TOOLS)], [OLD, OLD]);

  // Sin lock de npm en la raíz, PEOS no puede fijarla: lo hace el gestor del proyecto.
  assert.equal((await execute(root, PIN_TOOLS, [], { shell: true })).code, 0);
  rmSync(path.join(root, 'package-lock.json'));
  write(root, 'pnpm-lock.yaml', '');
  const original = snapshot(root);
  const foreign = await peos(root, 'upgrade', '--apply');
  assert.equal(foreign.code, 2, foreign.out);
  assert.ok(foreign.out.includes(`\`pnpm add -D -E ${PEOS}@${NEW}\``), foreign.out);
  assert.deepEqual(snapshot(root), original);
  write(root, 'package.json', { ...json(root, 'package.json'), devDependencies: { [PEOS]: NEW } });
  const last = await peos(root, 'upgrade', '--apply');
  assert.equal(last.code, 0, last.out);
  write(root, `node_modules/${PEOS}/package.json`, { version: NEW });
  const undone = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(last.out)[1]);
  assert.ok(undone.out.includes(`\`pnpm add -D -E ${PEOS}@${OLD}\``), undone.out);
  assert.doesNotMatch(undone.out, /`npm (?:ci|install)(?! -D -E --ignore-scripts --prefix)/, 'la raíz es del otro gestor: no se manda npm ahí');
});

test('listas son todas las herramientas que PEOS fija, no solo PEOS', { timeout: 180_000 }, async () => {
  for (const [isolated, spec] of [[true, null], [true, '1.5.0'], [false, '1.5.0']]) {
    const root = await project({ isolated, spec });
    const original = snapshot(root);
    const stopped = await peos(root, 'upgrade', '--apply');
    assert.equal(stopped.code, 2, stopped.out);
    assert.ok(stopped.out.includes(`${PEOS} ${NEW} (hay ${OLD}) y ${OPENSPEC} ${SPEC}${spec ? ` (hay ${spec})` : ''}.`), stopped.out);
    assert.deepEqual(snapshot(root), original);
    await follow(root, stopped, `npm install -D -E ${isolated ? `--ignore-scripts --prefix "${TOOLS}" ` : ''}${ALL}`);
    const applied = await peos(root, 'upgrade', '--apply');
    assert.equal(applied.code, 0, applied.out);
    assert.match(applied.out, /Falta: 1\) p?npm run project-os:check 2\)/, 'no queda nada por instalar');
  }
});

test('con las herramientas aparte, los avisos sobre una semilla editada nombran rutas que existen', { timeout: 180_000 }, async () => {
  const root = await project({ isolated: true, version: NEW });
  write(root, CONTRACT, former('openspec-ownership.json').replace('TLDR.md', 'TLDR.md y NOTAS.md'));
  const applied = await peos(root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.doesNotMatch(applied.out, /npx project-os/);
  const [, command, bin] = /Después ejecuta `(node "([^"]+)" opsx-adapt --target \.)`/.exec(applied.out);
  assert.equal(bin, `${TOOLS}/node_modules/${PEOS}/bin/project-os.mjs`);
  assert.doesNotMatch((await execute(root, command, [], { shell: true })).out, /Cannot find module/);
  const [, template] = new RegExp(`está en ${TOOLS}/node_modules/${PEOS}/(\\S+\\.json)\\.`).exec(applied.out);
  assert.ok(existsSync(path.join(packageRoot, template)), template);
});

test('el comando impreso vale en la carpeta donde se ejecutó', { timeout: 180_000 }, async () => {
  const root = await project({ isolated: true });
  const elsewhere = path.join(workspace, 'otra carpeta');
  mkdirSync(elsewhere);
  const target = `../${path.basename(root)}`;
  await follow(elsewhere, await peos(elsewhere, 'upgrade', '--target', target, '--apply'), PIN_TOOLS.replace(TOOLS, `${target}/${TOOLS}`));
  const applied = await peos(elsewhere, 'upgrade', '--target', target, '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.deepEqual(readdirSync(elsewhere), []);
  // Los pasos que quedan son todos para la carpeta del proyecto, y así van escritos.
  const plain = await project();
  assert.match((await peos(elsewhere, 'upgrade', '--target', `../${path.basename(plain)}`, '--apply')).out, /Falta: 1\) npm ci 2\) npm run/);
});
