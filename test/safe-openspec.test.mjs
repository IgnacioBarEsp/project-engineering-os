import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { CORRECTED, secureOpenSpec } from '../src/safe-openspec.mjs';

const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const seed = read('../blueprint/core/package-lock.json').packages;
const [SPAWN, ZOD] = CORRECTED.map((name) => seed[`node_modules/${name}`].version);
const HOME = 'node_modules/@fission-ai/openspec';
const OVERRIDES = { '@fission-ai/openspec': { 'cross-spawn': SPAWN } };
const versions = (packages) => Object.fromEntries(Object.entries(packages).filter(([, { version }]) => version).map(([key, { version }]) => [key, version]));

// Lo que dejó 1.0.0, más lo que diga cada caso.
function secure({ manifest = {}, packages = {} } = {}) {
  const lockfile = {
    lockfileVersion: 3,
    packages: {
      '': { ...manifest },
      [HOME]: { dev: true, dependencies: { 'cross-spawn': '7.0.6', zod: '^4.0.17' } },
      'node_modules/cross-spawn': { version: '7.0.6', resolved: 'vieja', integrity: 'vieja', dev: true, dependencies: { which: '^2.0.1' } },
      'node_modules/zod': { version: '4.4.3', resolved: 'vieja', integrity: 'vieja', dev: true },
      ...packages,
    },
  };
  const original = structuredClone({ lockfile, manifest });
  const { files: [nextManifest, nextLock], kept, secured } = secureOpenSpec(manifest, lockfile, seed);
  assert.deepEqual({ lockfile, manifest }, original, 'no cambia lo que recibe');
  // Una segunda vuelta no encuentra nada que cambiar, ni siquiera si solo se escribió uno de los dos archivos.
  for (const pair of [[nextManifest, nextLock], [manifest, nextLock], [nextManifest, lockfile]]) {
    const again = secureOpenSpec(...pair, seed).files;
    assert.deepEqual(JSON.parse(JSON.stringify(again)), JSON.parse(JSON.stringify([nextManifest, nextLock])));
  }
  return { kept, manifest: nextManifest, packages: nextLock.packages, secured };
}

test('las versiones corregidas son las del proyecto nuevo', () => {
  const before = read('fixtures/seeds-1.0.0/lock-versions.json');
  const raised = Object.entries(before).filter(([name, version]) => ![undefined, version].includes(seed[`node_modules/${name}`]?.version));
  assert.deepEqual(raised.map(([name]) => name), [...CORRECTED],
    'si el lock sembrado sube otra versión por seguridad, súmala a CORRECTED: si no, quien actualiza se queda con la vieja');
  assert.deepEqual(read('../blueprint/core/package.json').overrides, { 'cross-spawn': SPAWN });

  const result = secure({ manifest: { name: 'mi-web' } });
  assert.deepEqual(result.manifest, { name: 'mi-web', overrides: OVERRIDES }, 'zod cabe en lo que pide OpenSpec: no hay que forzarlo');
  for (const name of CORRECTED) {
    const { integrity, resolved, version } = seed[`node_modules/${name}`];
    const entry = result.packages[`node_modules/${name}`];
    assert.deepEqual([entry.integrity, entry.resolved, entry.version, entry.dev], [integrity, resolved, version, true]);
  }
  assert.deepEqual(result.packages['node_modules/cross-spawn'].dependencies, { which: '^2.0.1' });
  assert.deepEqual(result.secured.map(({ found, name, version }) => [name, found, version]), [['cross-spawn', '7.0.6', SPAWN], ['zod', '4.4.3', ZOD]]);
  assert.deepEqual(result.kept, []);

  // Un proyecto nuevo, uno con versiones posteriores y uno que no usa OpenSpec quedan como estaban.
  for (const packages of [
    { 'node_modules/cross-spawn': { version: SPAWN }, 'node_modules/zod': { version: ZOD } },
    { 'node_modules/cross-spawn': { version: '7.9.0' }, 'node_modules/zod': { version: '4.10.0' } },
    { [HOME]: {}, 'node_modules/cross-spawn': { version: '7.0.6' }, 'node_modules/zod': { version: '4.4.3' } },
  ]) {
    const manifest = { overrides: { 'cross-spawn': SPAWN } };
    const same = secure({ manifest, packages });
    assert.deepEqual([versions(same.packages), same.manifest, same.secured, same.kept], [versions(packages), manifest, [], []]);
  }
});

