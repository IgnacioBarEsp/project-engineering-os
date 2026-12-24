import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project-os.mjs');
const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-status-'));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

const SCENARIO = '#### Scenario: suma (P1)\n- **WHEN** hay dos productos\n- **THEN** muestra el total\n- **PRUEBA** `test/cart.test.js` :: suma dos productos\n';

function folder() {
  const root = mkdtempSync(path.join(workspace, 'p-'));
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  return {
    change: (id, { request = '- P1: «que sume»', scope = '- `src/cart/**`', scenarios = SCENARIO } = {}) => {
      write(`openspec/changes/${id}/proposal.md`, `## Why\nx\n\n## Pedido\n${request}\n\n## Alcance\n${scope}\n\n## What Changes\n- x\n`);
      write(`openspec/changes/${id}/specs/cart/spec.md`, `## ADDED Requirements\n\n### Requirement: Suma\nThe system SHALL sum.\n\n${scenarios}`);
    },
    git: (...args) => {
      const result = spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd: root, encoding: 'utf8', env });
      assert.equal(result.status, 0, result.stderr);
    },
    root,
    status: (...args) => {
      const result = spawnSync(process.execPath, [cli, 'status', '--target', root, ...args], { encoding: 'utf8', env });
      assert.equal(result.status, 0, `status siempre sale con 0: ${result.stderr}`);
      assert.equal(result.stderr, '');
      assert.ok(Buffer.byteLength(result.stdout) <= 2048, `${Buffer.byteLength(result.stdout)} bytes`);
      return result.stdout;
    },
    write,
  };
}

function repository() {
  const repo = folder();
  repo.git('init', '-q', '-b', 'main');
  repo.write('README.md', '# web\n');
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'web');
  return repo;
}

const lastLine = (text) => text.trimEnd().split('\n').at(-1);

test('con un cambio abierto dice pedido, alcance, qué falta y termina en /goal', () => {
  const repo = repository();
  repo.change('carrito', { request: '- P1: «que sume»\n- P2: «que recuerde el carrito al volver»' });
  const text = repo.status();
  assert.match(text, /^Cambio en vuelo: carrito/);
  assert.match(text, /- P1: «que sume»\n- P2: «que recuerde el carrito al volver»\n/);
  assert.match(text, /src\/cart\/\*\*/);
  assert.match(text, /P2 no tiene ningún escenario/);
  assert.match(text, /cita una prueba que no existe/);
  assert.match(lastLine(text), /^\/goal .*gate --cierre --cambio carrito --run» sale con 0/);
  assert.match(lastLine(text), /sale 3.*5 rondas.*misma huella sale dos veces/);

  const data = JSON.parse(repo.status('--json'));
  assert.deepEqual(data.cambios, ['carrito']);
  assert.deepEqual(data.pedido, ['P1: «que sume»', 'P2: «que recuerde el carrito al volver»']);
  assert.equal(data.meta, lastLine(text));
});

