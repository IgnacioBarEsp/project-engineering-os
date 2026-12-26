import assert from 'node:assert/strict';
import { cpSync, existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import test, { before } from 'node:test';

import { runUpgrade } from '../../src/commands.mjs';
import { CORRECTED } from '../../src/safe-openspec.mjs';
import {
  execute, follow, json, NEW, OPENSPEC, packageRoot, PEOS, peos, project, publish, save, snapshot, SPEC,
  TOOLS, workspace, write,
} from './helpers.mjs';

const blueprint = path.join(workspace, 'blueprint');
const LOCK = 'core/package-lock.json';
const FORMER = { 'cross-spawn': '7.0.6', zod: '4.4.3' };
const seed = json(path.join(packageRoot, 'blueprint'), LOCK);
const FIXED = Object.fromEntries(CORRECTED.map((name) => [name, seed.packages[`node_modules/${name}`].version]));
const SAID = `Por seguridad, OpenSpec pasa a usar cross-spawn ${FIXED['cross-spawn']} (antes 7.0.6) y zod ${FIXED.zod} (antes 4.4.3).`;

// Como en npm: OpenSpec pide una versión exacta de una y un rango de la otra. `lint` comparte la primera, como ESLint.
// El lock sembrado lleva la huella de los paquetes de npm; aquí, la de los de prueba.
before(() => {
  publish(OPENSPEC, SPEC, { bin: 'bin/openspec.js', dependencies: { 'cross-spawn': '7.0.6', zod: '^4.0.17' } });
  publish('lint', '1.0.0', { dependencies: { 'cross-spawn': '^7.0.3' } });
  for (const [name, version] of Object.entries(FORMER)) publish(name, version);
  cpSync(path.join(packageRoot, 'blueprint'), blueprint, { recursive: true });
  const lock = structuredClone(seed);
  for (const [name, version] of Object.entries(FIXED)) lock.packages[`node_modules/${name}`].integrity = publish(name, version);
  write(blueprint, LOCK, lock);
});

const upgrade = (root, ...args) => peos(root, 'upgrade', '--blueprint', blueprint, ...args);
const npm = async (root, command) => {
  const { code, out } = await execute(root, `npm ${command}`, [], { shell: true });
  assert.equal(code, 0, out);
};
// Crear un proyecto es lo más lento de este archivo: los que son iguales salen de copiar el primero.
const APART = { isolated: true, version: NEW };
const bases = {};
let count = 0;
async function copyOf(options = {}) {
  const base = bases[JSON.stringify(options)] ??= await project(options);
  const root = `${base} copia ${count += 1}`;
  cpSync(base, root, { recursive: true });
  return root;
}
// Las versiones instaladas, por ruta dentro de node_modules.
const copies = (root, folder = '.') => Object.fromEntries(CORRECTED.flatMap((name) => ['', `${OPENSPEC}/node_modules/`]
  .map((home) => [`${home}${name}`, path.join(folder, 'node_modules', home, name, 'package.json')])
  .filter(([, file]) => existsSync(path.join(root, file))).map(([at, file]) => [at, json(root, file).version])));

test('con npm basta lo que imprime upgrade para quedar como un proyecto nuevo', { timeout: 180_000 }, async () => {
  const root = await copyOf();
  await npm(root, 'install -D lint@1.0.0');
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
  // En un lock de npm 6 no se puede fijar nada: se detiene sin escribir y el comando lo renueva.
  const lock = json(root, `${TOOLS}/package-lock.json`);
  write(root, `${TOOLS}/package-lock.json`, { lockfileVersion: 1, dependencies: { [PEOS]: { version: NEW }, [OPENSPEC]: { version: SPEC } } });
  const old = snapshot(root);
  await assert.rejects(runUpgrade({ apply: true, blueprintRoot: blueprint, targetRoot: root }), (error) => {
    assert.equal(error.code, 'TOOLCHAIN_OUTDATED');
    assert.ok(error.message.endsWith(`falta fijar o instalar ${PEOS}@${NEW} y ${OPENSPEC}@${SPEC}.`), error.message);
    return error.remediation.includes(` ${PEOS}@${NEW} ${OPENSPEC}@${SPEC}\``);
  });
  assert.deepEqual(snapshot(root), old);
  // La orden lleva la carpeta. Del lock no sale nada que pueda pasar por otra orden.
  for (const [entry, said] of [
    [{ '': { ...lock.packages[''], dependencies: { zod: '^4.4.3' } } }, /lo pide tu package\.json\. .*: `npm install --ignore-scripts --prefix "[^"]+\/\.project-os\/toolchain" zod@[\d.]+`\.$/],
    [{ 'node_modules/malo\u001b[2J`; echo hola': { dependencies: { zod: '4.4.3' } } }, /lo pide otro paquete\. OpenSpec ya usa [\d.]+\.$/],
  ]) {
    write(root, `${TOOLS}/package-lock.json`, { ...lock, packages: { ...lock.packages, ...entry } });
    assert.match((await runUpgrade({ blueprintRoot: blueprint, check: true, targetRoot: root })).notices[0], said);
  }
  write(root, `${TOOLS}/package-lock.json`, lock);
  const original = snapshot(root);
  assert.deepEqual(copies(root, TOOLS), FORMER);
  const applied = await upgrade(root, '--apply');
  assert.ok(applied.out.includes(SAID), applied.out);
  const command = `npm ci --ignore-scripts --prefix "${TOOLS}"`;
  assert.ok(applied.out.includes(`Falta: 1) ${command} 2) pnpm run project-os:check`), applied.out);
  assert.equal(snapshot(root)['package.json'], original['package.json']);
  assert.equal(existsSync(path.join(root, 'package-lock.json')), false);
  await npm(root, command.slice(4));
  assert.deepEqual(copies(root, TOOLS), FIXED);
  const again = await upgrade(root, '--apply');
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /IN_SYNC/);
});