test('una copia compartida se corrige solo si todos la aceptan', () => {
  const lint = (range, field = 'dependencies') => ({ 'node_modules/lint': { [field]: { zod: range } } });
  const nested = `${HOME}/node_modules/zod`;
  // [paquetes, ¿se corrige la compartida?]
  for (const [packages, shared, manifest] of [
    [lint('^4.0.0'), true],
    [lint('^3.25.0 || ^4.0.0', 'peerDependencies'), true],
    [lint(' ^4.4 ', 'optionalDependencies'), true],
    [{ 'packages/app': { name: 'app' }, ...lint('^4.4.3') }, true],
    // Su propia copia le basta: la de arriba no es asunto suyo.
    [{ ...lint('^3.0.0'), 'node_modules/lint/node_modules/zod': { version: '3.25.0' } }, true],
    [{ 'node_modules/a/node_modules/lint': { dependencies: { zod: '3.25.0' } }, 'node_modules/a/node_modules/zod': { version: '3.25.0' } }, true],
    [lint('4.4.3'), false],
    [lint('~4.4.0'), false],
    [lint('^5.0.0 || 4.4.3'), false],
    [lint('^3.25.0 || 4.4.3'), false],
    [lint('^4.9.0'), false],
    [{ 'node_modules/a/node_modules/lint': { dependencies: { zod: '4.4.3' } } }, false],
    [{ 'packages/app': { devDependencies: { zod: '^4.4.3' } } }, false],
    [{}, false, { dependencies: { zod: '^4.4.3' } }],
    [{}, false, { devDependencies: { zod: '4.4.3' } }],
  ]) {
    const label = JSON.stringify([packages, manifest]);
    const result = secure({ manifest, packages });
    assert.equal(result.packages['node_modules/zod'].version, shared ? ZOD : '4.4.3', label);
    assert.equal(result.packages[nested]?.version, shared ? undefined : ZOD, label);
    assert.deepEqual(result.kept.map(({ found, name, version }) => [name, found, version]), shared ? [] : [['zod', '4.4.3', ZOD]], label);
    assert.deepEqual(result.secured.map(({ name }) => name), ['cross-spawn', 'zod'], label);
  }

  // La copia propia es de desarrollo como OpenSpec, y lleva lo que tenía dentro.
  const own = secure({
    manifest: { dependencies: { 'cross-spawn': '^7.0.6' } },
    packages: {
      'node_modules/cross-spawn': { version: '7.0.6', dependencies: { which: '^2.0.1' } },
      'node_modules/cross-spawn/node_modules/which': { version: '2.0.2' },
      'node_modules/cross-spawn-extra': { version: '1.0.0' },
      'node_modules/which': { version: '4.0.0' },
    },
  });
  assert.deepEqual(own.packages['node_modules/cross-spawn'], { version: '7.0.6', dependencies: { which: '^2.0.1' } });
  assert.deepEqual([own.packages[`${HOME}/node_modules/cross-spawn`].version, own.packages[`${HOME}/node_modules/cross-spawn`].dev], [SPAWN, true]);
  assert.deepEqual(own.packages[`${HOME}/node_modules/cross-spawn/node_modules/which`], { version: '2.0.2', dev: true });
  assert.equal(Object.keys(own.packages).some((key) => key.startsWith(HOME) && key.includes('extra')), false);
  assert.deepEqual(own.manifest.overrides, OVERRIDES);

  // Y si OpenSpec ya tenía la suya, se corrige esa.
  const apart = secure({ packages: { 'node_modules/zod': { version: '3.25.0' }, [nested]: { version: '4.4.3' }, ...lint('^3.0.0') } });
  assert.deepEqual([apart.packages['node_modules/zod'].version, apart.packages[nested].version], ['3.25.0', ZOD]);
});

test('lo que dice overrides manda', () => {
  const spec = '@fission-ai/openspec';
  for (const [overrides, held] of [
    [{ 'cross-spawn': '7.0.6' }, ['cross-spawn']],
    [{ 'cross-spawn@7': '7.0.6' }, ['cross-spawn']],
    [{ lint: { zod: '4.4.3' } }, ['zod']],
    [{ [spec]: { 'cross-spawn': '7.0.6', zod: '4.4.3' } }, ['cross-spawn', 'zod']],
    [{ [spec]: '1.6.0' }, ['cross-spawn', 'zod']],
    [{ [`${spec}@1.6.0`]: { ora: '8.2.0' } }, ['cross-spawn', 'zod']],
  ]) {
    const label = JSON.stringify(overrides);
    const { kept, manifest, packages } = secure({ manifest: { overrides } });
    assert.deepEqual(kept.map(({ name, user }) => [name, user]), held.map((name) => [name, 'overrides']), label);
    assert.deepEqual(manifest.overrides, held.includes('cross-spawn') ? overrides : { ...overrides, ...OVERRIDES }, label);
    for (const name of held) assert.notEqual(packages[`node_modules/${name}`].version, seed[`node_modules/${name}`].version, label);
  }
  // Lo que no habla de esto se conserva, y quien ya siguió el consejo de antes no recibe dos veces lo mismo.
  assert.deepEqual(secure({ manifest: { overrides: { react: '19.0.0', [spec]: { ora: '8.2.0' } } } }).manifest.overrides,
    { react: '19.0.0', [spec]: { ora: '8.2.0', 'cross-spawn': SPAWN } });
  const advised = secure({ manifest: { overrides: { 'cross-spawn': SPAWN } } });
  assert.deepEqual(advised.manifest.overrides, { 'cross-spawn': SPAWN });
  assert.equal(advised.packages['node_modules/cross-spawn'].version, SPAWN);
  // Una versión forzada más nueva que la nuestra ya está corregida: no hay nada que decir.
  assert.deepEqual(secure({ manifest: { overrides: { zod: '4.9.0' } }, packages: { 'node_modules/zod': { version: '4.9.0' } } }).kept, []);
});