test('un pedido partido en varias líneas llega entero y un caracter de control no', () => {
  const repo = repository();
  repo.change('carrito', { request: '- P1: «que sume\r\n  y que avise\r\n  si falta stock»\r\n- P2: «que \u001b[31mrecuerde»' });
  assert.match(repo.status(), /- P1: «que sume y que avise si falta stock»\n- P2: «que \[31mrecuerde»\n/);
});

test('sin faltas a la vista no afirma que está terminado', () => {
  const repo = repository();
  repo.change('carrito');
  repo.write('test/cart.test.js', "test('suma dos productos', () => {});\n");
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  assert.match(repo.status(), /nada que se vea sin correr las pruebas/);
});

test('sin repositorio, sin cambio o con archivos rotos lo dice y sale con 0', () => {
  assert.match(folder().status(), /No puedo leer un repositorio de Git/);

  const empty = repository();
  empty.write('DECISIONES.md', '# Decisiones\n');
  const none = empty.status();
  assert.match(none, /^No hay ningún cambio abierto\. .*80 líneas.*new change/);
  assert.ok(none.trimEnd().split('\n').length <= 2, none);
  assert.doesNotMatch(none, /\/goal/);

  const broken = repository();
  mkdirSync(path.join(broken.root, 'openspec/changes/carrito/proposal.md'), { recursive: true });
  assert.match(broken.status(), /carrito.*\n[\s\S]*no puedo leer.*proposal\.md/i);

  const silent = repository();
  silent.write('openspec/changes/carrito/proposal.md', '## Why\nx\n');
  assert.match(silent.status(), /«## Pedido».*pregunta a la persona/);
  assert.match(silent.status(), /DECISIONES\.md no existe/);
});

test('sin cambio abierto avisa si ya hay código que nadie declaró', () => {
  const repo = repository();
  repo.write('src/inventado.js', 'export const a = 1;\n'.repeat(200));
  assert.match(repo.status(), /200 líneas que ningún cambio cubre/);
});

test('con varios cambios abiertos muestra los que toca la rama', () => {
  const repo = repository();
  repo.change('carrito');
  repo.change('pagos', { request: '- P1: «que cobre»', scope: '- `src/pay/**`' });
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'cambios');
  const untouched = repo.status();
  assert.match(untouched, /^Sin archivar, pero la compuerta no ve trabajo de esta rama ahí: carrito, pagos /);
  assert.match(untouched, /carrito · P1: «que sume»[\s\S]*pagos · P1: «que cobre»/);
  assert.doesNotMatch(untouched, /\/goal|No hay ningún cambio que cerrar/);

  repo.write('openspec/changes/pagos/tasks.md', '- [ ] cobrar\n');
  repo.write('src/pay/a.js', 'export const a = 1;\n');
  const one = repo.status();
  assert.match(one, /^Cambio en vuelo: pagos .*Siguen abiertos, sin trabajo en esta rama: carrito\./);
  assert.doesNotMatch(one, /que sume/);
  assert.match(lastLine(one), /--cambio pagos /);

  repo.write('openspec/changes/carrito/tasks.md', '- [ ] sumar\n');
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  const both = repo.status();
  assert.match(both, /^Cambios en vuelo: carrito, pagos/);
  assert.match(both, /carrito · P1: «que sume»[\s\S]*pagos · P1: «que cobre»/);
  assert.match(lastLine(both), /gate --cierre --run»/);
});

test('un cambio viejo sin archivar no se presenta como el trabajo en curso', () => {
  const repo = repository();
  repo.change('viejo', { request: '- P1: «que sume»\n- P2: «que reste»' });
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'viejo');
  const text = repo.status();
  assert.match(text, /^Sin archivar, pero la compuerta no ve trabajo de esta rama ahí: viejo /);
  assert.match(text, /- P1: «que sume»\n- P2: «que reste»/);
  assert.doesNotMatch(text, /en vuelo|\/goal/);
});

test('si la compuerta no puede comparar, dice por qué y muestra igual el pedido', () => {
  const repo = repository();
  repo.git('branch', '-m', 'main', 'trabajo');
  repo.git('branch', 'otra');
  repo.change('carrito');
  const text = repo.status();
  assert.match(text, /«que sume»/);
  assert.match(text, /No sé cuál es la rama principal/);
});

test('las decisiones llegan y los ejemplos comentados no', () => {
  const repo = repository();
  repo.change('carrito');
  repo.write('DECISIONES.md', '# Decisiones\r\n\r\n## Vigentes\r\n\r\n<!--\r\n- ejemplo\r\n-->\r\n- Pagos con Stripe,\r\n  porque ya hay cuenta.\r\n\r\n## Rechazadas\r\n\r\n- Firebase: los datos se quedan en Postgres.\r\n');
  const text = repo.status();
  assert.match(text, /Decisiones vigentes:\n- Pagos con Stripe, porque ya hay cuenta\.\n/);
  assert.match(text, /no lo propongas otra vez:\n- Firebase: los datos se quedan en Postgres\.\n/);
  assert.doesNotMatch(text, /ejemplo/);
});

test('nunca pasa de 2 KB, recorta antes lo demás que el pedido y dice cuánto dejó fuera', () => {
  const repo = repository();
  const words = 'que el carrito recuerde lo elegido al volver';
  repo.change('carrito', { request: Array.from({ length: 14 }, (_, index) => `- P${index + 1}: «${words} ${index + 1}»`).join('\n') });
  repo.write('DECISIONES.md', `## Vigentes\n${'- Una decisión larga que se repite para ocupar mucho espacio en el texto.\n'.repeat(60)}`);
  const text = repo.status();
  for (let index = 1; index <= 14; index += 1) assert.ok(text.includes(`«${words} ${index}»`), `P${index} llega entero`);
  assert.match(text, /y 5\d más en DECISIONES\.md/);
  assert.match(lastLine(text), /^\/goal /);

  repo.change('carrito', { request: Array.from({ length: 70 }, (_, index) => `- P${index + 1}: «${'🛒ñ'.repeat(400)}»`).join('\n') });
  assert.match(repo.status(), /y \d+ más en openspec\/changes\/carrito\/proposal\.md/);
  assert.match(lastLine(repo.status()), /^\/goal /);
  assert.equal(JSON.parse(repo.status('--json')).command, 'status');
});
