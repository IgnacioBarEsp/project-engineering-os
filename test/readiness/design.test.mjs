import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { PACKAGE_ROOT } from '../../src/constants.mjs';
import { CHANGE, expectFail, expectPass, failures, find, finished, OPENSPEC, PROPOSAL } from './helpers.mjs';

test('design.md solo se exige si el diff toca datos, acceso o dinero', async () => {
  const web = finished();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`', '- `src/cart`\n- `src/checkout`'));
  expectPass(await web.close());
  web.write('src/checkout/pay.js', 'export const pay = () => {};\n');
  const report = await web.close();
  expectFail(report, 'change.design');
  assert.match(find(report, 'change.design').cause, /src\/checkout\/pay\.js/);
  const template = readFileSync(path.join(PACKAGE_ROOT, OPENSPEC, 'schemas/spec-driven/templates/design.md'), 'utf8');
  assert.match(template, /\*\*Goals:\*\*/);
  for (const unwritten of ['\n', template, template.replaceAll('\n', '\r\n'), '<!-- Falta escribirlo -->\n', '# Diseño\n\n<!-- sin cerrar\nSi el cobro falla\n']) {
    web.write(`${CHANGE}/design.md`, unwritten);
    expectFail(await web.close(), 'change.design');
  }
  web.write(`${CHANGE}/design.md`, '## Riesgos\n\n**Cobro doble:** se devuelve a mano.\n');
  expectPass(await web.close());
  web.write(`${CHANGE}/design.md`, 'Si el cobro falla, no se vacía el carrito.\n');
  expectPass(await web.close());
});

test('design.md no se exige en lo que el dueño dijo que no es sensible', async () => {
  const web = finished({ '.project-os/gate.json': '{"noSensible":["src/cart"]}' });
  web.write('src/cart/session.js', '1;\n');
  expectPass(await web.close());
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`\n', '- `src/**`\n'));
  web.write('src/session.js', '1;\n');
  assert.equal(find(await web.close(), 'change.design').status, 'FAIL', 'fuera de esa carpeta, sí');

  // Trabajando en la principal vale lo que ella dice hoy, no lo que decía al abrir el cambio.
  const own = finished();
  own.write('src/cart/session.js', '1;\n');
  own.commit();
  own.git('checkout', '-q', 'main');
  own.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm');
  assert.ok(failures(await own.close()).includes('change.design'));
  own.write('.project-os/gate.json', { noSensible: ['src/cart/session.js'] });
  own.commit();
  const agreed = await own.close();
  expectPass(agreed);
  assert.equal(find(agreed, 'gate.GATE_SENSITIVE_COVERED'), undefined);
  own.write('.project-os/gate.json', { noSensible: ['src/cart/session.js'], sensible: ['src/cart/total.js'] });
  own.commit();
  assert.ok(failures(await own.close()).includes('change.design'));

  // En una rama, si la política de la principal está rota, se avisa.
  const broken = finished({ '.project-os/gate.json': '{' });
  broken.write('.project-os/gate.json', {});
  assert.equal(find(await broken.close(), 'gate.GATE_POLICY_INVALID').status, 'WARN');
});

test('design.md se exige en las rutas sensibles del proyecto y al mover un archivo, no por lo que toca otro cambio', async () => {
  const own = finished({ '.project-os/gate.json': { sensible: ['src/cart'] } });
  assert.ok(failures(await own.close()).includes('change.design'));

  const moved = finished({ 'src/checkout/pay.js': 'export const pay = () => {\n  const total = 1;\n  return total;\n};\n' });
  moved.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`', '- `src/cart`\n- `src/checkout`'));
  moved.git('mv', 'src/checkout/pay.js', 'src/cart/pay.js');
  moved.commit();
  assert.ok(failures(await moved.close()).includes('change.design'));

  // Si la rama principal es otra, sus rutas sensibles son las que valen.
  const branch = finished({ '.project-os/gate.json': { rama: 'desarrollo' } });
  branch.git('stash', '-qu');
  branch.git('checkout', '-q', 'main');
  branch.git('checkout', '-qb', 'desarrollo');
  branch.write('.project-os/gate.json', { rama: 'desarrollo', sensible: ['src/cart'] });
  branch.commit();
  branch.git('checkout', '-qb', 'otra');
  branch.git('stash', 'pop', '-q');
  assert.ok(failures(await branch.close()).includes('change.design'));

  // Valen las de la punta de la rama principal, aunque se agregaran después de abrir esta.
  const late = finished();
  late.commit();
  late.git('checkout', '-q', 'main');
  late.write('.project-os/gate.json', { sensible: ['src/cart'] });
  late.commit();
  late.git('checkout', '-q', 'trabajo');
  assert.ok(failures(await late.close()).includes('change.design'));

  // En la principal, quitarlas en el propio cambio no lo evita.
  const removed = finished({ '.project-os/gate.json': { sensible: ['src/cart'] } });
  removed.write('.project-os/gate.json', {});
  removed.commit();
  removed.git('checkout', '-q', 'main');
  removed.git('merge', '-q', 'trabajo');
  assert.ok(failures(await removed.close()).includes('change.design'));

  const other = finished();
  other.write('src/checkout/pay.js', 'export const pay = () => {};\n');
  const report = await other.close();
  assert.equal(report.verdict, 'FAIL');
  assert.equal(find(report, 'change.design').status, 'PASS');
});