test('lo que fijó la persona no cambia y la salida lo dice', { timeout: 180_000 }, async () => {
  const root = await copyOf({ version: NEW });
  write(root, 'package.json', { ...json(root, 'package.json'), overrides: { 'cross-spawn': '7.0.6' } });
  await npm(root, 'install zod@4.4.3');
  await save(root);
  const own = json(root, 'package.json');
  const elsewhere = await runUpgrade({ blueprintRoot: blueprint, check: true, targetRoot: root });
  for (const said of [/`npm install --prefix "[^"]*mi proyecto[^"]*"`\.$/m, /`npm install --prefix "[^"]*mi proyecto[^"]*" zod@[\d.]+`\.$/m]) assert.match(elsewhere.notices.join('\n'), said);
  const applied = await upgrade(root, '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.deepEqual(json(root, 'package.json'), own);
  assert.ok(applied.out.includes(`OpenSpec pasa a usar zod ${FIXED.zod} (antes 4.4.3).`), applied.out);
  assert.ok(applied.out.includes(`Falta un paso: tu \`overrides\` deja a OpenSpec con cross-spawn 7.0.6, que tiene avisos de seguridad, y no lo cambié. Si puedes, pon ahí ${FIXED['cross-spawn']} y ejecuta \`npm install\`.`), applied.out);
  const mine = `npm install zod@${FIXED.zod}`;
  assert.ok(applied.out.includes(`Falta un paso: zod 4.4.3 tiene avisos de seguridad y no lo cambié, porque lo pide tu package.json. OpenSpec ya usa ${FIXED.zod}. Cuando quieras corregir el tuyo: \`${mine}\`.`), applied.out);
  // PEOS ya estaba instalado: aun así falta instalar lo corregido.
  assert.match(applied.out, /Falta: 1\) npm ci 2\)/);
  await npm(root, 'ci');
  assert.deepEqual(copies(root), { ...FORMER, [`${OPENSPEC}/node_modules/zod`]: FIXED.zod });

  // Y siguiendo los dos avisos ya no queda ninguna: `npm install` con el paquete instala también lo de `overrides`.
  write(root, 'package.json', { ...json(root, 'package.json'), overrides: { 'cross-spawn': FIXED['cross-spawn'] } });
  await follow(root, applied, mine);
  assert.deepEqual([...new Set(Object.values(copies(root)))].sort(), Object.values(FIXED).sort());
  const last = await upgrade(root, '--check');
  assert.equal(last.code, 0, last.out);
  assert.doesNotMatch(last.out, /seguridad/);
});

