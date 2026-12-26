import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { runUpgrade } from '../../src/commands.mjs';
import { json, NEW, OPENSPEC, PEOS, peos, save, snapshot, SPEC, TOOLS, write } from './helpers.mjs';
import { APART, blueprint, copies, copyOf, FIXED, FORMER, npm, upgrade } from './older-openspec.mjs';

const SAID = `Por seguridad, OpenSpec pasa a usar cross-spawn ${FIXED['cross-spawn']} (antes 7.0.6) y zod ${FIXED.zod} (antes 4.4.3).`;
const LOCK = 'package-lock.json';
const apply = (root, options) => runUpgrade({ apply: true, blueprintRoot: blueprint, targetRoot: root, ...options });

test('con npm basta lo que imprime upgrade para quedar como un proyecto nuevo', { timeout: 180_000 }, async () => {
  const root = await copyOf();
  await npm(root, 'install -D lint@1.0.0');
  // Como lo guardan otros editores: con tabuladores y fines de línea de Windows.
  const styled = (file) => `${JSON.stringify(json(root, file), null, '\t')}\n`.replaceAll('\n', '\r\n');
  for (const file of ['package.json', LOCK]) write(root, file, styled(file));
  await save(root);
  assert.deepEqual(copies(root), FORMER);
  const check = await upgrade(root, '--check');
  assert.equal(check.code, 1, check.out);
  assert.ok(check.out.includes(SAID), check.out);
  const applied = await upgrade(root, '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.ok(applied.out.includes(SAID), applied.out);
  assert.match(applied.out, /Falta: 1\) npm ci 2\) npm run project-os:check/);
  assert.doesNotMatch(applied.out, /Falta un paso/);
  assert.deepEqual(json(root, 'package.json').overrides, { [OPENSPEC]: { 'cross-spawn': FIXED['cross-spawn'] } });
  for (const file of ['package.json', LOCK]) assert.equal(readFileSync(path.join(root, file), 'utf8'), styled(file), file);
  await npm(root, 'ci');
  assert.deepEqual(copies(root), FIXED);
  const again = await upgrade(root, '--check');
  assert.equal(again.code, 0, again.out);
  assert.doesNotMatch(again.out, /Por seguridad/);
  // Instalar otra cosa después no trae de vuelta las viejas.
  await npm(root, 'install');
  assert.deepEqual(copies(root), FIXED);
});

test('con las herramientas aparte se corrige esa carpeta y no la raíz', { timeout: 180_000 }, async () => {
  const root = await copyOf(APART);
  const original = snapshot(root);
  assert.deepEqual(copies(root, TOOLS), FORMER);
  const applied = await upgrade(root, '--apply');
  assert.ok(applied.out.includes(SAID), applied.out);
  const command = `npm ci --ignore-scripts --prefix "${TOOLS}"`;
  assert.ok(applied.out.includes(`Falta: 1) ${command} 2) pnpm run project-os:check`), applied.out);
  assert.equal(snapshot(root)['package.json'], original['package.json']);
  assert.equal(existsSync(path.join(root, LOCK)), false);
  await npm(root, command.slice(4));
  assert.deepEqual(copies(root, TOOLS), FIXED);
  const again = await upgrade(root, '--apply');
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /IN_SYNC/);

  // Si ahí también la pide la persona, la orden lleva la carpeta.
  const lock = json(root, `${TOOLS}/${LOCK}`);
  lock.packages[''].dependencies = { zod: '^4.4.3' };
  lock.packages['node_modules/zod'].version = '4.4.3';
  write(root, `${TOOLS}/${LOCK}`, lock);
  const { notices } = await runUpgrade({ blueprintRoot: blueprint, check: true, targetRoot: root });
  assert.match(notices[0], /lo pide tu package\.json\. .*: `npm install --ignore-scripts --prefix "[^"]+\/\.project-os\/toolchain" zod@[\d.]+`\. Hazlo/);
});

