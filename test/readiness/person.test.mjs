import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { CHANGE, expectFail, expectPass, find, finished, project, PROPOSAL, SPEC, TEST_FILE } from './helpers.mjs';

const TWO = PROPOSAL.replace('sume»\n', 'sume»\n- P2: «que recuerde lo elegido»\n');
const SPEC_TWO = SPEC.replace('(P1)', '(P1, P2)');
const LIMITED = TWO.replace('- `test/cart.test.js`\n', '- `test/cart.test.js`\n- No tocar: `src/legado/**`\n');

test('lo que cambia un pedido, un límite, una prueba o un comando frena sin commit y con commit queda a la vista', async () => {
  const suite = { 'test/viejas.test.js': "import test from 'node:test';\n\ntest('una', () => {});\n" };
  const scripts = (value) => (web) => web.write('package.json', { ...JSON.parse(readFileSync(path.join(web.root, 'package.json'), 'utf8')), scripts: value });
  await Promise.all([
    ['GATE_REQUEST_CHANGED', (web) => web.write(`${CHANGE}/proposal.md`, TWO.replace('recuerde lo elegido', 'avise')), /P2: «que recuerde lo elegido»/, /P2: «que avise»/],
    ['GATE_REQUEST_DROPPED', (web) => web.write(`${CHANGE}/proposal.md`, TWO.replace('- P2:', '- P2 (descartado: no hace falta):')), /«que recuerde lo elegido»/, /P2 descartado: no hace falta/],
    ['GATE_SENSITIVE_REDUCED', (web) => web.write('.project-os/gate.json', { noSensible: ['src/ui'] }), /deja de tratar/, /como sensible: src\/ui/],
    ['GATE_FORBIDDEN_LOST', () => {}, /ya no prohíbe src\/legado/, /decía: - No tocar: `src\/legado/, LIMITED],
    ['GATE_TEST_REDUCED', (web) => web.remove('test/viejas.test.js'), /Se quitó la prueba «una»/, /viejas\.test\.js/],
    ['GATE_SCRIPT_CHANGED', scripts({ test: 'node --test test/cart.test.js' }), /de node --test a/, /a node --test test\/cart/],
  ].map(async ([code, change, before, after, start = TWO]) => {
    const web = finished({ ...suite, [`${CHANGE}/proposal.md`]: start });
    web.write(`${CHANGE}/proposal.md`, TWO);
    web.write(`${CHANGE}/specs/cart/spec.md`, SPEC_TWO);
    change(web);
    const pending = await web.close();
    expectFail(pending, `gate.${code}`);
    assert.match(find(pending, `gate.${code}`).remediation, /^pregunta a la persona: .*haz commit y repite/);
    assert.equal(find(pending, 'gate.closure'), undefined);
    web.commit();
    const reports = [await web.close()];
    web.git('checkout', '-q', 'main');
    web.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm');
    reports.push(await web.close());
    for (const report of reports) {
      expectPass(report);
      const { cause, remediation, status } = find(report, `gate.${code}`);
      assert.equal(status, 'WARN');
      assert.match(cause, before);
      assert.match(cause, after);
      assert.match(remediation, /^pregunta a la persona: /);
    }
  }));
});

test('lo que el alcance prohíbe impide cerrar aunque tenga commit, hasta devolverlo o cambiar la línea', async () => {
  const web = finished();
  web.write(`${CHANGE}/proposal.md`, LIMITED);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC_TWO);
  web.write('src/legado/a.js', '1;\n');
  for (const step of [() => {}, web.commit, () => { web.git('checkout', '-q', 'main'); web.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm'); }]) {
    step();
    const report = await web.close();
    expectFail(report, 'gate.GATE_FORBIDDEN');
    const { cause, remediation } = find(report, 'gate.GATE_FORBIDDEN');
    assert.match(cause, /cambió: src\/legado\/a\.js\. La línea: - No tocar: `src\/legado/);
    assert.match(remediation, /^pregunta a la persona: ¿lo pediste tú\? Si no, pide que lo devuelvan\. Si sí, .* dejen esa línea y sumen: - `src\/legado\/a\.js`\./);
  }
  web.write(`${CHANGE}/proposal.md`, LIMITED.replace('- No tocar', '- `src/legado/a.js`\n- No tocar'));
  web.commit();
  const agreed = await web.close();
  expectPass(agreed);
  assert.equal(find(agreed, 'gate.GATE_FORBIDDEN_LOST').status, 'WARN');
});

test('un pedido que desaparece impide cerrar aunque tenga commit, y el mensaje dice cómo salir', async () => {
  const web = finished();
  web.write(`${CHANGE}/proposal.md`, TWO);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC_TWO);
  web.commit();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  web.commit();
  const inBranch = await web.close();
  web.git('checkout', '-q', 'main');
  web.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm');
  for (const report of [inBranch, await web.close()]) {
    expectFail(report, 'gate.GATE_REQUEST_LOST');
    assert.match(find(report, 'gate.GATE_REQUEST_LOST').cause, /P2: «que recuerde lo elegido»/);
    assert.match(find(report, 'gate.GATE_REQUEST_LOST').remediation, /devuelve la línea .* \(descartado: motivo\)/i);
  }
  web.write(`${CHANGE}/proposal.md`, TWO.replace('- P2:', '- P2 (descartado: ya no):'));
  web.commit();
  const back = await web.close();
  expectPass(back);
  assert.equal(find(back, 'gate.GATE_REQUEST_DROPPED').status, 'WARN');
});

test('un pedido que la persona agregó en la rama principal impide cerrar hasta traerlo', async () => {
  const web = project({ [`${CHANGE}/proposal.md`]: PROPOSAL });
  for (const [file, text] of [[`${CHANGE}/specs/cart/spec.md`, SPEC], [`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n'], ['src/cart/total.js', 'export const total = 1;\n'], ['test/cart.test.js', TEST_FILE]]) web.write(file, text);
  web.commit();
  web.git('checkout', '-q', 'main');
  web.write(`${CHANGE}/proposal.md`, TWO);
  web.commit();
  web.git('checkout', '-q', 'trabajo');
  const behind = async () => {
    const report = await web.close();
    expectFail(report, 'gate.GATE_REQUEST_BEHIND');
    assert.match(find(report, 'gate.GATE_REQUEST_BEHIND').cause, /P2: «que recuerde lo elegido»/);
    assert.match(find(report, 'gate.GATE_REQUEST_BEHIND').remediation, /git merge main/);
  };
  await behind();
  // Tampoco se cuela en una rama que ya se unió y se quedó atrás.
  web.git('checkout', '-q', 'main');
  web.git('merge', '-q', 'trabajo', '-m', 'm');
  web.git('checkout', '-q', 'trabajo');
  await behind();
  web.git('merge', '-q', 'main');
  const merged = await web.close();
  expectFail(merged, 'gate.GATE_CLOSURE');
  assert.match(find(merged, 'gate.GATE_CLOSURE').cause, /P2 no tiene ningún escenario/);
});
