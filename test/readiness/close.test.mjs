import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { PACKAGE_ROOT } from '../../src/constants.mjs';
import { capture } from '../../src/debt/capture.mjs';
import { spawnReadOnly } from '../../src/readiness.mjs';
import { CHANGE, expectFail, expectPass, failures, find, finished, project, PROPOSAL, SPEC, TEST_FILE } from './helpers.mjs';

test('un cambio normal se cierra con proposal, specs y tasks', async () => {
  const web = finished();
  const report = await web.close();
  expectPass(report);
  assert.deepEqual(readdirSync(path.join(web.root, CHANGE)).sort(), ['proposal.md', 'specs', 'tasks.md']);
  assert.deepEqual(report.counts, { FAIL: 0, PASS: report.results.length, WARN: 0 });
  assert.match(find(report, 'gate.closure').cause, /test/);
});

test('el cambio inventado de pagos no se puede cerrar', async () => {
  const web = project();
  web.write(`${CHANGE}/proposal.md`, '## Why\nx\n\n## What Changes\n- Cobrar con tarjeta. #1\n');
  web.write(`${CHANGE}/specs/pagos/spec.md`, '## ADDED Requirements\n\n### Requirement: Pagos\nThe system SHALL charge cards.\n\n#### Scenario: Cobro\n- **WHEN** x\n- **THEN** x\n');
  for (const file of ['design.md', 'TLDR.md', 'brownfield-baseline.md']) web.write(`${CHANGE}/${file}`, 'x\n');
  web.write(`${CHANGE}/tasks.md`, '- [x] x\n');
  web.write(`${CHANGE}/readiness.json`, {
    adversarialReview: { blockers: 0, majors: 0, ref: 'x', status: 'passed' }, change: 'carrito', exceptions: [], issue: 1,
    evidence: [{ id: 'openspec-strict', kind: 'automatic', ref: 'x', status: 'verified' }], schemaVersion: '1.0.0',
    rollback: { evidence: 'x', status: 'verified', strategy: 'x' }, surfaces: ['documentation'],
    validations: [{ evidence: 'x', id: 'openspec-strict', status: 'passed' }],
  });
  const report = await web.close();
  assert.equal(report.verdict, 'FAIL');
  assert.ok(failures(report).includes('gate.GATE_NO_WORK'));
  assert.match(find(report, 'gate.GATE_CLOSURE').cause, /falta «## Pedido»/);
});

test('un cambio con el formato anterior se convierte y se cierra', async () => {
  const web = finished();
  web.write(`${CHANGE}/proposal.md`, '## Why\nHace falta un total. #7\n');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace(/- \*\*PRUEBA.*\n/, '').replace(' (P1)', ''));
  web.write(`${CHANGE}/readiness.json`, '{}');
  const before = await web.close();
  assert.equal(before.verdict, 'FAIL');
  assert.equal(find(before, 'change.former-format').status, 'WARN');
  assert.match(find(before, 'change.former-format').remediation, /## Pedido.*## Alcance.*PRUEBA/);

  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  expectPass(await web.close());
});

test('un cambio archivado, vacío o sin proposal.md no se puede cerrar', async () => {
  const web = finished();
  const text = readFileSync(path.join(web.root, CHANGE, 'proposal.md'), 'utf8');
  web.remove(`${CHANGE}/proposal.md`);
  expectFail(await web.close(), 'change.root');
  web.write(`${CHANGE}/proposal.md/dentro.txt`, 'es una carpeta');
  expectFail(await web.close(), 'change.root');
  expectFail(await web.propose({ change: 'carrito' }), 'entry.source');
  web.remove(CHANGE);
  web.write('openspec/changes/archive/2026-12-24-carrito/proposal.md', text);
  web.commit();
  const archived = await web.close();
  expectFail(archived, 'change.root');
  assert.match(find(archived, 'change.root').cause, /ya está archivado/);
  const absent = await web.close({ change: 'arrito' });
  expectFail(absent, 'change.root');
  assert.doesNotMatch(find(absent, 'change.root').cause, /archivado/);
});

test('un cambio de solo documentos se cierra y lo que mira una persona queda a la vista', async () => {
  const web = project();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`\n- `test/cart.test.js`', '- `docs/**`'));
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('`test/cart.test.js` :: suma dos productos', 'manual: se lee la guía de principio a fin'));
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Guía\n');
  expectFail(await web.close(), 'gate.GATE_NO_WORK');
  web.write('docs/carrito.md', 'El carrito suma.\n');
  expectPass(await web.close());
  web.commit();
  const report = await web.close();
  expectPass(report);
  assert.match(find(report, 'gate.GATE_MANUAL').cause, /se lee la guía/);
  assert.doesNotMatch(find(report, 'gate.closure').cause, /nada/);
});

test('el cierre revisa el cambio pedido aunque la rama no toque su carpeta', async () => {
  const web = project({
    [`${CHANGE}/proposal.md`]: PROPOSAL.replace('sume»\n', 'sume»\n- P2: «que recuerde lo elegido»\n'),
    [`${CHANGE}/specs/cart/spec.md`]: SPEC,
    [`${CHANGE}/tasks.md`]: '- [x] 1.1 Total\n',
  });
  web.write('src/cart/total.js', 'export const total = (items) => items.length;\n');
  web.write('test/cart.test.js', TEST_FILE);
  const report = await web.close();
  expectFail(report, 'gate.GATE_CLOSURE');
  assert.match(find(report, 'gate.GATE_CLOSURE').cause, /P2 no tiene ningún escenario/);
});

test('no aprueba si no puede evaluar: cambio ausente, sin git o sin OpenSpec local', async () => {
  const web = finished();
  expectFail(await web.close({ change: 'otro' }), 'change.root');
  expectFail(await web.close({ change: '../carrito' }), 'readiness.arguments');
  web.remove('node_modules');
  const uninstalled = await web.close();
  expectFail(uninstalled, 'change.openspec');
  assert.match(find(uninstalled, 'change.openspec').cause, /OpenSpec 1\.6\.0/);
  web.remove('.git');
  assert.ok(failures(await web.close()).some((id) => id.startsWith('gate.')));
});

test('la deuda grave registrada por el cambio impide cerrarlo y no declarar nada no estorba', async () => {
  const web = finished();
  web.write('.project-os/debt/config.json', readFileSync(path.join(PACKAGE_ROOT, 'test/debt/fixtures/refuted-candidates/.project-os/debt/config.json'), 'utf8'));
  web.write('.project-os/debt/registry.json', { items: [], schemaVersion: 1 });
  expectPass(await web.close());
  capture({
    flow: 'carrito',
    input: {
      candidates: [{
        artifact: 'src/cart/total.js', category: 'defect', critical: false,
        evidence: [{ date: '2026-12-24', ref: 'test/cart.test.js', type: 'repro' }], planOwner: 'plan-a', severity: 'major',
        source: 'revisión limpia', title: 'Suma mal', transversal: false,
        verification: { date: '2026-12-24', method: 'reproducción', result: 'cobra de más' },
      }],
      date: '2026-12-24', kind: 'feature', result: 'debt', schemaVersion: 1,
    },
    root: web.root,
  });
  expectFail(await web.close(), 'debt.debt-gate');
});

test('--run-local añade solo los tres controles fijos del constructor', async () => {
  const web = finished();
  const commands = [];
  const runner = (command, args, options) => {
    if (!args[0].endsWith('project-os.mjs')) return spawnReadOnly(command, args, options);
    commands.push(args[1]);
    return { status: args[1] === 'doctor' ? 1 : 0, stdout: `[FAIL] harness.parity (harness-tooling)\n  Falta AGENTS.md\n${'[PASS] otra cosa\n  bien\n'.repeat(20)}` };
  };
  const report = await web.close({ runLocal: true, runner });
  expectFail(report, 'local.doctor');
  assert.deepEqual(find(report, 'local.doctor').evidence.salida, ['[FAIL] harness.parity (harness-tooling)', '  Falta AGENTS.md']);
  assert.deepEqual(commands, ['sync', 'opsx-check', 'doctor']);
});
