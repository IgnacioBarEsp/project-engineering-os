import assert from 'node:assert/strict';
import test from 'node:test';

import { expect, GREEN, RED, repository, SCENARIO, site, TEST_FILE } from './helpers.mjs';

test('si hay pruebas y ningún comando las corre, dice la línea que falta en vez de negarlas', async () => {
  const start = (scripts, own, scenarios = SCENARIO.replace('test/cart', 'site/test/cart')) => {
    const repo = repository({ scripts });
    if (own) repo.write('site/package.json', site(own));
    repo.write('site/a.js', '1;\n');
    repo.commit();
    repo.git('branch', '-f', 'main');
    repo.write('site/a.js', '2;\n');
    return { ...repo, declare: () => { repo.change('sitio', ['site/**', 'src/**', 'test/**'], { scenarios }); repo.write('site/test/cart.test.js', TEST_FILE); repo.write('test/cart.test.js', TEST_FILE); } };
  };
  // Solo `test:algo`: un ajuste suelto pasa y se dice; un cambio no se da por comprobado.
  const partial = start({ 'test:consumer': GREEN }, { 'test:watch': GREEN, 'test:types': GREEN, 'test:unit': GREEN });
  expect(await partial.gate({ run: true }), 'PASA', /AVISO No corrí las pruebas de la raíz: package\.json tiene «test:consumer», pero no «test»\./, /AVISO No corrí las pruebas de site: site\/package\.json tiene «test:types», «test:unit», pero no «test»\./);
  partial.declare();
  const declared = await partial.gate({ run: true });
  expect(declared, 'FALLA', /FALLA No corrí site\/test\/cart\.test\.js: site\/package\.json tiene «test:types», «test:unit», pero no «test»\./, /Qué hacer: agrega en "scripts" de site\/package\.json: "test": "npm run test:types && npm run test:unit"\./);
  assert.deepEqual(declared.fallas.map(({ archivo }) => archivo), ['site/package.json'], 'la raíz solo se avisa');
  assert.doesNotMatch(declared.text, /no tiene pruebas|manual/);
  // Sin citar ninguna prueba tampoco queda comprobado; si se mira a mano, sí.
  const unproven = start({}, { 'test:unit': GREEN }, SCENARIO.replace(/\n- \*\*PRUEBA.*/, ''));
  unproven.declare();
  expect(await unproven.gate({ run: true }), 'FALLA', /FALLA No corrí las pruebas de site: /);
  const rooted = start({ test: GREEN }, { 'test:unit': GREEN }, SCENARIO.replace(/\n- \*\*PRUEBA.*/, ''));
  rooted.declare();
  expect(await rooted.gate({ run: true }), 'PASA', /AVISO No corrí las pruebas de site: /);
  const looked = start({}, { 'test:unit': GREEN }, SCENARIO.replace(/`test.*/, 'manual: se ve bien'));
  looked.declare();
  expect(await looked.gate({ run: true }), 'PASA', /AVISO No corrí las pruebas de site: /);
  // La prueba citada está donde nadie la corre. Mientras no exista, la pide el cierre.
  const outside = start({}, { test: GREEN }, SCENARIO);
  outside.change('sitio', ['site/**'], { scenarios: SCENARIO });
  expect(await outside.gate({ run: true }), 'PASA');
  outside.declare();
  expect(await outside.gate({ run: true }), 'FALLA', /No corrí test\/cart\.test\.js: package\.json no tiene «test»\./, /agrega en "scripts" de package\.json: "test": "…", con el comando que la corre\./);
  outside.git('rm', '-q', 'package.json'); // No manda editar uno que no existe.
  expect(await outside.gate({ run: true }), 'FALLA', /No corrí test\/cart\.test\.js: no hay package\.json\.\n +Qué hacer: crea package\.json y agrega en "scripts" de package\.json: "test": "…"/);
  const inside = start({}, { test: GREEN });
  inside.declare();
  inside.git('rm', '-q', 'package.json'); // La raíz puede no tener ninguno.
  expect(await inside.gate({ run: true }), 'PASA', /corrió: test \(site\)/);
  // Un comando que esconde los fallos no vale tampoco ahí, y uno que no hace nada es no tener pruebas.
  const hidden = start({}, { test: 'node --test || true' });
  hidden.declare();
  const masked = await hidden.gate({ run: true });
  expect(masked, 'FALLA', /No corrí site\/test\/cart\.test\.js: el comando «test» de site\/package\.json esconde los fallos: «node --test \|\| true»/);
  assert.deepEqual([masked.corrio, masked.fallas[0].archivo], [[], 'site/package.json']);
  expect(await start({}, { test: 'exit 0' }).gate({ run: true }), 'PASA', /AVISO No corrí las pruebas de site: el comando «test» de site\/package\.json no comprueba nada: «exit 0»/);
  for (const own of [{ test: 'echo "Error: no test specified" && exit 1' }, undefined]) {
    expect(await start({}, own).gate({ run: true }), 'PASA', /AVISO Este proyecto no tiene pruebas automáticas\. No inventes una/);
  }
  // Las hay, pero no miran lo que cambió.
  const elsewhere = start({}, { test: RED });
  elsewhere.git('checkout', '-q', '.');
  elsewhere.write('src/x.js', '1;\n');
  expect(await elsewhere.gate({ run: true }), 'PASA', /AVISO Lo que cambió no tiene pruebas automáticas\. No inventes una/);
  // Ni nombra el comando de una carpeta que nadie tocó.
  const other = start({}, { 'test:unit': GREEN });
  other.git('checkout', '-q', '.');
  other.write('src/x.js', '1;\n');
  expect(await other.gate({ run: true }), 'PASA', /AVISO Lo que cambió no tiene pruebas automáticas\. No inventes una/);
});

test('la prueba citada corre en su paquete, o no pasa; si ahí no hay ningún comando de pruebas, vale el de la raíz', async () => {
  const CITED = 'site/test/cart.test.js';
  const cart = (value) => `const test = require('node:test');\ntest('suma dos productos', () => { require('node:assert').equal(1 + 1, ${value}); });\n`;
  const start = (own, { file = CITED, root = { test: GREEN }, value = 3, touch = 'site/a.js' } = {}) => {
    const repo = repository({ scripts: root });
    for (const [folder, scripts] of Object.entries(own)) repo.write(`${folder}/package.json`, scripts === null ? '{"type":"commonjs"}' : site(scripts, folder.replace('/', '-')));
    repo.write(file, cart(value));
    repo.commit();
    repo.git('branch', '-f', 'main');
    repo.change('sitio', ['site/**', 'shared/**', 'packages/**'], { scenarios: SCENARIO.replace('test/cart.test.js', file) });
    repo.write(touch, '1;\n');
    repo.commit();
    return repo;
  };
  const all = { base: 'main', closure: true, run: true };
  // La prueba está rota y nadie la corre: decirlo no basta.
  for (const [own, options, ran, message] of [
    [{ site: { 'test:unit': 'node --test' } }, {}, ['test'], /No corrí site\/test\/cart\.test\.js: site\/package\.json tiene «test:unit», pero no «test»\.\n +Qué hacer: agrega en "scripts" de site\/package\.json: "test": "npm run test:unit"\./],
    [{ site: { test: 'echo ok' } }, {}, ['test'], /No corrí site\/test\/cart\.test\.js: el comando «test» de site\/package\.json no comprueba nada: «echo ok»/],
    [{ 'packages/a': { test: GREEN }, 'packages/b': { 'test:unit': 'node --test' } }, { file: 'packages/b/cart.test.js', root: {}, touch: 'packages/a/x.js' }, ['test (packages/a)'], /No corrí packages\/b\/cart\.test\.js: packages\/b\/package\.json tiene «test:unit»/],
    [{ site: { 'test:watch': 'node --test --watch' } }, {}, ['test'], /No corrí site\/test\/cart\.test\.js: site\/package\.json no tiene «test»/],
    [{ site: {} }, { root: {} }, [], /No corrí site\/test\/cart\.test\.js: site\/package\.json no tiene «test»\.\n +Qué hacer: agrega en "scripts" de site\/package\.json: "test": "…"/],
    // Aunque la citada corra: el comando de la raíz no vale, o el del paquete tocado esconde sus fallos.
    [{ site: { test: 'node --test' } }, { root: { test: 'echo ok' }, value: 2 }, ['test (site)'], /No corrí las pruebas de la raíz: el comando «test» de package\.json no comprueba nada: «echo ok»/],
    [{ site: { test: 'node --test || true' } }, { file: 'test/cart.test.js', value: 2 }, ['test'], /No corrí las pruebas de site: el comando «test» de site\/package\.json esconde los fallos/],
  ]) {
    const result = await start(own, options).gate(all);
    expect(result, 'FALLA', message);
    assert.deepEqual([result.corrio, result.fallas.length], [ran, 1], result.text);
  }
  // Con su línea, corre y se ve rota. También si lo que cambió es el código compartido y no su carpeta.
  for (const touch of ['site/a.js', 'shared/util.js']) {
    const broken = await start({ site: { test: 'node --test' } }, { root: {}, touch }).gate(all);
    expect(broken, 'FALLA', /FALLA npm run test \(site\) terminó con 1/, /suma dos productos/);
    const fixed = await start({ site: { test: 'node --test' } }, { root: {}, touch, value: 2 }).gate(all);
    expect(fixed, 'PASA', /corrió: test \(site\)/);
    assert.doesNotMatch(fixed.text, /no tiene pruebas|No corrí|manual/);
  }
  // Uno que solo dice cómo leer esa carpeta no es un paquete: sus pruebas son de la raíz.
  const marked = await start({ site: null }).gate(all);
  expect(marked, 'PASA', /corrió: test ·/);
  assert.doesNotMatch(marked.text, /No corrí/);
  expect(await start({ site: null }, { root: {} }).gate(all), 'FALLA', /No corrí site\/test\/cart\.test\.js: package\.json no tiene «test»/);
  // Sin ningún comando de pruebas en el paquete, como en un monorepo con vitest en la raíz, vale el de la raíz si es de verdad.
  for (const own of [{}, { build: GREEN }, { test: 'echo "Error: no test specified" && exit 1' }]) {
    const rooted = (value) => start({ site: own }, { root: { test: `node --test ${CITED}` }, value }).gate(all);
    const [green, red] = [await rooted(2), await rooted(3)];
    expect(green, 'PASA', /corrió: test ·/);
    assert.doesNotMatch(green.text, /No corrí/);
    expect(red, 'FALLA', /FALLA npm run test terminó con 1/, /suma dos productos/);
    assert.equal(red.fallas.length, 1, red.text);
  }
  expect(await start({ site: {} }, { root: { test: 'echo ok' } }).gate(all), 'FALLA', /No corrí site\/test\/cart\.test\.js: site\/package\.json no tiene «test»/);
  // Si la raíz nombra la carpeta, ya las corre.
  expect(await start({ site: { 'test:unit': 'node --test' } }, { root: { test: 'npm run test:unit --prefix site' }, value: 2 }).gate(all), 'PASA', /corrió: test ·/);
  // El paquete de una prueba es el más cercano, aunque haya otro por encima.
  const nested = { 'site/e2e': { test: 'node --test' }, site: { test: GREEN } };
  expect(await start(nested, { file: 'site/e2e/cart.test.js', root: {} }).gate(all), 'FALLA', /FALLA npm run test \(site\/e2e\) terminó con 1/);
  // Un package.json guardado con BOM, o sin nombre, se lee: npm también lo acepta.
  const bom = await start({}, { root: {} });
  bom.write('site/package.json', '\ufeff{"scripts":{"test":"node --test"}}');
  bom.commit();
  expect(await bom.gate(all), 'FALLA', /FALLA npm run test \(site\) terminó con 1/);
});
