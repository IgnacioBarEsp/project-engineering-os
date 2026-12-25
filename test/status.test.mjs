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
    gate: (command) => {
      const [, args] = command.match(/node \.project-constructor\/project-os\.mjs (gate [^»]+)/);
      return spawnSync(process.execPath, [cli, ...args.split(' '), '--target', root], { encoding: 'utf8', env }).status;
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
  repo.git('checkout', '-qb', 'carrito');
  repo.change('carrito', { request: '- P1: «que sume»\n- P2: «que recuerde el carrito al volver»' });
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  const text = repo.status();
  assert.match(text, /^Cambio en vuelo: carrito/);
  assert.match(text, /- P1: «que sume»\n- P2: «que recuerde el carrito al volver»\n/);
  assert.match(text, /src\/cart\/\*\*/);
  assert.match(text, /P2 no tiene ningún escenario/);
  assert.match(text, /cita una prueba que no existe/);
  assert.match(lastLine(text), /^\/goal «node \.project-constructor\/project-os\.mjs gate --cambio carrito --run» sale con 0/);
  assert.match(lastLine(text), /sale 3.*5 rondas.*misma huella sale dos veces/);

  const data = JSON.parse(repo.status('--json'));
  assert.deepEqual(data.cambios, ['carrito']);
  assert.deepEqual(data.pedido, ['P1: «que sume»', 'P2: «que recuerde el carrito al volver»']);
  assert.equal(data.meta, lastLine(text));
});

function workOnMain({ remote }) {
  const repo = repository();
  const commit = () => {
    repo.git('add', '-A');
    repo.git('commit', '-qm', 'avance');
    if (remote) repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  };
  repo.write('package.json', '{"scripts":{"test":"node -e 0"}}\n');
  commit();
  repo.change('carrito', { request: '- P1: «que sume»\n- P2: «que NO pida login»' });
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  repo.write('test/cart.test.js', "test('suma dos productos', () => {});\n");
  commit();
  const text = repo.status();
  assert.match(text, /^Cambio abierto: carrito/);
  assert.match(text, /- P2: «que NO pida login»\nAlcance:\n- src\/cart\/\*\*\nFalta, según la compuerta:\n- carrito: P2 no tiene ningún escenario/);
  assert.match(lastLine(text), /Haz commit antes/);
  assert.equal(repo.gate(lastLine(text)), 1, 'a medias no termina');

  repo.change('carrito', { request: '- P1: «que sume»', scenarios: SCENARIO });
  commit();
  const done = repo.status();
  assert.match(done, /Nada a la vista\. Confírmalo con: node .* gate --base \w+ --cambio carrito --run\./);
  assert.equal(repo.gate(lastLine(done)), 0, 'terminado y con commit sale con 0');
}

test('en main sin remoto, un commit a medias no borra el pedido y /goal puede terminar', () => workOnMain({ remote: false }));

test('en main con origin/main al día, tampoco', () => workOnMain({ remote: true }));

test('un pedido partido en varias líneas llega entero y lo que no se ve no llega', () => {
  const repo = repository();
  repo.change('carrito', {
    request: '- P1: «que sume\r\n  y que avise\r\n  si falta stock»\r\n- P2: «que \u001b[31mre\u202Ecu\u200Berde\u{E0041}»\n- P3: «familia 👩🏽‍💻 y a\u200Db»',
  });
  assert.match(repo.status(), /- P1: «que sume y que avise si falta stock»\n- P2: «que \[31mrecuerde»\n- P3: «familia 👩🏽‍💻 y ab»\n/);
});

test('un nombre de carpeta raro no entra en ninguna orden', () => {
  const repo = repository();
  repo.git('checkout', '-qb', 'raro');
  repo.change('x$(calc);&calc', { request: '- P1: «que sume»' });
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  const text = repo.status();
  assert.match(text, /«que sume»/);
  assert.match(text, /renombra su carpeta/);
  assert.doesNotMatch(text, /\/goal|--cambio/);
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

  const plain = repository();
  plain.change('carrito', { request: 'Que recuerde el carrito.\n- P1: «que sume»' });
  assert.match(plain.status(), /con sus palabras:\n- P1: «que sume»\n- Que recuerde el carrito\.\n/, 'un pedido sin número también se muestra');
});

test('sin cambio abierto avisa si ya hay código que nadie declaró', () => {
  const repo = repository();
  repo.write('src/inventado.js', 'export const a = 1;\n'.repeat(200));
  assert.match(repo.status(), /200 líneas/);
});

test('con varios cambios abiertos muestra los que toca la rama', () => {
  const repo = repository();
  repo.change('carrito', { request: '- P1: «que sume»\n- P2: «que reste»' });
  repo.change('pagos', { request: '- P1: «que cobre»', scope: '- `src/pay/**`' });
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'cambios');
  repo.git('checkout', '-qb', 'trabajo');
  const untouched = repo.status();
  assert.match(untouched, /^Cambios abiertos: carrito, pagos .*puede ser el trabajo en curso/);
  assert.match(untouched, /carrito · P1: «que sume»\n- carrito · P2: «que reste»\n- pagos · P1: «que cobre»/);
  assert.doesNotMatch(untouched, /\/goal|No hay ningún cambio que cerrar/);

  repo.write('openspec/changes/pagos/tasks.md', '- [ ] cobrar\n');
  repo.write('src/pay/a.js', 'export const a = 1;\n');
  const one = repo.status();
  assert.match(one, /^Cambio en vuelo: pagos .*Siguen abiertos, sin trabajo en esta rama: carrito\./);
  assert.doesNotMatch(one, /que sume/);
  assert.match(lastLine(one), /gate --cambio pagos /);

  repo.write('openspec/changes/carrito/tasks.md', '- [ ] sumar\n');
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  const both = repo.status();
  assert.match(both, /^Cambios en vuelo: carrito, pagos/);
  assert.match(both, /carrito · P1: «que sume»[\s\S]*pagos · P1: «que cobre»/);
  assert.match(both, /carrito: P2 no tiene ningún escenario/);
  assert.match(lastLine(both), /^\/goal «node \S+ gate --cambio carrito --cierre --run» sale con 0 /);
});

