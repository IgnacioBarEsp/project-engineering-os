import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { capture, checkState, preArchiveGate } from '../../src/debt/index.mjs';
import { NOW, readJson, tempCopy } from './helpers.mjs';

const REGISTRY = '.project-os/debt/registry.json';

// Un proyecto con el registro vacio y atajos para capturar flujos sobre el mismo hallazgo.
function project() {
  const root = tempCopy('second-run');
  const [base] = readJson(root, 'input/assessment.json').candidates;
  const found = (overrides = {}) => ({ ...base, ...overrides });
  const save = (flow, input) => capture({
    root,
    flow,
    input: { schemaVersion: 1, date: '2026-07-20', kind: 'remediation', result: 'clean', candidates: [], ...input },
    now: NOW,
  });
  const registry = () => readJson(root, REGISTRY);
  return {
    root,
    found,
    registry,
    save,
    item: () => registry().items[0],
    report: (flow, overrides) => save(flow, { kind: 'feature', result: 'debt', candidates: [found(overrides)] }),
    resolve: (flow) => save(flow, { resolves: [{ id: registry().items[0].id, evidence: 'corregido con prueba' }] }),
    except: (flow, expiresOn) => save(flow, {
      exceptions: [{ id: registry().items[0].id, reason: 'sin fix', owner: 'dev', approvedBy: 'dev', expiresOn, recovery: 'reevaluar' }],
    }),
    restore: (bytes) => writeFileSync(path.join(root, REGISTRY), bytes, 'utf8'),
    bytes: () => readFileSync(path.join(root, REGISTRY), 'utf8'),
    recapture: (flow) => capture({ root, flow, input: readJson(root, `.project-os/debt/assessments/${flow}.json`), now: NOW }),
    failures: () => checkState({ root, now: NOW }).checks.filter((entry) => entry.status === 'FAIL').map((entry) => entry.id),
    gate: (change) => preArchiveGate({ root, change, now: NOW }).find((entry) => entry.id === 'debt-gate').status,
  };
}

// Capturar otra vez un flujo ya reflejado no puede cambiar nada: es la recuperacion que sugiere debt check.
function assertRecaptureIsNoop(debt, flow) {
  const before = debt.bytes();
  assert.equal(debt.recapture(flow).noop, true);
  assert.equal(debt.bytes(), before);
}

test('resolver una excepcion declarada por otro flujo no la marca como captura interrumpida', () => {
  const debt = project();
  debt.report('encuentra');
  debt.except('acepta', '2026-09-30');
  debt.resolve('resuelve');
  assert.equal(debt.item().status, 'resolved');
  assert.deepEqual(debt.failures(), []);
  assertRecaptureIsNoop(debt, 'acepta');
});

test('un registro escrito por una version anterior, sin superseded, tambien se recupera', () => {
  const debt = project();
  debt.report('encuentra');
  debt.except('acepta', '2026-09-30');
  debt.resolve('resuelve');
  const { superseded, ...previous } = debt.registry();
  debt.restore(JSON.stringify(previous));
  assert.deepEqual(debt.failures(), []);
});

test('una excepcion nueva sobre un item cerrado sigue siendo un error', () => {
  const debt = project();
  debt.report('encuentra');
  debt.resolve('resuelve');
  assert.throws(() => debt.except('tarde', '2026-09-30'), /no esta abierto/);
});

test('renovar una excepcion deja vigente la nueva y la vieja no se reclama', () => {
  const debt = project();
  debt.report('encuentra');
  debt.except('acepta', '2026-08-30');
  debt.except('renueva', '2026-09-30');
  assert.deepEqual(debt.failures(), []);
  assertRecaptureIsNoop(debt, 'acepta');
  assert.equal(debt.item().exception.expiresOn, '2026-09-30');
});

