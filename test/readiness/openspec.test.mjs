import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { spawnReadOnly } from '../../src/readiness.mjs';
import { CHANGE, expectFail, failures, find, finished, OPENSPEC, SPEC, TEST_FILE } from './helpers.mjs';

const PUBLISHED = `# cart Specification\n\n## Purpose\nLo que muestra el carrito.\n\n## Requirements\n${SPEC.replace(/^[^]*## ADDED Requirements\n\n/, '').replace(' (P1)', '')}`;

test('tareas pendientes, escenarios incompletos y specs inválidas fallan sin esperar a las pruebas', async () => {
  const web = finished();
  web.write('test/cart.test.js', TEST_FILE.replace('2);', '3);'));
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n  - [ ] 1.2 Falta esto\n');
  const pending = await web.close();
  expectFail(pending, 'change.tasks');
  assert.equal(find(pending, 'gate.not-run').status, 'WARN');
  assert.equal(find(pending, 'gate.closure'), undefined);
  for (const mark of ['*', '+']) {
    web.write(`${CHANGE}/tasks.md`, `${mark} [x] 1.1 Total\n${mark} [ ] 1.2 Falta esto\n`);
    expectFail(await web.close(), 'change.tasks');
    web.write(`${CHANGE}/tasks.md`, `${mark} [x] 1.1 Total\n`);
    assert.equal(find(await web.close(), 'change.tasks').status, 'PASS', mark);
  }
  web.write(`${CHANGE}/tasks.md`, 'Sin casillas.\n');
  expectFail(await web.close(), 'change.tasks');
  web.remove(`${CHANGE}/tasks.md`);
  expectFail(await web.close(), 'change.tasks');

  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n');
  expectFail(await web.close(), 'gate.GATE_RUN_FAILED');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('- **THEN** it shows the total\n', ''));
  const incomplete = await web.close();
  expectFail(incomplete, 'change.scenarios');
  assert.match(find(incomplete, 'change.scenarios').cause, /Two products/);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('SHALL', 'does'));
  expectFail(await web.close(), 'change.openspec');
});

test('no aprueba lo que OpenSpec no puede archivar, y dice cómo arreglarlo', async () => {
  const web = finished({ 'openspec/specs/cart/spec.md': PUBLISHED });
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('ADDED', 'MODIFIED'));
  web.write('test/cart.test.js', `${TEST_FILE}throw new Error('las pruebas no debían correr');\n`);
  const renamed = await web.close();
  expectFail(renamed, 'change.openspec');
  const { cause, evidence, remediation } = find(renamed, 'change.openspec');
  assert.match(cause, /no podrá archivar/);
  assert.match(evidence.salida.join('\n'), /"Two products"/);
  assert.match(remediation, /mismo título.*sin \(P1\).*escenario nuevo/);

  // Seguir el consejo basta para cerrar y para archivar.
  const [published] = PUBLISHED.match(/#### Scenario: Two products\n[\s\S]*/);
  web.write('test/cart.test.js', TEST_FILE);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('ADDED', 'MODIFIED').replace('#### Scenario: Two products', `${published.trimEnd()}\n\n#### Scenario: Two equal products`));
  assert.deepEqual(failures(await web.close()), []);
  assert.equal(readFileSync(path.join(web.root, 'openspec/specs/cart/spec.md'), 'utf8'), PUBLISHED, 'el ensayo no escribe');
  const archived = spawnSync(process.execPath, [path.join(web.root, OPENSPEC, 'bin/openspec.js'), 'archive', 'carrito', '--yes'], { cwd: web.root, encoding: 'utf8' });
  assert.match(archived.stdout, /archived as/);
  assert.match(readFileSync(path.join(web.root, 'openspec/specs/cart/spec.md'), 'utf8'), /Two products\n[\s\S]*Two equal products \(P1\)/);
});

