import assert from 'node:assert/strict';
import { cpSync, existsSync } from 'node:fs';
import path from 'node:path';
import { before } from 'node:test';

import { CORRECTED } from '../../src/safe-openspec.mjs';
import { execute, json, NEW, OPENSPEC, packageRoot, peos, project, publish, SPEC, workspace, write } from './helpers.mjs';

export const blueprint = path.join(workspace, 'blueprint');
const LOCK = 'core/package-lock.json';
const names = Object.keys(CORRECTED);
export const FORMER = { 'cross-spawn': '7.0.6', zod: '4.4.3' };
const seed = json(path.join(packageRoot, 'blueprint'), LOCK);
export const FIXED = Object.fromEntries(names.map((name) => [name, seed.packages[`node_modules/${name}`].version]));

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

export const upgrade = (root, ...args) => peos(root, 'upgrade', '--blueprint', blueprint, ...args);
export const npm = async (root, command) => {
  const { code, out } = await execute(root, `npm ${command}`, [], { shell: true });
  assert.equal(code, 0, out);
};
// Crear un proyecto es lo más lento: los que son iguales salen de copiar el primero.
export const APART = { isolated: true, version: NEW };
const bases = {};
let count = 0;
export async function copyOf(options = {}) {
  const base = bases[JSON.stringify(options)] ??= await project(options);
  const root = `${base} copia ${count += 1}`;
  cpSync(base, root, { recursive: true });
  return root;
}
// Las versiones instaladas, por ruta dentro de node_modules.
export const copies = (root, folder = '.') => Object.fromEntries(names.flatMap((name) => ['', `${OPENSPEC}/node_modules/`]
  .map((home) => [`${home}${name}`, path.join(folder, 'node_modules', home, name, 'package.json')])
  .filter(([, file]) => existsSync(path.join(root, file))).map(([at, file]) => [at, json(root, file).version])));
