import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { PACKAGE_ROOT } from '../../src/constants.mjs';
import { CHANGE, expectFail, expectPass, failures, find, finished, project, PROPOSAL, SPEC, TEST_FILE } from './helpers.mjs';

test('en la rama principal se compara desde que empezó el cambio y nadie elige la base', async () => {
  const web = finished();
  const inBranch = await web.close();
  expectPass(inBranch);
  assert.match(find(inBranch, 'change.base').cause, /main [0-9a-f]{7}/);
  web.commit();
  web.git('checkout', '-q', 'main');
  web.git('merge', '-q', 'trabajo');
  const start = web.git('rev-parse', '--short=7', 'main~1').trim();
  const cli = (...args) => spawnSync(process.execPath, [path.join(PACKAGE_ROOT, 'bin/project-os.mjs'), 'readiness-check', '--target', web.root, '--phase', 'archive', '--change', 'carrito', ...args], { encoding: 'utf8' });
  const closed = cli();
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
  assert.ok(cli('--json').stdout.includes(`"Comparo con ${start}`), 'el detalle de lo que pasa está en --json');
  assert.match(cli('--base', 'HEAD~1').stderr, /CLI_GATE_SCOPE/);
  // La rama ya fusionada y sin trabajo nuevo da lo mismo.
  web.git('checkout', '-q', 'trabajo');
  expectPass(await web.close());
  web.git('checkout', '-q', 'main');

  web.write('src/cart/total.js', 'export const total = () => 0;\n');
  expectFail(await web.close(), 'change.uncommitted');
  web.write('src/cart/checkout/pay.js', 'export const pay = () => {};\n');
  web.commit();
  expectFail(await web.close(), 'change.design');
  web.write(`${CHANGE}/design.md`, 'Si el cobro falla, no se vacía el carrito.\n');
  web.commit();
  expectPass(await web.close());

  // Lo que nadie pidió se ve aunque haya commits después, esté ya publicado o se vuelva a crear la propuesta.
  web.write('src/otro/extra.js', 'export const x = 1;\n'.repeat(300));
  web.commit();
  web.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const proposal = readFileSync(path.join(web.root, CHANGE, 'proposal.md'), 'utf8');
  web.remove(`${CHANGE}/proposal.md`);
  web.commit();
  web.write(`${CHANGE}/proposal.md`, proposal);
  web.commit();
  const extra = await web.close();
  expectFail(extra, 'gate.GATE_UNCOVERED');
  assert.ok(find(extra, 'change.base').cause.includes(start));
});

test('un cambio propuesto en el primer commit se cierra en la rama principal', async () => {
  const web = project({ [`${CHANGE}/proposal.md`]: PROPOSAL });
  web.git('checkout', '-q', 'main');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n');
  web.write('src/cart/total.js', 'export const total = (items) => items.length;\n');
  web.write('test/cart.test.js', TEST_FILE);
  expectPass(await web.close());
  web.commit();
  expectPass(await web.close());
});

test('una rama recién abierta se compara con la principal, no con lo que otros hicieron antes', async () => {
  const web = project();
  web.git('checkout', '-q', 'main');
  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  web.commit();
  web.write('src/otro/extra.js', 'export const x = 1;\n'.repeat(300));
  web.commit();
  web.git('checkout', '-q', '-b', 'nueva');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n');
  web.write('src/cart/total.js', 'export const total = (items) => items.length;\n');
  web.write('test/cart.test.js', TEST_FILE);
  expectPass(await web.close());
  web.commit();
  expectPass(await web.close());
});

test('si no se sabe cuál es la rama principal, dice dónde escribirla y no nombra una opción que no existe', async () => {
  const web = finished();
  web.git('branch', '-m', 'main', 'produccion');
  const report = await web.close();
  expectFail(report, 'gate.GATE_BASE_UNKNOWN');
  assert.match(find(report, 'gate.GATE_BASE_UNKNOWN').remediation, /gate\.json: "rama"/);
  assert.doesNotMatch(find(report, 'gate.GATE_BASE_UNKNOWN').remediation, /--base/);
  web.write('.project-os/gate.json', { rama: 'produccion' });
  expectPass(await web.close());

  web.git('checkout', '-q', '--orphan', 'suelta');
  web.commit();
  const loose = await web.close();
  expectFail(loose, 'gate.GATE_NO_COMMON_HISTORY');
  assert.match(find(loose, 'gate.GATE_NO_COMMON_HISTORY').remediation, /gate\.json: "rama"/);
});

test('un clon superficial dice cómo completarlo', async () => {
  const web = finished();
  web.git('commit', '-q', '--allow-empty', '-m', 'antes');
  web.commit();
  const shallow = `${web.root}-superficial`;
  web.git('clone', '-q', '--depth', '1', pathToFileURL(web.root).href, shallow);
  const report = await web.close({ target: shallow });
  assert.ok(failures(report).includes('gate.GATE_SHALLOW'), JSON.stringify(report.results, null, 1));
  assert.match(find(report, 'gate.GATE_SHALLOW').remediation, /git fetch --unshallow/);
  assert.doesNotMatch(find(report, 'gate.GATE_SHALLOW').remediation, /--base/);

  // Con un commit más encima, lo anterior sigue sin verse.
  const git = (...args) => assert.equal(spawnSync('git', ['-C', shallow, '-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args]).status, 0);
  writeFileSync(path.join(shallow, 'src/cart/total.js'), 'export const total = () => 0;\n');
  git('add', '-A');
  git('commit', '-qm', 'c');
  const later = await web.close({ target: shallow });
  assert.equal(find(later, 'change.base').status, 'FAIL');
  assert.match(find(later, 'change.base').remediation, /git fetch --unshallow/);

  // Uno que sí llega al commit anterior a la propuesta sirve.
  web.write('src/cart/total.js', 'export const total = () => 1;\n');
  web.commit();
  web.git('clone', '-q', '--depth', '3', pathToFileURL(web.root).href, `${shallow}-suficiente`);
  const enough = await web.close({ target: `${shallow}-suficiente` });
  assert.equal(find(enough, 'change.base').status, 'PASS', JSON.stringify(enough.results, null, 1));
});

test('otro cambio solo propuesto en la misma rama no impide cerrar', async () => {
  const web = finished();
  web.write('openspec/changes/otro/proposal.md', PROPOSAL.replace('un carrito que sume', 'un descuento'));
  expectPass(await web.close());
  const other = await web.close({ change: 'otro' });
  expectFail(other, 'change.openspec', 'gate.GATE_CLOSURE');
  assert.match(find(other, 'gate.GATE_CLOSURE').cause, /P1 no tiene ningún escenario/);
});