test('un bloqueador resuelto que reaparece se reabre y bloquea gate y check', () => {
  const debt = project();
  debt.report('encuentra', { severity: 'blocker' });
  debt.resolve('resuelve');
  assert.deepEqual(debt.failures(), []);

  const again = debt.report('reaparece', { severity: 'blocker' });
  assert.deepEqual(again.changes, [{ action: 'reopened', id: debt.item().id }]);
  assert.equal(debt.item().status, 'open');
  assert.equal(debt.item().resolution, null);
  assert.deepEqual(debt.item().occurrences.map(({ flow }) => flow), ['encuentra', 'reaparece']);
  assert.equal(debt.gate('reaparece'), 'FAIL');
  assert.deepEqual(debt.failures(), ['plan-plan-a']);
  for (const flow of ['encuentra', 'resuelve', 'reaparece']) assertRecaptureIsNoop(debt, flow);
});

test('varios ciclos de resolver y reaparecer terminan limpios', () => {
  const debt = project();
  debt.report('encuentra', { severity: 'blocker' });
  for (const cycle of ['uno', 'dos']) {
    debt.resolve(`resuelve-${cycle}`);
    debt.report(`reaparece-${cycle}`, { severity: 'blocker' });
    assert.deepEqual(debt.failures(), ['plan-plan-a']);
  }
  debt.resolve('resuelve-final');
  assert.deepEqual(debt.failures(), []);
  assert.equal(debt.gate('reaparece-dos'), 'PASS');
});

test('un item refutado que se confirma con evidencia nueva se reabre', () => {
  const debt = project();
  debt.report('encuentra', { severity: 'blocker' });
  debt.save('refuta', { candidates: [debt.found({ category: 'false-positive' })] });
  assert.equal(debt.item().status, 'refuted');
  debt.report('confirma', { severity: 'blocker' });
  assert.equal(debt.item().status, 'open');
  assert.deepEqual(debt.failures(), ['plan-plan-a']);
});

test('un duplicate de un bloqueador cerrado lo reabre con su clasificacion', () => {
  const debt = project();
  debt.report('encuentra', { severity: 'blocker' });
  debt.resolve('resuelve');
  debt.save('reaparece', { candidates: [debt.found({ title: 'Mismo fallo, otro titulo', category: 'duplicate', duplicateOf: debt.item().id })] });
  assert.equal(debt.item().status, 'open');
  assert.equal(debt.item().severity, 'blocker');
  assert.equal(debt.gate('reaparece'), 'FAIL');
});

test('cerrar un item y duplicarlo en el mismo flujo no depende del orden de la lista', () => {
  for (const closing of [{ category: 'false-positive' }, { resolvedPreviously: true }]) {
    for (const flip of [false, true]) {
      const debt = project();
      debt.report('encuentra', { severity: 'blocker' });
      const candidates = [debt.found(closing), debt.found({ title: 'Otro titulo', category: 'duplicate', duplicateOf: debt.item().id })];
      debt.save('cierra', { candidates: flip ? candidates.reverse() : candidates });
      assert.notEqual(debt.item().status, 'open');
      assert.deepEqual(debt.failures(), []);
      assertRecaptureIsNoop(debt, 'cierra');
    }
  }
});

test('un duplicate ya resuelto no reabre el item', () => {
  const debt = project();
  debt.report('encuentra', { severity: 'blocker' });
  debt.resolve('resuelve');
  debt.save('menciona', { candidates: [debt.found({ title: 'Otro titulo', category: 'duplicate', duplicateOf: debt.item().id, resolvedPreviously: true })] });
  assert.equal(debt.item().status, 'resolved');
  assert.deepEqual(debt.failures(), []);
});

test('un menor abierto o exceptuado que se confirma como bloqueador deja de contar como menor', () => {
  for (const excepted of [false, true]) {
    const debt = project();
    debt.report('encuentra', { severity: 'minor' });
    if (excepted) debt.except('acepta', '2026-09-30');
    assert.deepEqual(debt.failures(), []);
    debt.report('confirma', { severity: 'blocker' });
    assert.deepEqual([debt.item().severity, debt.item().status], ['blocker', 'open']);
    assert.deepEqual(debt.failures(), ['plan-plan-a']);
    assert.equal(debt.gate('confirma'), 'FAIL');
    assertRecaptureIsNoop(debt, 'encuentra');

    debt.report('otra-vez', { severity: 'minor' });
    assert.equal(debt.item().severity, 'blocker');
  }
});

