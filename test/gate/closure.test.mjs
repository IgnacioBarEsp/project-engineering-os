import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { testShape } from '../../src/gate.mjs';
import { component, expect, lines, repository, SCENARIO, TEST_FILE } from './helpers.mjs';

test('el cierre exige que la prueba citada exista, esté activa y no sea un documento', async () => {
  const repo = repository();
  repo.change('carrito', ['src/cart/**']);
  repo.write('src/cart/total.ts', lines(10));
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'PASA');
  expect(await repo.gate({ base: 'main', closure: true }), 'FALLA', /cita una prueba que no existe \(test\/cart\.test\.js :: suma dos productos\)/);
  repo.write('test/cart.test.js', TEST_FILE.replace('test(', 'test.skip('));
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'FALLA', /desactivada/);
  repo.write('test/cart.test.js', TEST_FILE);
  // Sin guardar no cuenta: la CI no la vería.
  expect(await repo.gate({ base: 'main', closure: true }), 'FALLA', /desactivada/);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA');
  repo.change('carrito', ['src/cart/**'], { scenarios: SCENARIO.replace('test/cart.test.js', 'README.md').replace('suma dos productos', 'web') });
  expect(await repo.gate({ closure: true }), 'FALLA', /no cita un archivo de pruebas/);
  repo.change('carrito', ['src/cart/**'], { scenarios: SCENARIO.replace('test/cart.test.js', '../fuera.test.js') });
  expect(await repo.gate({ closure: true }), 'FALLA', /no existe \(\.\.\/fuera/);
});

test('un pedido olvidado, sin número, repetido o vacío impide cerrar', async () => {
  const repo = repository();
  repo.write('test/cart.test.js', TEST_FILE);
  repo.write('src/cart/total.ts', lines(10));
  for (const [request, message] of [
    ['- P1: «que sume»\n- P2: «que recuerde el carrito al volver»', /P2 no tiene ningún escenario/],
    ['- P1: «que sume»\n- que recuerde el carrito', /«- que recuerde el carrito» no tiene número/],
    ['- P1: «que sume»\n- P1: «que recuerde el carrito»', /P1 está repetido/],
    ['- P1:', /P1 está vacío/],
    ['<!-- - P1: «que sume» -->', /falta «## Pedido»/],
    ['- P1: «que sume»\n- P2 (descartado: ): «que recuerde»', /P2 no tiene ningún escenario/],
    ['- P1: «que sume»\n- P2: «lo descartado: que vuelva»', /P2 no tiene ningún escenario/],
  ]) {
    repo.change('carrito', ['src/cart/**'], { request });
    expect(await repo.gate({ closure: true }), 'FALLA', message);
  }
  repo.change('carrito', ['src/cart/**'], { request: '- P1: «que sume»\n- **P2** (descartado: lo hará otro cambio): «que recuerde»' });
  expect(await repo.gate({ closure: true }), 'FALTA_PERSONA', /PERSONA carrito: P2 descartado: lo hará otro cambio/);
  repo.commit();
  expect(await repo.gate({ closure: true }), 'PASA', /AVISO PARA LA PERSONA: carrito: P2 descartado/);
});

test('un escenario sin prueba falla y uno manual queda dicho', async () => {
  const repo = repository();
  repo.write('src/cart/total.ts', lines(10));
  const [scenario] = SCENARIO.split('- **PRUEBA**');
  repo.change('carrito', ['src/cart/**'], { scenarios: scenario });
  expect(await repo.gate({ closure: true }), 'FALLA', /«suma \(P1\)» no tiene prueba/);
  repo.change('carrito', ['src/cart/**'], { scenarios: `${scenario}- **PRUEBA** cuando pueda\n` });
  expect(await repo.gate({ closure: true }), 'FALLA', /mal escrita/);
  repo.change('carrito', ['src/cart/**'], { scenarios: `${scenario}- **PRUEBA** manual: se ve bien en el celular\n` });
  expect(await repo.gate({ closure: true }), 'PASA', /SIN PROBAR POR MÁQUINA: carrito: «suma \(P1\)»: se ve bien en el celular/);
});

test('un cambio archivado en el mismo PR cubre su código y se revisa al cierre', async () => {
  const repo = repository();
  repo.change('carrito', ['src/cart/**']);
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.write('src/cart/total.ts', lines(200));
  repo.commit();
  mkdirSync(path.join(repo.root, 'openspec/changes/archive'), { recursive: true });
  renameSync(path.join(repo.root, 'openspec/changes/carrito'), path.join(repo.root, 'openspec/changes/archive/2026-12-24-carrito'));
  expect(await repo.gate(), 'PASA', /cambios: carrito/);
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /cambios: carrito/);
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'PASA', /cambios: carrito/);
  expect(await repo.gate({ base: 'main', closure: true }), 'FALLA', /no existe/);
  repo.write('test/cart.test.js', TEST_FILE);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA');
});

