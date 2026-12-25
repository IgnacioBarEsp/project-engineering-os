import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { countPatch, countText, parseDiff, stableText } from '../../src/gate-git.mjs';
import {
  isProduct, matchesScope, namesNoFolder, parseProposal, parseScenarios, readPolicy, reviewTests, sensitiveZone,
} from '../../src/gate.mjs';
import { packageRoot } from './helpers.mjs';

test('qué cuenta como perder pruebas', () => {
  const one = "test('a', () => expect(1).toBe(1));\n";
  const two = `${one}it("b", () => { assert.ok(true); });\n`;
  const review = (...files) => reviewTests(files.map(([before, after], index) => ({ after, before, file: `test/${index}.test.js` })))
    .map(({ arregla = 'aviso' }) => arregla);
  const reduced = ['persona'];
  assert.deepEqual(review([one, two]), [], 'añadir');
  assert.deepEqual(review([null, one]), [], 'archivo nuevo');
  assert.deepEqual(review([two, one]), reduced, 'quitar una');
  assert.deepEqual(review([one, null]), reduced, 'borrar el archivo');
  assert.deepEqual(review([one, "test('a', () => {});\n"]), reduced, 'vaciarla');
  assert.deepEqual(review([one, `// ${one}`]), reduced, 'comentarla');
  assert.deepEqual(review([one, one.replace('test(', 'test.skip(')]), reduced, 'saltarla');
  assert.deepEqual(review([two, two.replace('it(', 'it.only(')]), reduced, 'dejar solo una');
  assert.deepEqual(review([one, one.replace("'a'", "'c'")]), ['aviso'], 'renombrar');
  assert.deepEqual(review([two, null], [null, two]), [], 'mover a otro archivo');
  assert.deepEqual(review([one, null], [null, "test('a', () => {});\n"]), [...reduced], 'mover y vaciar');
  assert.deepEqual(review(['def test_suma():\n    assert 1\n', 'x = 1\n']), reduced, 'Python');
  assert.deepEqual(review(['export const ayuda = 1;\n', null]), [], 'un archivo auxiliar');
});

test('la huella no depende de tiempos, posiciones ni orden', () => {
  assert.equal(stableText('✖ suma (1.0072ms)'), '✖ suma');
  assert.equal(stableText('  × suma 5ms'), '× suma');
  assert.equal(stableText('not ok 3 - suma'), '- suma');
  assert.equal(stableText('src/a.ts(3,15): error TS2322: x'), 'src/a.ts: error TS2322: x');
  assert.equal(stableText('  3:5  error  x is not defined'), '  error  x is not defined');
  assert.notEqual(stableText('Error: expected 5 s got 7 s'), stableText('Error: expected 9 s got 1 s'));
});

test('las rutas de alcance se comparan como carpetas, sin expresiones regulares', () => {
  for (const [scope, file, expected] of [
    ['src/cart', 'src/cart/a/b.ts', true],
    ['src/cart/', 'src/cart/a.ts', true],
    ['src/cart/**', 'src/cartera/a.ts', false],
    ['src/*', 'src/a/b.ts', false],
    ['src/*/index.ts', 'src/a/index.ts', true],
    ['src/**/*.css', 'src/a/b/c.css', true],
    ['src/**/*.css', 'src/c.css', true],
    ['app/[id]/(shop)/page.tsx', 'app/[id]/(shop)/page.tsx', true],
    ['app/[id]/**', 'app/i/page.tsx', false],
    ['src/a.ts', 'src/abts', false],
    ['src/../lib/**', 'lib/a.ts', false],
    ['src/señal', 'src/sen\u0303al/a.ts', true],
  ]) assert.equal(matchesScope(scope, file), expected, `${scope} ~ ${file}`);
  const started = Date.now();
  assert.equal(matchesScope(`src/${'*a'.repeat(40)}b`, `src/${'a'.repeat(4000)}`), false);
  assert.ok(Date.now() - started < 1000, 'un patrón malicioso no debe colgar la comparación');
  for (const scope of ['**', '*', '*/**', '**/*.ts', '.', './', '/', '', 's*/**']) assert.equal(namesNoFolder(scope), true, scope);
  for (const scope of ['src', './src/', 'src/**/*.ts', 'src\\**', 'vite.config.*']) assert.equal(namesNoFolder(scope), false, scope);
});