test('con varios cambios sin código todavía dice qué les falta a todos', () => {
  const repo = repository();
  repo.git('checkout', '-qb', 'trabajo');
  repo.change('carrito', { request: '- P1: «que sume»\n- P2: «que reste»' });
  repo.change('pagos', { request: '- P1: «que cobre»', scenarios: '' });
  const text = repo.status();
  assert.match(text, /^Cambios en vuelo: carrito, pagos/);
  assert.match(text, /carrito: P2 no tiene ningún escenario/);
  assert.match(text, /pagos: P1 no tiene ningún escenario/);
  assert.equal(repo.gate(lastLine(text)), 1, 'sin código todavía no está terminado');
});

test('si no se pudo comparar lo dice, sin mandar una opción que status no tiene', () => {
  const repo = repository();
  repo.git('branch', '-m', 'main', 'trabajo');
  repo.git('branch', 'otra');
  repo.change('carrito');
  const text = repo.status('--sesion');
  assert.match(text, /^Cambio en vuelo: carrito[\s\S]*«que sume»\nAlcance:\n- src\/cart/);
  assert.match(text, /No pude comparar tu trabajo: No sé cuál es la rama principal/);
  assert.doesNotMatch(text, /--base <rama>/);
});

test('las decisiones llegan de la más nueva a la más vieja y los ejemplos comentados no', () => {
  const repo = repository();
  repo.change('carrito');
  repo.write('DECISIONES.md', '# Decisiones\r\n\r\nIntroducción.\r\n\r\n## Vigentes\r\n\r\n<!--\r\n- ejemplo\r\n-->\r\n- Postgres.\r\n- Pagos con Stripe,\r\n  porque ya hay cuenta.\r\n\r\n## Rechazadas\r\n\r\n1. Firebase: los datos se quedan en Postgres.\r\n');
  const text = repo.status();
  assert.match(text, /Decisiones y reglas vigentes, la más nueva primero:\n- Pagos con Stripe, porque ya hay cuenta\.\n- Postgres\.\n/);
  assert.match(text, /no lo propongas otra vez:\n- Firebase: los datos se quedan en Postgres\.\n/);
  assert.doesNotMatch(text, /ejemplo|no entiendo/);
});

test('las reglas de la persona salen siempre y son lo último que se recorta', () => {
  const rules = Array.from({ length: 9 }, (_, index) => `Regla ${index + 1}: los textos de esa pantalla siempre de usted, sin abreviar.`);
  const whole = (text) => rules.forEach((rule) => assert.ok(text.includes(`- ${rule}\n`), `${rule}\n${text}`));
  const file = `## Vigentes\n${rules.slice(0, 6).map((rule) => `- ${rule}\n`).join('')}\n## Rechazadas\n${rules.slice(6).map((rule) => `- ${rule}\n`).join('')}`;
  const repo = repository();
  repo.write('DECISIONES.md', file);
  whole(repo.status('--sesion')); // Sin ningún cambio abierto.

  const request = Array.from({ length: 30 }, (_, index) => `- P${index + 1}: «${'un pedido largo que no cabe '.repeat(8)}»`).join('\n');
  repo.change('carrito', { request });
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'en main');
  for (const args of [[], ['--sesion'], ['--json']]) {
    const text = repo.status(...args);
    if (args[0] === '--json') assert.equal(JSON.parse(text).vigentes.length, 6);
    else whole(text);
    assert.match(text, /y \d+ más: lee openspec\/changes\/carrito\/proposal\.md/);
  }
  repo.change('pagos');
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'dos cambios');
  repo.git('checkout', '-qb', 'otra');
  whole(repo.status('--sesion')); // Varios abiertos y ninguno en marcha.

  const plain = folder();
  plain.write('DECISIONES.md', file);
  whole(plain.status()); // Ni siquiera hay repositorio.
});