test('un item reabierto no conserva el issue de saneamiento anterior', () => {
  const debt = project();
  debt.report('encuentra', { severity: 'blocker' });
  const registry = debt.registry();
  registry.items[0].issue = 41;
  debt.restore(JSON.stringify(registry));
  debt.resolve('resuelve');
  debt.report('reaparece', { severity: 'blocker' });
  assert.equal(debt.item().issue, null);
});

test('al reabrir manda la clasificacion nueva y la excepcion vieja no la cubre', () => {
  const debt = project();
  debt.report('encuentra', { category: 'optional-improvement' });
  debt.except('acepta', '2026-09-30');
  debt.resolve('resuelve');
  debt.report('reaparece', { severity: 'blocker', category: 'defect' });
  const { status, severity, category, exception } = debt.item();
  assert.deepEqual({ status, severity, category, exception }, { status: 'open', severity: 'blocker', category: 'defect', exception: null });
  assert.equal(debt.registry().items.length, 1);
  assert.deepEqual(debt.failures(), ['plan-plan-a']);
});

test('un bug corregido en su propio flujo que reaparece queda abierto sin culpar al flujo viejo', () => {
  const debt = project();
  debt.save('corrige', { candidates: [debt.found({ severity: 'blocker', resolvedPreviously: true })] });
  assert.equal(debt.registry().items.length, 0);
  debt.report('reaparece', { severity: 'blocker' });
  assert.deepEqual(debt.failures(), ['plan-plan-a']);
  assertRecaptureIsNoop(debt, 'corrige');
  assert.equal(debt.gate('reaparece'), 'FAIL');
});

test('una captura interrumpida de verdad se sigue detectando y converge', () => {
  const debt = project();
  debt.report('encuentra', { severity: 'blocker' });
  // Cada paso pierde su escritura del registro: queda el assessment y vuelve el registro anterior.
  for (const [flow, step] of [
    ['acepta', () => debt.except('acepta', '2026-09-30')],
    ['resuelve', () => debt.resolve('resuelve')],
    ['reaparece', () => debt.report('reaparece', { severity: 'blocker' })],
    ['resuelve-otra-vez', () => debt.resolve('resuelve-otra-vez')],
  ]) {
    const before = debt.bytes();
    step();
    const complete = debt.bytes();
    debt.restore(before);
    assert.ok(debt.failures().includes(`assessment-${flow}`), `${flow} interrumpido`);
    assert.equal(debt.recapture(flow).wroteRegistry, true);
    assert.equal(debt.bytes(), complete, `${flow} converge`);
    assert.ok(!debt.failures().includes(`assessment-${flow}`), `${flow} reflejado`);
  }
});

test('una captura posterior no esconde una interrupcion anterior', () => {
  const debt = project();
  debt.report('encuentra');
  const before = debt.bytes();
  debt.resolve('resuelve');
  debt.restore(before);
  debt.report('otro', { title: 'Otro hallazgo' });
  assert.equal(debt.registry().superseded, undefined);
  assert.deepEqual(debt.failures(), ['assessment-resuelve']);
});

test('un flujo superado conserva la exigencia de sus hallazgos', () => {
  const debt = project();
  debt.save('mixto', {
    kind: 'feature',
    result: 'debt',
    candidates: [debt.found({ title: 'Otro hallazgo' }), debt.found({ severity: 'blocker', resolvedPreviously: true })],
  });
  debt.report('reaparece', { severity: 'blocker' });
  const registry = debt.registry();
  assert.deepEqual(registry.superseded, ['mixto']);
  assert.ok(!debt.failures().includes('assessment-mixto'));
  registry.items = registry.items.filter((item) => item.title !== 'Otro hallazgo');
  debt.restore(JSON.stringify(registry));
  assert.ok(debt.failures().includes('assessment-mixto'));
});

test('una captura que no supera a nadie no agrega el campo superseded', () => {
  const debt = project();
  debt.report('encuentra');
  debt.resolve('resuelve');
  assert.deepEqual(Object.keys(debt.registry()), ['schemaVersion', 'items']);
});

test('superseded con formato invalido se rechaza', () => {
  const debt = project();
  debt.report('encuentra');
  for (const superseded of ['encuentra', [1]]) {
    debt.restore(JSON.stringify({ ...debt.registry(), superseded }));
    assert.deepEqual(debt.failures(), ['debt-config']);
  }
});