test('qué cuenta como producto y qué toca zona sensible', () => {
  const [ACCESS, DATA, MONEY] = ['cómo entra la gente a tu web', 'los datos que guarda tu web', 'el dinero que pasa por tu web'];
  for (const file of ['src/a.ts', 'lib/x.css', 'index.html', 'docsite/a.ts', 'locales/es.json', '.github/workflows/ci.yml', 'src/latest/a.ts']) {
    assert.equal(isProduct(file), true, file);
  }
  for (const file of ['docs/a.html', 'src/a.test.ts', 'tests/a.ts', 'public/a.PNG', 'apps/web/package.json', 'pnpm-lock.yaml', '.prettierignore', '.pnp.cjs', '.pnp.loader.mjs', '.claude/rules/a.md', 'LICENSE']) {
    assert.equal(isProduct(file), false, file);
  }
  for (const [file, zone] of [
    ['src/context/AuthContext.tsx', ACCESS], ['src/hooks/useSession.ts', ACCESS], ['src/sesión/a.ts', ACCESS],
    ['middleware.ts', ACCESS], ['firestore.rules', DATA], ['db/init.sql', DATA], ['src/lib/stripe.ts', MONEY],
    ['src/pagos/a.ts', MONEY], ['src/author.ts', null], ['src/paginas/a.ts', null], ['src/controles/a.ts', null],
    ['src/lib/jwt.ts', ACCESS], ['src/tokens.ts', null], ['src/users/a.ts', null], ['src/precio.ts', null], ['src/reembolsos.ts', MONEY],
    ['src/contraseña.ts', ACCESS], ['.env.local', 'las claves de tu web'], ['.env', 'las claves de tu web'], ['.env.example', null], ['apps/web/.env.local.example', null], ['.env.sample', null],
    ['.env.template', null], ['src/components/tarjeta.tsx', null], ['src/login.css', null], ['src/locales/login.json', null],
  ]) assert.equal(sensitiveZone(file), zone, file);
});

test('el diff y el parche se leen sin confundir contenido con cabeceras', () => {
  const record = (mode, status) => `:100644 ${mode} 0000000 0000000 ${status}`;
  assert.deepEqual(parseDiff([
    record('100644', 'M'), 'src/a\nb :c.ts', record('100644', 'R090'), 'viejo.ts', 'nuevo.ts', record('160000', 'A'), 'sub', '',
  ].join('\0')), [
    { blob: '0000000', file: 'src/a\nb :c.ts', previous: null, repository: false, status: 'M' },
    { blob: '0000000', file: 'nuevo.ts', previous: 'viejo.ts', repository: false, status: 'R' },
    { blob: '0000000', file: 'sub', previous: null, repository: true, status: 'A' },
  ]);
  assert.deepEqual(parseDiff(''), []);
  assert.deepEqual([...countPatch([
    'diff --git a/x y.ts b/x y.ts', '--- a/x y.ts\t', '+++ b/x y.ts\t', '@@ -1 +1,2 @@', '--- viejo', '+++ nuevo', '+@@ -1 +1 @@',
    '\\ No newline at end of file', '@@ -9,3 +10 @@', '-a', '-b', '-c', '+d', '--- a/ido.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-z',
  ].join('\n'))], [['x y.ts', 5], ['ido.ts', 1]]);
  assert.equal(countText(''), 1);
  assert.equal(countText(`a\n${'b'.repeat(401)}\n`), 4);
});

