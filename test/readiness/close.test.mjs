import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { PACKAGE_ROOT } from '../../src/constants.mjs';
import { capture } from '../../src/debt/capture.mjs';
import { readTasks, runGate } from '../../src/gate.mjs';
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

// El caso medido en #272: una web pequeña que ya guarda su formulario en el navegador.
const FORM_TEST = "import assert from 'node:assert';\nimport test from 'node:test';\n\ntest('el teléfono es opcional', () => { assert.ok(true); });\n";
const FORM_CHANGE = {
  'proposal.md': '## Pedido\n\n- P1: «que también pida teléfono, pero opcional»\n\n## Alcance\n\n- `index.html`, `src/contacto.js`, `test/contacto.test.js`\n\n## Qué no\n\n- Comprobar si el teléfono es de verdad.\n',
  'specs/contacto/spec.md': '## Purpose\nRecibe el mensaje de quien visita la web, con un teléfono opcional para responderle.\n\n## ADDED Requirements\n\n### Requirement: Teléfono opcional\nEl formulario SHALL pedir un teléfono opcional.\n\n#### Scenario: Sin teléfono (P1)\n- **WHEN** la persona lo deja vacío\n- **THEN** el mensaje se guarda igual\n- **PRUEBA** `test/contacto.test.js` :: el teléfono es opcional\n',
};

test('el teléfono opcional pasa sin cambio, y con cambio se cierra con dos archivos cortos', async () => {
  const web = project({ 'index.html': '<form id="contacto"></form>\n', 'src/contacto.js': "const CAMPOS = ['nombre', 'correo'];\n" });
  web.write('index.html', '<form id="contacto"><input name="telefono" type="tel"></form>\n');
  web.write('src/contacto.js', "const CAMPOS = ['nombre', 'correo', 'telefono'];\nlocalStorage.setItem('mensajes', '[]');\n");
  web.write('test/contacto.test.js', FORM_TEST);
  const direct = await runGate({ targetRoot: web.root });
  assert.deepEqual([direct.veredicto, direct.fallas, direct.avisos], ['PASA', [], []]);

  for (const [file, text] of Object.entries(FORM_CHANGE)) web.write(`${CHANGE}/${file}`, text);
  assert.ok(Object.values(FORM_CHANGE).join('').split('\n').length <= 40);
  expectPass(await web.propose({ change: 'carrito' }));
  const report = await web.close();
  expectPass(report);
  assert.equal(report.counts.WARN, 0);
  assert.equal(find(report, 'change.tasks').status, 'PASS');
  // No sabe qué hace el código: no puede decir que el cambio no necesita design.md.
  assert.match(find(report, 'change.design').cause, /^No exijo design\.md: .*nombre/);
  web.write(`${CHANGE}/design.md`, 'El teléfono viaja a otro servicio y no se puede recuperar.\n');
  assert.equal(find(await web.close(), 'change.design').cause, 'design.md está.');
  web.write(`${CHANGE}/tasks.md`, '\n');
  expectPass(await web.close());
});

test('una tarea sin marcar frena el cierre la escriban como la escriban, y también lo que no sabe leer', async () => {
  const web = finished();
  const close = async (text) => {
    web.write(`${CHANGE}/tasks.md`, text);
    return find(await web.close(), 'change.tasks');
  };
  for (const [text, cause] of [['- [x] 1 Base\n1. [ ] Total\n', /sin terminar en tasks\.md: 1\./], ['- [~] Total\n', /ninguna casilla/]]) {
    const { cause: said, remediation, status } = await close(text);
    assert.equal(status, 'FAIL', text);
    assert.match(said, cause);
    assert.match(remediation, /quítala|«- \[ \] …»/);
  }

  for (const pending of ['- [ ] a', '* [ ] a', '+ [ ] a', '1. [ ] a', '2) [ ] a', '- [] a', '[ ] a', '[] a', '-  [ ] a', '-[ ] a', '- [\u00A0] a', '-\u00A0[ ] a', '\t- [  ] a', '- [ ]']) {
    for (const [before, end] of [['', '\n'], ['- [x] b\n', '\n'], ['- [x] b\r\n', '\r\n']]) {
      const { pendientes, ilegible } = readTasks(`${before}${pending}${end}`);
      assert.deepEqual([pendientes, ilegible], [[pending.endsWith('a') ? 'a' : ''], false], JSON.stringify(before + pending));
    }
  }
  for (const unknown of ['- [~] a', '- [-] a', '- ☐ a', '- a', 'Sin casillas.', '## 1. Total', '<!--\n- [x] a\n-->', '<!-- - [ ] a -->', '- [ ](https://example.test)']) {
    assert.deepEqual(readTasks(`${unknown}\n`), { ilegible: true, pendientes: [] }, unknown);
  }
  for (const fine of ['', ' \n\n', null, '- [x] a\n', '1. [X] a\n', '[x] a\r\n', '## 1. Total\n\n- [x] a\nMira [ ] y [esto](x).\n']) {
    assert.deepEqual(readTasks(fine), { ilegible: false, pendientes: [] }, fine);
  }
});

test('contar tareas no se atasca con un archivo enorme', () => {
  for (const [name, piece] of [['saltos', '\n'], ['retornos', '\r'], ['renglones', '\u2028'], ['espacios', ' '], ['cifras', '1'], ['viñetas', '- '], ['corchetes', '[ '], ['comentarios', '<!--']]) {
    const start = performance.now();
    readTasks(`${piece.repeat(200_000 / piece.length)}x`);
    assert.ok(performance.now() - start < 1000, `${name}: ${Math.round(performance.now() - start)} ms`);
  }
});

test('un cambio con riesgo por su nombre sigue pidiendo cambio y design.md', async () => {
  for (const file of ['prisma/schema.prisma', 'src/auth/session.js', 'src/pagos/cobro.js', 'src/clientes/ficha.js']) {
    const web = project({ '.project-os/gate.json': '{"sensible":["src/clientes"]}', [file]: 'una\n' });
    web.write(file, 'otra\n');
    const direct = await runGate({ targetRoot: web.root });
    assert.deepEqual([direct.veredicto, direct.fallas.map(({ codigo }) => codigo)], ['FALLA', ['GATE_SENSITIVE']], file);
    for (const [name, text] of Object.entries(FORM_CHANGE)) web.write(`${CHANGE}/${name}`, text.replace('`index.html`', `\`${file}\``));
    web.write('test/contacto.test.js', FORM_TEST);
    expectFail(await web.close(), 'change.design');
    web.write(`${CHANGE}/design.md`, 'Se vuelve a la versión anterior y los datos quedan.\n');
    expectPass(await web.close());
  }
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