test('con otro gestor se dice qué agregar y dónde', { timeout: 180_000 }, async () => {
  const root = await copyOf({ version: NEW });
  for (const [manager, lock, text] of [
    ['pnpm', 'pnpm-lock.yaml', `a pnpm-workspace.yaml:\noverrides:\n  '${OPENSPEC}>cross-spawn': ${FIXED['cross-spawn']}\n  '${OPENSPEC}>zod': ${FIXED.zod}\ny ejecuta \`pnpm install\`.`],
    ['yarn', 'yarn.lock', `a package.json:\n"resolutions": { "${OPENSPEC}/cross-spawn": "${FIXED['cross-spawn']}", "${OPENSPEC}/zod": "${FIXED.zod}" }\ny ejecuta \`yarn install\`.`],
  ]) {
    renameSync(path.join(root, manager === 'pnpm' ? 'package-lock.json' : 'pnpm-lock.yaml'), path.join(root, lock));
    const files = snapshot(root);
    const applied = await upgrade(root, '--apply');
    assert.equal(applied.code, 0, applied.out);
    assert.ok(applied.out.includes(`Falta un paso: OpenSpec usa cross-spawn 7.0.6 y zod 4.4.3, con avisos de seguridad que PEOS no puede quitar cuando instala ${manager}. Agrega esto ${text}`), applied.out);
    assert.doesNotMatch(applied.out, /Por seguridad|npm ci/);
    for (const file of ['package.json', lock]) assert.equal(snapshot(root)[file], files[file], file);
    assert.equal(existsSync(path.join(root, 'pnpm-workspace.yaml')), false);
  }
  // Solo nombra la que falta, y cuando ya no falta ninguna, nada.
  write(root, 'node_modules/cross-spawn/package.json', { version: FIXED['cross-spawn'] });
  assert.match((await upgrade(root, '--check')).out, /OpenSpec usa zod 4\.4\.3, con avisos/);
  write(root, `node_modules/${OPENSPEC}/node_modules/zod/package.json`, { version: FIXED.zod });
  assert.doesNotMatch((await upgrade(root, '--check')).out, /seguridad/);
});

test('un corte se reanuda y rollback devuelve cada byte', { timeout: 180_000 }, async () => {
  for (const isolated of [false, true]) {
    const root = await copyOf(isolated ? APART : {});
    const folder = isolated ? `${TOOLS}/` : '';
    const original = snapshot(root);
    const plan = JSON.parse((await upgrade(root, '--check', '--json')).out).plan.operations.filter(({ operation }) => ['create', 'delete', 'update'].includes(operation));
    // El corte cae entre los dos archivos: el lock ya está corregido y package.json aún no.
    const written = plan.findIndex(({ target }) => target === `${folder}package-lock.json`) + 1;
    assert.equal(plan[written].target, `${folder}package.json`);
    await assert.rejects(runUpgrade({ apply: true, blueprintRoot: blueprint, injectFailureAfter: written, targetRoot: root }), { code: 'INJECTED_FAILURE' });
    assert.notEqual(snapshot(root)[`${folder}package-lock.json`], original[`${folder}package-lock.json`]);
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