test('un cambio que este trabajo no toca no cubre código ni se exige cerrarlo, y el mensaje dice qué hacer', async () => {
  const repo = repository();
  repo.change('viejo', ['src/**'], { request: '- P1: «sumar»\n- P2: «sin empezar»' });
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=9;'));
  expect(await repo.gate({ closure: true }), 'PASA', /cambios: ninguno/);
  repo.write('src/inventado.ts', lines(900));
  expect(await repo.gate(), 'FALLA', /cambiaron 901 líneas/, /«viejo» cubre esta ruta, pero este trabajo no lo actualiza: marca en su tasks\.md lo que avanzaste \(créalo si falta\) o anota el pedido en su proposal\.md/);
  repo.write('openspec/changes/viejo/tasks.md', '- [x] 1\n');
  expect(await repo.gate(), 'PASA', /viejo cubre 901 líneas/);
  // Nombrarlo con --cambio tampoco lo vuelve de este trabajo.
  repo.git('checkout', '-q', '--', 'openspec');
  repo.git('clean', '-qfd', 'openspec');
  expect(await repo.gate({ changeId: 'viejo' }), 'FALLA', /cambiaron 901 líneas/);
});

test('para cubrir hace falta al menos un pedido y un escenario nuevo con título', async () => {
  const repo = repository();
  repo.write('src/cart/total.ts', lines(100));
  for (const options of [
    { request: '' }, { request: '- P1:' }, { request: '- P1 (descartado: ya no): «x»' }, { scenarios: '#### Scenario:\n- **WHEN** x\n' }, { scenarios: '#### Scenario: (P1)\n- **WHEN** x\n' },
  ]) {
    repo.change('carrito', ['src/cart/**'], options);
    const { fallas } = await repo.gate();
    assert.ok(fallas.some(({ accion, codigo }) => codigo === 'GATE_UNCOVERED' && /le falta un pedido o un escenario nuevo con título/.test(accion)), JSON.stringify(options));
  }
  repo.change('carrito', ['src/cart/**']);
  expect(await repo.gate(), 'PASA');
});