test('avisa si DECISIONES.md tiene algo que no entiende', () => {
  const repo = repository();
  repo.write('DECISIONES.md', '# Decisiones\n\n## Vigentes\n\nUsamos Postgres.\n- Stripe\n\n## Otras\n- Redis\n');
  assert.match(repo.status(), /- Stripe\nAVISO En DECISIONES\.md hay 2 línea\(s\) que no entiendo/);
  repo.write('DECISIONES.md', '# Decisiones\n\nUsamos Postgres.\nNo usamos Firebase.\n');
  assert.match(repo.status(), /hay 2 línea\(s\) que no entiendo/);
});

test('--sesion deja fuera lo que solo puede hacer la persona', () => {
  const repo = repository();
  repo.change('carrito');
  mkdirSync(path.join(repo.root, '.project-constructor'));
  assert.match(repo.status(), /El commit no se revisa[\s\S]*\n\/goal /);
  const text = repo.status('--sesion');
  assert.match(text, /«que sume»/);
  assert.doesNotMatch(text, /\/goal|El commit no se revisa|la persona puede/);
  const other = spawnSync(process.execPath, [cli, 'gate', '--sesion', '--target', repo.root], { encoding: 'utf8', env });
  assert.match(other.stderr, /CLI_SESSION_SCOPE/);
});

test('acorta antes de quitar, dice cuánto falta y manda a leer el archivo', () => {
  const repo = repository();
  const words = 'que el carrito recuerde lo elegido al volver';
  const many = (size, item) => Array.from({ length: size }, (_, index) => `- P${index + 1}: «${item(index + 1)}»`).join('\n');
  const scope = Array.from({ length: 40 }, (_, index) => `- \`src/pantalla-${index}/**\``).join('\n');
  repo.change('carrito', { request: many(14, (index) => `${words} ${index}`), scope });
  const text = repo.status();
  for (let index = 1; index <= 14; index += 1) assert.ok(text.includes(`«${words} ${index}»`), `P${index} llega entero`);
  assert.match(text, /Alcance:\n- src\/pantalla-0\/\*\*\n[\s\S]*- y \d+ más: lee openspec\/changes\/carrito\/proposal\.md completo antes de seguir\./);
  assert.match(lastLine(text), /^\/goal /);

  // Una lista larguísima de reglas no echa a los pedidos: pierde las más viejas.
  const decisions = Array.from({ length: 60 }, (_, index) => `- Decisión ${index + 1}, una línea larga que se repite para ocupar espacio.\n`).join('');
  repo.write('DECISIONES.md', `## Vigentes\n${decisions}`);
  const newest = String.raw`primero:\n- Decisión 60,[\s\S]*y \d+ más: lee DECISIONES\.md completo antes de seguir\.`;
  assert.match(repo.status('--sesion'), new RegExp(`- P10: [\\s\\S]*${newest}`));
  // Dos listas larguísimas se reparten el mismo espacio.
  repo.write('DECISIONES.md', `## Vigentes\n${decisions}\n## Rechazadas\n${decisions}`);
  assert.match(repo.status('--sesion'), new RegExp(`- P8: [\\s\\S]*${newest}[\\s\\S]*${newest.replace('primero:', '')}`));
  repo.write('DECISIONES.md', '## Vigentes\n');

  // Cada pedido largo se corta por el medio: el final suele traer el límite.
  repo.change('carrito', { request: many(12, (index) => `sección ${index} ${'con un texto largo '.repeat(12)}y NO toques el ${index}`) });
  const long = repo.status();
  for (let index = 1; index <= 12; index += 1) assert.match(long, new RegExp(`P${index}: «sección ${index} .*….*NO toques el ${index}»`));
  assert.match(long, /Hay texto cortado: lee openspec\/changes\/carrito\/proposal\.md completo antes de seguir\./);
  assert.ok(Buffer.byteLength(long) > 1900, `usa el espacio libre: ${Buffer.byteLength(long)}`);

  repo.change('carrito', { request: many(70, () => '🛒ñ'.repeat(400)) });
  const huge = repo.status();
  const shown = huge.match(/^- P\d+: /gm).length;
  assert.ok(huge.includes(`y ${70 - shown} más: lee openspec/changes/carrito/proposal.md completo antes de seguir.`), huge);
  assert.match(lastLine(huge), /^\/goal /);
  assert.equal(JSON.parse(repo.status('--json')).command, 'status');

  // El peor caso: todo es largo y cada letra ocupa cuatro bytes. `status` comprueba el tope.
  const wide = '🛒'.repeat(400);
  repo.change('x'.repeat(64), { request: `- P1: «${wide}»`, scope: `- \`src/${wide}/**\`` });
  rmSync(path.join(repo.root, 'openspec/changes/carrito'), { recursive: true });
  repo.write('DECISIONES.md', `## Vigentes\n- ${wide}\n\n## Rechazadas\n- ${wide}\n`);
  repo.status();
  repo.status('--json');
});
