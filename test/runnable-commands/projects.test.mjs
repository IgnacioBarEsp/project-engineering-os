import assert from 'node:assert/strict';
import { renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { NEW, OLD, PEOS, TOOLS, execute, former, git, json, launcher, peos, project, save, snapshot, workspace, write } from '../upgrade-existing/helpers.mjs';
import { SHELLS, paste as pasteIn } from '../open-pr/shells.mjs';
import { NODE, NPX, orders, paste, printed } from './helpers.mjs';

const TIMEOUT = { timeout: 300_000 };
const STATE = '.project-constructor/state.json';
const last = (root) => json(root, STATE).lastTransaction;

test('lo que sale para deshacer y lo que pide doctor corre pegado, con las herramientas en la raíz y aparte', TIMEOUT, async () => {
  for (const isolated of [false, true]) {
    const root = await project({ isolated, version: NEW });
    write(root, '.project-os/instructions.md', '# Mías\n\n- Nada de anuncios.\n');
    const before = snapshot(root);

    const synced = JSON.parse((await peos(root, 'sync', '--json')).out);
    assert.equal(synced.rollback, `${NODE} rollback --transaction ${synced.transaction.transactionId}`);
    await paste(root, synced.rollback, 0);
    assert.deepEqual(snapshot(root), before);

    const { out } = await peos(root, 'sync');
    assert.deepEqual(orders(out), [`${NODE} rollback --transaction ${last(root)}`]);
    assert.deepEqual((await printed(root, ['rollback'])).found, orders(out), 'sin id, dice la orden entera');

    const { found } = await printed(root, ['doctor']);
    for (const order of ['sync --check --diff', 'sync', 'debt sync', 'profile enable ui']) assert.ok(found.includes(`${NODE} ${order}`), order);
    for (const order of found) if (!order.endsWith('debt sync')) await paste(root, order);
    assert.ok(json(root, '.project-constructor/config.json').activeProfiles.includes('ui'));
  }
});

test('la orden que deshace una actualización la deshace, recién hecha y con las herramientas ya instaladas', TIMEOUT, async () => {
  const root = await project({ version: OLD });
  const before = snapshot(root);
  const upgraded = JSON.parse((await peos(root, 'upgrade', '--apply', '--json')).out);
  assert.equal(upgraded.rollback, `${NPX} rollback --target . --transaction ${upgraded.transaction.transactionId}`, 'el lanzador correría la versión vieja');
  await paste(root, upgraded.rollback, 0);
  assert.deepEqual(snapshot(root), before);

  const { out } = await peos(root, 'upgrade', '--apply');
  assert.deepEqual(orders(out), [`${NPX} rollback --target . --transaction ${last(root)}`]);
  assert.equal((await execute(root, 'npm ci', [], { shell: true })).code, 0);
  const { found } = await printed(root, ['rollback']);
  assert.deepEqual(found, [`${NODE} rollback --transaction ${last(root)}`]);
  await paste(root, found[0], 0);
  assert.deepEqual(snapshot(root), before);
});

test('si el lanzador falta, quedó a medias o correría otra versión, la orden usa npx y funciona', TIMEOUT, async () => {
  for (const isolated of [false, true]) {
    const root = await project({ isolated, version: NEW });
    const modules = path.join(root, isolated ? TOOLS : '', 'node_modules');
    const folder = path.join(root, '.project-constructor');
    write(root, '.project-os/instructions.md', '# Mías\n\n- Nada de anuncios.\n');
    const before = snapshot(root);
    assert.equal((await peos(root, 'sync')).code, 0);
    await save(root);
    const expected = `${NPX} rollback --target . --transaction ${last(root)}`;
    const says = async (order, why) => assert.deepEqual((await printed(root, ['rollback'])).found, [order], why);
    await says(`${NODE} rollback --transaction ${last(root)}`, 'sano');

    for (const file of ['project-os.mjs', 'run.mjs']) {
      renameSync(path.join(folder, file), path.join(folder, `${file}.x`));
      await says(expected, `sin ${file}`);
      renameSync(path.join(folder, `${file}.x`), path.join(folder, file));
    }
    // Una actualización cortada deja el lanzador nuevo con un módulo de 1.0.0.
    write(root, '.project-constructor/toolchain.mjs', former('toolchain.mjs.txt'));
    assert.match((await launcher(root, 'status')).out, /SyntaxError/);
    await says(expected, 'módulo viejo');
    await git(root, 'checkout', '--', '.project-constructor');

    write(root, path.relative(root, path.join(modules, PEOS, 'package.json')).replaceAll('\\', '/'), { name: PEOS, version: OLD });
    await says(expected, 'instalada otra versión');
    rmSync(path.join(modules, PEOS, 'bin'), { recursive: true });
    write(root, path.relative(root, path.join(modules, PEOS, 'package.json')).replaceAll('\\', '/'), { name: PEOS, version: NEW });
    await says(expected, 'instalación a medias');
    rmSync(modules, { recursive: true });
    await says(expected, 'sin instalar');
    await paste(root, expected, 0);
    assert.deepEqual(snapshot(root), before);
  }
});

test('la orden corre desde la carpeta donde salió, aunque el proyecto esté en otra y su ruta lleve espacios', TIMEOUT, async () => {
  const root = await project({ version: NEW });
  write(root, '.project-os/instructions.md', '# Mías\n\n- Nada de anuncios.\n');
  const before = snapshot(root);
  const target = `../${path.basename(root)}`;
  const outside = path.join(workspace, 'otra');
  write(outside, 'nota.txt', 'x\n');
  for (const typed of [target, root]) {
    const synced = JSON.parse((await peos(outside, 'sync', '--target', typed, '--json')).out);
    assert.equal(synced.rollback, `node "${typed.replaceAll('\\', '/')}/.project-constructor/project-os.mjs" rollback --transaction ${last(root)}`);
    await paste(outside, synced.rollback, 0);
    assert.deepEqual(snapshot(root), before);
  }
  rmSync(path.join(root, 'node_modules'), { recursive: true });
  const synced = JSON.parse((await peos(outside, 'sync', '--target', target, '--json')).out);
  assert.equal(synced.rollback, `${NPX} rollback --target "${target}" --transaction ${last(root)}`);
  await paste(outside, synced.rollback, 0);
  assert.deepEqual(snapshot(root), before);
});

test('las dos formas corren pegadas en bash y en PowerShell', TIMEOUT, async () => {
  const made = await project({ version: NEW });
  const root = path.join(workspace, "l'app (2), [web] #1");
  renameSync(made, root);
  write(root, '.project-os/instructions.md', '# Mías\n\n- Nada de anuncios.\n');
  const before = snapshot(root);
  const outside = path.join(workspace, 'otra más');
  write(outside, 'nota.txt', 'x\n');
  for (const form of ['node "', 'npx --yes ']) {
    if (form.startsWith('npx')) rmSync(path.join(root, 'node_modules'), { recursive: true });
    for (const shell of SHELLS) {
      const { rollback } = JSON.parse((await peos(outside, 'sync', '--target', `../${path.basename(root)}`, '--json')).out);
      assert.ok(rollback.startsWith(form), rollback);
      const { output } = await pasteIn({ root: outside }, rollback, { real: true, shell });
      assert.deepEqual(snapshot(root), before, `${shell}: ${rollback}\n${output}`);
    }
  }
});