test('un lock que no se entiende detiene upgrade sin escribir y da el comando', { timeout: 180_000 }, async () => {
  for (const [options, folder, code] of [[{}, '', 'UPGRADE_LOCKFILE_UNUSABLE'], [APART, `${TOOLS}/`, 'TOOLCHAIN_OUTDATED']]) {
    const root = await copyOf(options);
    const lock = json(root, folder + LOCK);
    const bad = (key, entry) => ({ ...lock, packages: { ...lock.packages, [key]: entry } });
    let order;
    for (const [broken, first] of [
      // El de npm 6 se entiende, pero ahí no se puede fijar nada: instalar lo renueva.
      [{ lockfileVersion: 1, dependencies: { [PEOS]: { version: NEW }, [OPENSPEC]: { version: SPEC } } }, 'Ejecuta'],
      // Con estos npm también puede fallar: primero hay que quitarlos.
      ...['{', bad('node_modules/nada', null), bad('node_modules/zod', { ...lock.packages['node_modules/zod'], version: 4 }),
        bad('node_modules/nada', { version: '1.0.0', peerDependencies: { zod: 4 } })].map((item) => [item, `Recupera ${folder}${LOCK} con Git, o bórralo. Después ejecuta`]),
    ]) {
      write(root, folder + LOCK, broken);
      const old = snapshot(root);
      await assert.rejects(apply(root), (error) => {
        assert.equal(error.code, code, error.stack);
        order = error.remediation.split('`')[1];
        return error.remediation.startsWith(`${first} \`npm install -D -E `) && order.endsWith(` ${PEOS}@${NEW} ${OPENSPEC}@${SPEC}`);
      });
      assert.deepEqual(snapshot(root), old);
    }
    rmSync(path.join(root, folder + LOCK));
    await npm(process.cwd(), order.slice(4));
    assert.equal((await apply(root)).status, 'APPLIED');
  }
});

test('un corte se reanuda y rollback devuelve cada byte', { timeout: 180_000 }, async () => {
  for (const isolated of [false, true]) {
    const root = await copyOf(isolated ? APART : {});
    const folder = isolated ? `${TOOLS}/` : '';
    const original = snapshot(root);
    const plan = JSON.parse((await upgrade(root, '--check', '--json')).out).plan.operations.filter(({ operation }) => ['create', 'delete', 'update'].includes(operation));
    // El corte cae entre los dos archivos: el lock ya está corregido y package.json aún no.
    const written = plan.findIndex(({ target }) => target === folder + LOCK) + 1;
    assert.equal(plan[written].target, `${folder}package.json`);
    await assert.rejects(apply(root, { injectFailureAfter: written }), { code: 'INJECTED_FAILURE' });
    assert.notEqual(snapshot(root)[folder + LOCK], original[folder + LOCK]);
    assert.equal(snapshot(root)[`${folder}package.json`], original[`${folder}package.json`]);
    const resumed = await upgrade(root, '--apply');
    assert.equal(resumed.code, 0, resumed.out);
    assert.ok(resumed.out.includes(SAID), resumed.out);
    assert.ok(resumed.out.includes('Falta: 1) npm ci '), resumed.out);
    // Al repetir sin haber instalado ya no cambia nada, pero lo sigue pidiendo.
    const again = await upgrade(root, '--apply');
    assert.match(again.out, /IN_SYNC[^]*Falta: 1\) npm ci /);
    assert.ok(again.out.includes(SAID), again.out);
    assert.doesNotMatch((await upgrade(root, '--check')).out, /Por seguridad|Falta/);
    assert.deepEqual(json(root, `${folder}package.json`).overrides, { [OPENSPEC]: { 'cross-spawn': FIXED['cross-spawn'] } });
    const reverted = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(resumed.out)[1]);
    assert.equal(reverted.code, 0, reverted.out);
    assert.deepEqual(snapshot(root), original);
  }
});
