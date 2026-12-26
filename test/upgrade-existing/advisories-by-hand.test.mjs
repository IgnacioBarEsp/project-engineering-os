import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { resolveLocalToolchain } from '../../blueprint/core/project-constructor/toolchain.mjs';
import { runUpgrade } from '../../src/commands.mjs';
import { secureTools } from '../../src/safe-openspec.mjs';
import { follow, json, NEW, OPENSPEC, peos, save, snapshot, SPEC, workspace, write } from './helpers.mjs';
import { blueprint, copies, copyOf, FIXED, FORMER, npm, upgrade } from './older-openspec.mjs';

const { 'cross-spawn': SPAWN, zod: ZOD } = FIXED;
const LATER = 'Hazlo con la actualización ya guardada en un commit: después, `rollback` no podrá deshacerla.';
const versions = (root) => [...new Set(Object.values(copies(root)))].sort();
const edit = (root, change) => write(root, 'package.json', { ...json(root, 'package.json'), ...change });
const noticesOf = async (root) => (await runUpgrade({ blueprintRoot: blueprint, check: true, targetRoot: root })).notices;

test('lo que fijó la persona no cambia y la salida lo dice', { timeout: 180_000 }, async () => {
  const root = await copyOf({ version: NEW });
  edit(root, { overrides: { 'cross-spawn': '7.0.6' } });
  await npm(root, 'install zod@4.4.3');
  await save(root);
  const own = json(root, 'package.json');
  const elsewhere = (await noticesOf(root)).join('\n');
  for (const said of [/`npm install --prefix "[^"]*mi proyecto[^"]*"`\. Hazlo/, /`npm install --prefix "[^"]*mi proyecto[^"]*" zod@[\d.]+`\. Hazlo/]) assert.match(elsewhere, said);
  const applied = await upgrade(root, '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.deepEqual(json(root, 'package.json'), own);
  assert.ok(applied.out.includes(`OpenSpec pasa a usar zod ${ZOD} (antes 4.4.3).`), applied.out);
  assert.ok(applied.out.includes(`Falta un paso: tu \`overrides\` deja a OpenSpec con cross-spawn 7.0.6, que tiene avisos de seguridad, y no lo cambié. Si puedes, pon ahí ${SPAWN} y ejecuta \`npm install\`. ${LATER}`), applied.out);
  const mine = `npm install zod@${ZOD}`;
  assert.ok(applied.out.includes(`Falta un paso: zod 4.4.3 tiene avisos de seguridad y no lo cambié, porque lo pide tu package.json. OpenSpec ya usa ${ZOD}. Cuando quieras corregir el tuyo: \`${mine}\`. ${LATER}`), applied.out);
  // PEOS ya estaba instalado: aun así falta instalar lo corregido.
  assert.match(applied.out, /Falta: 1\) npm ci 2\)/);
  await npm(root, 'ci');
  assert.deepEqual(copies(root), { ...FORMER, [`${OPENSPEC}/node_modules/zod`]: ZOD });

  // Y siguiendo los dos avisos ya no queda ninguna: `npm install` con el paquete instala también lo de `overrides`.
  edit(root, { overrides: { 'cross-spawn': SPAWN } });
  await follow(root, applied, mine);
  assert.deepEqual(versions(root), Object.values(FIXED).sort());
  const last = await upgrade(root, '--check');
  assert.equal(last.code, 0, last.out);
  assert.doesNotMatch(last.out, /seguridad/);
});

test('seguir el consejo deja npm funcionando aunque overrides y package.json pidan lo mismo', { timeout: 180_000 }, async () => {
  for (const [override, put] of [['$zod', ''], ['4.4.3', 'pon ahí "$zod" y ']]) {
    const root = await copyOf({ version: NEW });
    edit(root, { dependencies: { zod: '4.4.3' }, overrides: { zod: override } });
    await npm(root, 'install');
    const applied = await upgrade(root, '--apply');
    const order = `npm install zod@${ZOD}`;
    assert.ok(applied.out.includes(`tu \`overrides\` deja a OpenSpec con zod 4.4.3, que tiene avisos de seguridad, y no lo cambié. Si puedes, ${put}ejecuta \`${order}\`.`), applied.out);
    const { overrides } = json(root, 'package.json');
    assert.equal(overrides.zod, override);
    if (put) edit(root, { overrides: { ...overrides, zod: '$zod' } });
    await follow(root, applied, order);
    for (const command of ['install', 'ls']) await npm(root, command);
    assert.deepEqual(versions(root), Object.values(FIXED).sort());
    // Por eso pide guardarla antes.
    assert.match((await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(applied.out)[1])).out, /ROLLBACK_CONFLICT/);
  }
});