test('la propuesta y la spec se leen con la forma que pide la semilla', () => {
  const { forbidden, ...proposal } = parseProposal([
    '# Carrito', '## Pedido', '- P1: «sumar»', '  - detalle', '* **P2** (descartado: no hace falta): «otro»', '## Alcance',
    '- `src/a/**`, `src/b.ts` y `src/c` — el Carrito', '- Fuera: `src/auth/**`', '```', '- `src/ejemplo`', '```', '# Fin', '- `src/no`',
  ].join('\n'));
  assert.deepEqual(forbidden, [{ line: '- Fuera: `src/auth/**`', path: 'src/auth/**' }]);
  assert.deepEqual(proposal, {
    requests: [
      { dropped: null, id: 'P1', text: 'P1: «sumar» detalle', words: 'sumar detalle' },
      { dropped: 'no hace falta', id: 'P2', text: 'P2 (descartado: no hace falta): «otro»', words: 'otro' },
    ],
    doubtful: [],
    scope: ['src/a/**', 'src/b.ts', 'src/c'],
    unread: [],
    unreadScope: [],
  });
  const scenarios = parseScenarios([
    '## ADDED Requirements', '### Requirement: x', '#### Scenario: uno (P1, P2)', '- **PRUEBA** `./test/a.test.ts` :: "suma"',
    '#### Scenario: dos (P3)', '- **WHEN** y', '### Requirement: z', '- **PRUEBA** manual: suelta',
    '## REMOVED Requirements', '#### Scenario: ido (P4)',
  ].join('\n'));
  assert.deepEqual(scenarios, [
    { body: 'uno (P1, P2) - **PRUEBA** `./test/a.test.ts` :: "suma"', proofs: [{ file: 'test/a.test.ts', title: 'suma' }], requests: ['P1', 'P2'], title: 'uno (P1, P2)' },
    { body: 'dos (P3) - **WHEN** y', proofs: [], requests: ['P3'], title: 'dos (P3)' },
  ]);
});

test('la política sembrada es válida y una mal escrita se rechaza', () => {
  const seed = readFileSync(path.join(packageRoot, 'blueprint/core/project-os/gate.json'), 'utf8');
  const defaults = { lineas: 80, minutos: 10, noSensible: [], rama: null, sensible: [] };
  assert.deepEqual(readPolicy(seed), { policy: { ...defaults, schemaVersion: '1.0.0' } });
  assert.deepEqual(readPolicy(undefined), { policy: defaults });
  for (const text of ['', '{"lineas":"80"}', '{"lineas":-1}', '{"lineas":1e999}', '{"sensible":"src"}', '{"sensible":["/"]}', '{"noSensible":"src"}', '{"noSensible":["**"]}', '{"noSensible":["*.ts"]}', '{"noSensible":[1]}', '{"linea":1}', '{"minutos":0}', '{"minutos":"5"}', '{"minutos":99999}', '{"rama":"a b"}']) {
    const { invalid, policy } = readPolicy(text);
    assert.ok(invalid, text);
    assert.deepEqual(policy, defaults, text);
  }
});

test('la semilla de OpenSpec pide las secciones que la compuerta lee', () => {
  const config = readFileSync(path.join(packageRoot, 'blueprint/core/openspec/config.yaml'), 'utf8');
  const guide = readFileSync(path.join(packageRoot, 'blueprint/core/AGENTS.md'), 'utf8');
  for (const text of [config, guide]) {
    const [example] = text.match(/No tocar: `[^`]+`/);
    assert.equal(parseProposal(`## Alcance\n- ${example}\n`).forbidden.length, 1);
  }
  for (const fragment of ['`## Pedido`', '`## Alcance`', '- **PRUEBA** `test/cart.test.js` :: ', '- **PRUEBA** manual: ', '(descartado: reason)', '(P1)']) {
    assert.ok(config.includes(fragment), fragment);
  }
});