test('solo perdona el rechazo de OpenSpec si este trabajo ya sincronizó todas sus specs', async () => {
  const web = finished({ 'openspec/specs/cart/spec.md': PUBLISHED });
  const repeated = await web.close();
  expectFail(repeated, 'change.openspec');
  assert.match(find(repeated, 'change.openspec').evidence.salida.join('\n'), /already exists/);
  web.write(`${CHANGE}/specs/cart/spec.md`, '## REMOVED Requirements\n\n### Requirement: Totall\n**Reason**: P1\n**Migration**: nada\n');
  expectFail(await web.close(), 'change.openspec');

  const synced = finished();
  synced.write('openspec/specs/cart/spec.md', PUBLISHED.replace('Two products', 'Two products (P1)'));
  const whole = await synced.close();
  assert.deepEqual(failures(whole), []);
  assert.match(find(whole, 'change.synced').remediation, /--skip-specs/);
  assert.match(find(whole, 'gate.closure').cause, /corrió test/);
  synced.write(`${CHANGE}/specs/zeta/spec.md`, SPEC);
  expectFail(await synced.close(), 'change.openspec');
});

test('retirar un requisito que nombra el pedido no pide un escenario', async () => {
  const web = finished({ 'openspec/specs/cart/spec.md': PUBLISHED });
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('Requirement: Total', 'Requirement: Cart total').replace(' (P1)', '').replace('## ADDED', '## REMOVED Requirements\n\n### Requirement: Total\n**Reason**: P1\n**Migration**: el total del carrito\n\n## ADDED'));
  assert.deepEqual(failures(await web.close()), []);
});

test('el cierre pide el propósito antes de archivar y enseña lo que OpenSpec advierte', async () => {
  const web = finished();
  web.write('test/cart.test.js', `${TEST_FILE}throw new Error('las pruebas no debían correr');\n`);
  const [, bare] = SPEC.split(/(?=## ADDED)/);
  for (const text of [bare, `## Purpose\n\n${bare}`, `## Purpose\nTODO\n\n${bare}`]) {
    web.write(`${CHANGE}/specs/cart/spec.md`, text);
    const report = await web.close();
    expectFail(report, 'change.purpose');
    assert.equal(find(report, 'change.purpose').cause, `${CHANGE}/specs/cart/spec.md no dice para qué sirve «cart».`);
    assert.match(find(report, 'change.purpose').remediation, /al principio «## Purpose»/);
  }
  // En una ya publicada manda lo publicado: OpenSpec descarta lo que diga el cambio.
  const seeded = finished({ 'openspec/specs/cart/spec.md': PUBLISHED.replace('Lo que muestra el carrito.', 'TBD - created by archiving change viejo. Update Purpose after archive.') });
  seeded.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('Requirement: Total', 'Requirement: Cart total'));
  const old = await seeded.close();
  expectFail(old, 'change.purpose');
  assert.match(find(old, 'change.purpose').cause, /^openspec\/specs\/cart\/spec\.md /);
  seeded.write('openspec/specs/cart/spec.md', PUBLISHED);
  assert.deepEqual(failures(await seeded.close()), []);

  // Lo que OpenSpec diría al archivar se ve aquí, porque después no se muestra.
  const removing = finished();
  removing.write(`${CHANGE}/specs/cart/spec.md`, `${SPEC}\n## REMOVED Requirements\n\n### Requirement: Descuentos\n**Reason**: x\n**Migration**: x\n`);
  const warned = await removing.close();
  assert.deepEqual(failures(warned), []);
  assert.equal(find(warned, 'change.openspec').status, 'WARN');
  assert.match(find(warned, 'change.openspec').cause, /1 REMOVED requirement/);
  // Un aviso de Node no es de OpenSpec.
  const noisy = async (...args) => ({ ...await spawnReadOnly(...args), stderr: 'ExperimentalWarning' });
  assert.equal(find(await finished().close({ runner: noisy }), 'change.openspec').status, 'PASS');
});