test('lo que pide un workspace se corrige con el comando que da la salida', { timeout: 180_000 }, async () => {
  const root = await copyOf({ version: NEW });
  const app = 'apps/mi app';
  write(root, `${app}/package.json`, { name: 'app', version: '1.0.0', devDependencies: { zod: '^4.4.3' } });
  edit(root, { workspaces: [app] });
  await npm(root, 'install');
  await npm(root, `install zod@4.4.3 -w "${app}"`);
  const applied = await upgrade(root, '--apply');
  assert.ok(applied.out.includes(`porque lo pide ${app}. OpenSpec ya usa ${ZOD}.`), applied.out);
  await npm(root, 'ci');
  await follow(root, applied, `npm install zod@${ZOD} -w "${app}"`);
  assert.deepEqual(versions(root), Object.values(FIXED).sort());
  assert.equal(json(root, `${app}/package.json`).devDependencies.zod, `^${ZOD}`);
});

test('del lock no sale nada que pueda pasar por otra orden', { timeout: 180_000 }, async () => {
  const root = await copyOf({ version: NEW });
  const lock = json(root, 'package-lock.json');
  for (const [entries, said] of [
    [{ 'node_modules/malo\u001b[2J`; echo hola': { dependencies: { zod: '4.4.3' } } }, /lo pide otro paquete\. OpenSpec ya usa [\d.]+\.$/],
    ...['apps/$(x)', 'apps/`x`', 'apps/x" & y', '-g', 'apps/\u202eppa'].map((key) => (
      [{ [key]: { dependencies: { zod: '4.4.3' } } }, /lo pide otro paquete\. OpenSpec ya usa [\d.]+\.$/])),
    [{ 'node_modules/lint': { dependencies: { zod: '4.4.3' } }, 'apps/año (1)': { dependencies: { zod: '^4.4.3' } }, 'apps/año': { dependencies: { zod: '^4.4.3' } } },
      /lo pide lint y otro paquete y apps\/año\. OpenSpec ya usa [\d.]+\. Cuando quieras corregir el tuyo: `npm install [^`]* zod@[\d.]+ -w "apps\/año"`\. Hazlo/],
  ]) {
    write(root, 'package-lock.json', { ...lock, packages: { ...lock.packages, ...entries } });
    assert.match((await noticesOf(root))[0], said);
  }
});

const YAML = ` a pnpm-workspace.yaml, sin repetir \`overrides:\` si ya lo tienes:\noverrides:\n  '${OPENSPEC}>cross-spawn': ${SPAWN}\n  '${OPENSPEC}>zod': ${ZOD}\ny ejecuta \`pnpm install\`.`;
const FIELD = (sign, manager) => ` a package.json, sin repetir \`resolutions\` si ya lo tienes:\n"resolutions": { "${OPENSPEC}${sign}cross-spawn": "${SPAWN}", "${OPENSPEC}${sign}zod": "${ZOD}" }\ny ejecuta \`${manager} install\`.`;
const USES = (manager) => `OpenSpec usa cross-spawn 7.0.6 y zod 4.4.3, con avisos de seguridad que PEOS no puede quitar cuando instala ${manager}. Agrega esto`;

test('con pnpm las líneas van donde esa versión las lee', async () => {
  const root = path.join(workspace, 'con enlaces');
  // Así lo deja pnpm: OpenSpec es un enlace, y lo que usa está junto al paquete de verdad y no en la raíz.
  const store = `node_modules/.pnpm/${OPENSPEC.replace('/', '+')}@${SPEC}/node_modules`;
  write(root, `${store}/${OPENSPEC}/package.json`, { name: OPENSPEC, version: SPEC });
  for (const [name, version] of Object.entries(FORMER)) write(root, `${store}/${name}/package.json`, { name, version });
  mkdirSync(path.join(root, 'node_modules/@fission-ai'), { recursive: true });
  symlinkSync(path.join(root, store, OPENSPEC), path.join(root, 'node_modules', OPENSPEC), 'junction');
  write(root, 'pnpm-lock.yaml', '');
  const seedLock = readFileSync(path.join(blueprint, 'core/package-lock.json'));
  const notices = async () => (await secureTools({ from: root, identity: [], location: resolveLocalToolchain(root), seedLock, targetRoot: root })).notices;
  const own = { which: '2.0.2' };
  for (const [version, manifest, text] of [
    ['9.15.9', {}, FIELD('>', 'pnpm')],
    ['10.5.0', {}, FIELD('>', 'pnpm')],
    ['10.5.2', {}, YAML],
    ['10.34.10', {}, YAML],
    // Lo que diga package.json anula ahí lo de pnpm-workspace.yaml.
    ['10.34.10', { pnpm: { overrides: own } }, FIELD('>', 'pnpm')],
    ['10.34.10', { resolutions: own }, FIELD('>', 'pnpm')],
    ['11.29.1', { pnpm: { overrides: own }, resolutions: own }, YAML],
    ['12.30.1', {}, YAML],
    [null, {}, YAML],
  ]) {
    write(root, 'package.json', { private: true, ...manifest });
    // La 9 lo guarda en YAML y las siguientes en JSON.
    write(root, 'node_modules/.modules.yaml', version?.startsWith('9') ? `layoutVersion: 5\npackageManager: pnpm@${version}\n` : { packageManager: `pnpm@${version ?? ''}` });
    assert.deepEqual(await notices(), [USES('pnpm') + text], `${version} ${JSON.stringify(manifest)}`);
  }
  rmSync(path.join(root, 'node_modules/.modules.yaml'));
  assert.deepEqual(await notices(), [USES('pnpm') + YAML]);
  // Una versión sin avisos no se nombra, aunque no sea la que siembra PEOS.
  write(root, `${store}/cross-spawn/package.json`, { version: '7.1.1' });
  assert.match((await notices())[0], /^OpenSpec usa zod 4\.4\.3, con avisos/);
});

test('con otro gestor se dice qué agregar y dónde', { timeout: 180_000 }, async () => {
  const root = await copyOf({ version: NEW });
  let transaction;
  for (const [manager, lock, text] of [['pnpm', 'pnpm-lock.yaml', YAML], ['yarn', 'yarn.lock', FIELD('/', 'yarn')]]) {
    renameSync(path.join(root, manager === 'pnpm' ? 'package-lock.json' : 'pnpm-lock.yaml'), path.join(root, lock));
    const files = snapshot(root);
    const applied = await upgrade(root, '--apply');
    assert.equal(applied.code, 0, applied.out);
    assert.ok(applied.out.includes(`Falta un paso: ${USES(manager)}${text}`), applied.out);
    assert.doesNotMatch(applied.out, /Por seguridad|npm ci/);
    transaction ??= /Transacción: (\S+)/.exec(applied.out)[1];
    for (const file of ['package.json', lock]) assert.equal(snapshot(root)[file], files[file], file);
    assert.equal(existsSync(path.join(root, 'pnpm-workspace.yaml')), false);
  }
  // Solo nombra la que falta, y cuando ya no falta ninguna, nada.
  write(root, 'node_modules/cross-spawn/package.json', { version: SPAWN });
  assert.match((await upgrade(root, '--check')).out, /OpenSpec usa zod 4\.4\.3, con avisos/);
  write(root, `node_modules/${OPENSPEC}/node_modules/zod/package.json`, { version: ZOD });
  assert.doesNotMatch((await upgrade(root, '--check')).out, /seguridad/);
  // Pegar las líneas no impide deshacer: con estos gestores, upgrade no escribe ninguno de los dos archivos.
  edit(root, { resolutions: {} });
  write(root, 'pnpm-workspace.yaml', 'overrides:\n');
  const reverted = await peos(root, 'rollback', '--transaction', transaction);
  assert.equal(reverted.code, 0, reverted.out);
});