test('--cambio no toma la carpeta del propio cambio como trabajo hecho', async () => {
  const repo = repository();
  repo.change('carrito', ['src/cart/**', 'openspec/changes/carrito/**']);
  expect(await repo.gate({ changeId: 'carrito' }), 'FALLA', /nada de su «## Alcance» cambió/);
});

test('al modificar un requisito publicado solo se exigen los escenarios nuevos o cambiados', async () => {
  const repo = repository();
  const old = (name, text = 'y') => `#### Scenario: ${name}\n- **WHEN** x\n- **THEN** ${text}\n\n`;
  const spec = (body) => `## Requirements\n\n### Requirement: Suma\nThe system SHALL sum.\n\n${body}### Requirement: Otro\nThe system SHALL x.\n`;
  repo.write('openspec/specs/cart/spec.md', spec(old('uno (P1)') + old('dos')));
  repo.write('test/cart.test.js', TEST_FILE);
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.write('src/cart/total.ts', lines(10));
  const gate = async (scenarios) => {
    repo.change('carrito', ['src/cart/**'], { scenarios });
    return repo.gate({ closure: true });
  };
  // La copia de un escenario publicado no pide prueba, pero tampoco responde a un pedido nuevo.
  expect(await gate(old('uno (P1)') + old('dos')), 'FALLA', /P1 no tiene ningún escenario/);
  const changed = await gate(old('uno (P1)') + old('dos (P1)', 'z'));
  expect(changed, 'FALLA', /«dos \(P1\)» no tiene prueba/);
  assert.equal(changed.fallas.length, 1);
  expect(await gate(old('uno (P1)') + SCENARIO), 'PASA');
  // La rama principal decide qué estaba publicado: archivar el cambio no lo da por hecho.
  repo.write('openspec/specs/cart/spec.md', spec(old('uno (P1)') + old('dos (P1)', 'z')));
  expect(await gate(old('uno (P1)') + old('dos (P1)', 'z')), 'FALLA', /«dos \(P1\)» no tiene prueba/);
});

test('una cita vale solo si es una prueba que corre', async () => {
  const run = 'expect(1).toBe(1);';
  const off = [
    `describe.skip('grupo', () => {\n  test('suma', () => { ${run} });\n});`,
    `test.skip(\n  'suma',\n  () => { ${run} },\n);`,
    "it.todo(\n  'suma',\n);",
    `test.fixme('suma', async () => { ${run} });`,
    `test.skipIf(true)('suma', () => { ${run} });`,
    `test('suma', { skip: 'luego' }, () => { ${run} });`,
    `xit('suma', () => { ${run} });`,
    `test('suma', () => { ${run} });\nfit('otra', () => {});`,
    `test('suma', () => { ${run} });\ntest.describe.only('grupo', () => { test('otra', () => {}); });`,
    '@pytest.mark.skip(reason="luego")\ndef suma():\n    assert True',
    '@pytest.mark.skip\nclass TestA:\n    def test_x(self):\n        assert True\n    def suma(self):\n        pass',
  ];
  const missing = [
    `// test('suma', () => { ${run} });`,
    `/*\ntest('suma', () => { ${run} });\n*/`,
    "const texto = \"test('suma', () => {})\";",
    "import test from 'x'; // suma",
    "test(`suma ${tipo}`, () => {});",
  ];
  const on = [
    `test('suma', () => { ${run} });`,
    `describe('grupo', () => {\n  it(\n    "suma",\n    async () => { ${run} },\n  );\n});`,
    `test.each([[1, 2], [3, 4]])('suma', (a) => { ${run} });`,
    `test.each\`a | b\n\${1} | \${2}\`('suma', () => { ${run} });`,
    `test.describe('grupo', () => { test('suma', async ({ page }) => { await expect(page).toHaveTitle(/x/); }); });`,
    `const re = /['"\`]/;\ntest('suma', { timeout: 5 }, (t) => { t.assert.ok(1); });`,
    `test('suma', () => { ${run} });\ntest.skip('otra', () => {});`,
    "const x = `${a ? `http://x` : ''}\n`;\ntest('suma', () => { expect(x).toBe(1); });",
    "const limpio = (a) => /['\"`]/.test(a);\ntest('suma', () => { expect(limpio(1)).toBe(true); });",
  ];
  for (const text of off.slice(0, 9)) assert.deepEqual([testShape(text).names.includes('suma'), testShape(text).off.includes('suma')], [false, true], text);
  assert.deepEqual(testShape(off[9].replace('suma', 'test_suma')).off, ['test_suma']);
  assert.deepEqual(testShape(off[10]).off, ['test_x']);
  for (const text of missing) assert.deepEqual([testShape(text).names.includes('suma'), testShape(text).off.includes('suma')], [false, false], text);
  for (const text of on) assert.deepEqual([testShape(text).names.includes('suma'), testShape(text).checked.includes('suma')], [true, true], text);

  const repo = repository();
  repo.write('src/cart/total.ts', lines(10));
  for (const [file, title, message] of [
    ['src/cart/total.ts', 'linea 1', /no cita un archivo de pruebas/],
    ['package.json', 'name', /no cita un archivo de pruebas/],
    ['test/cart.test.js', 'suma dos', /no existe/],
  ]) {
    repo.write('test/cart.test.js', TEST_FILE);
    repo.change('carrito', ['src/cart/**'], { scenarios: SCENARIO.replace('test/cart.test.js', file).replace('suma dos productos', title) });
    expect(await repo.gate({ closure: true }), 'FALLA', message);
  }
  // El mismo título en otro grupo desactivado no invalida la que sí corre.
  repo.write('test/cart.test.js', `${TEST_FILE}describe.skip('viejas', () => { ${TEST_FILE.trim()} });\n`);
  repo.change('carrito', ['src/cart/**']);
  expect(await repo.gate({ closure: true }), 'PASA');
});

test('citar una prueba que ya existía y no cambió se avisa a la persona', async () => {
  const repo = repository();
  repo.write('test/cart.test.js', `test('otra', () => { x(1); });\n${TEST_FILE}`);
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.write('src/cart/total.ts', lines(10));
  repo.change('carrito', ['src/cart/**']);
  const notice = /AVISO PARA LA PERSONA: carrito: «suma \(P1\)» cita una prueba que ya existía y no cambió \(test\/cart\.test\.js :: suma dos productos\)/;
  expect(await repo.gate({ closure: true }), 'PASA', notice);
  repo.write('test/cart.test.js', `test('otra', () => { x(2); });\n${TEST_FILE}test('nueva', () => {});\n`);
  expect(await repo.gate({ closure: true }), 'PASA', notice);
  repo.write('test/cart.test.js', `test('otra', () => { x(1); });\n${TEST_FILE.replace('{}', '{ x(3); }')}`);
  assert.doesNotMatch((await repo.gate({ closure: true })).text, notice);
});

test('una prueba perdida o un comando cambiado frenan hasta el commit; después solo se avisan', async () => {
  const repo = repository({ scripts: { test: 'node --test', build: 'vite build' } });
  const two = "test('a', () => { expect(1).toBe(1); expect(2).toBe(2); });\ntest('b', () => { expect(1).toBe(1); });\n";
  repo.write('test/a.test.js', two);
  repo.commit();
  repo.git('branch', '-f', 'main');
  // Juntar comprobaciones no es perder la prueba.
  repo.write('test/a.test.js', two.replace(' expect(2).toBe(2);', ''));
  expect(await repo.gate(), 'PASA');
  repo.write('test/a.test.js', two.split('\n')[0]);
  repo.write('package.json', '{"name":"web","scripts":{"test":"node --test","build":"tsc && vite build","lint":"eslint ."}}\n');
  const messages = [/Se quitó la prueba «b» \(test\/a\.test\.js\)/, /el comando «build» pasó de vite build a tsc && vite build/, /AVISO Comando nuevo en package\.json: «lint» corre eslint \./];
  expect(await repo.gate(), 'FALTA_PERSONA', ...messages);
  repo.commit();
  const after = await repo.gate();
  expect(after, 'PASA', ...messages, /AVISO PARA LA PERSONA: Se quitó la prueba «b»/);
  repo.write('test/a.test.js', "test('a', () => {});\n");
  expect(await repo.gate(), 'FALTA_PERSONA', /PERSONA Ya no comprueba nada la prueba «a»/, /AVISO PARA LA PERSONA: Se quitó la prueba «b»/);
});

test('en un repositorio nuevo, el consejo permite cerrar el primer cambio', async () => {
  for (const staged of [false, true]) {
    const repo = repository({ branch: 'main', commit: false });
    repo.change('carrito', ['src/cart/**']);
    repo.write('src/cart/total.ts', lines(200));
    repo.write('test/cart.test.js', "test('suma dos productos', () => { assert.equal(1, 1); });\n");
    if (staged) repo.git('add', '-A');
    const result = await repo.gate({ changeId: 'carrito' });
    expect(result, 'GATE_FIRST_COMMIT');
    const [, advice] = result.text.match(/`git (.*?)`/);
    repo.git(...advice.split(' '));
    // El resto del proyecto también es nuevo: se anota en otro cambio.
    repo.change('inicio', ['src/components/**']);
    expect(await repo.gate({ changeId: 'carrito' }), 'PASA', /carrito cubre 200 líneas/);
  }
});

test('un cambio que solo quita una función se cierra si el requisito retirado nombra el pedido', async () => {
  const repo = repository();
  repo.write('src/envio.ts', lines(200));
  repo.commit();
  repo.git('branch', '-f', 'main');
  rmSync(path.join(repo.root, 'src/envio.ts'));
  const spec = (reason) => `## REMOVED Requirements\n\n### Requirement: Envío exprés\n**Reason**: ${reason}\n`;
  repo.change('sin-envio', ['src/envio.ts'], { request: '- P1: «quita el envío exprés»', scenarios: '' });
  repo.write('openspec/changes/sin-envio/specs/cart/spec.md', spec('ya no se usa'));
  expect(await repo.gate({ changeId: 'sin-envio' }), 'FALLA', /P1 no tiene ningún escenario/, /nombra P1 bajo el requisito de «## REMOVED Requirements»/);
  repo.write('openspec/changes/sin-envio/specs/cart/spec.md', spec('P1, ya no se usa'));
  expect(await repo.gate({ changeId: 'sin-envio' }), 'PASA', /sin-envio cubre 200 líneas/, /SIN PROBAR POR MÁQUINA: sin-envio: «se quita Envío exprés»: que ya no esté/);
});
