import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { statusText } from '../blueprint/core/project-constructor/status-text.mjs';

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project-os.mjs');
const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-status-'));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

const SCENARIO = '#### Scenario: suma (P1)\n- **WHEN** hay dos productos\n- **THEN** muestra el total\n- **PRUEBA** `test/cart.test.js` :: suma dos productos\n';
const TEST = "test('suma dos productos', () => { assert.equal(1 + 1, 2); });\n";

function folder() {
  const root = mkdtempSync(path.join(workspace, 'p-'));
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  const repo = {
    change: (id, { request = '- P1: «que sume»', scope = '- `src/cart/**`', scenarios = SCENARIO } = {}) => {
      write(`openspec/changes/${id}/proposal.md`, `## Why\nx\n\n## Pedido\n${request}\n\n## Alcance\n${scope}\n\n## What Changes\n- x\n`);
      write(`openspec/changes/${id}/specs/cart/spec.md`, `## ADDED Requirements\n\n### Requirement: Suma\nThe system SHALL sum.\n\n${scenarios}`);
    },
    commit: () => {
      repo.git('add', '-A');
      repo.git('commit', '-qm', 'avance');
    },
    // Corre lo que nombra la línea /goal, tal cual.
    gate: (command) => {
      const [, args] = command.match(/node \.project-constructor\/project-os\.mjs (gate [^»]+)/);
      const { status, stderr, stdout } = spawnSync(process.execPath, [cli, ...args.split(' '), '--target', root], { encoding: 'utf8', env });
      return { out: `${stdout}${stderr}`, status };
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
  return repo;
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
  assert.match(text, /Falta:\n- carrito: P2 no tiene ningún escenario/);
  assert.match(text, /cita una prueba que no existe/);
  assert.match(lastLine(text), /^\/goal «node \.project-constructor\/project-os\.mjs gate --cambio carrito --run» sale con 0 o con 3, /);
  assert.match(lastLine(text), /Máximo 5 rondas\./);
  assert.doesNotMatch(text, /Haz commit antes/, 'en su rama la compuerta también ve lo que no tiene commit');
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
  repo.write('test/cart.test.js', TEST);
  commit();
  const text = repo.status();
  assert.match(text, /^Cambio abierto: carrito/);
  assert.match(text, /- P2: «que NO pida login»\nAlcance:\n- `src\/cart\/\*\*`\nFalta:\n- carrito: P2 no tiene ningún escenario/);
  assert.match(lastLine(text), /su salida se ve aquí\. Haz commit antes: solo mira lo que ya lo tiene\./);
  assert.equal(repo.gate(lastLine(text)).status, 1, 'a medias no termina');

  repo.change('carrito', { request: '- P1: «que sume»', scenarios: SCENARIO });
  commit();
  const done = repo.status();
  assert.match(done, /Nada a la vista\. Confírmalo con: node .* gate --base \w+ --cambio carrito --run\. Haz commit antes/);
  return repo.gate(lastLine(done)).status;
}

test('en main sin remoto, un commit a medias no borra el pedido y /goal puede terminar', () => assert.equal(workOnMain({ remote: false }), 0));

test('en main con origin/main al día, tampoco', () => assert.equal(workOnMain({ remote: true }), 0));

test('un cambio que llegó en el primer commit también se compara desde antes de su código', () => {
  const repo = folder();
  repo.git('init', '-q', '-b', 'main');
  repo.write('package.json', '{"scripts":{"test":"node -e 0"}}\n');
  repo.change('carrito');
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'todo junto');
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  repo.write('test/cart.test.js', TEST);
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'código');
  assert.match(lastLine(repo.status()), /gate --base \w+ --cambio carrito --run»/);
  assert.equal(repo.gate(lastLine(repo.status())).status, 0);
});

const MANUAL = '#### Scenario: se ve bien (P1)\n- **WHEN** abre en el móvil\n- **THEN** se lee\n- **PRUEBA** manual: abrir el carrito en un teléfono\n';

// Una rama con el trabajo hecho y con commit, sobre un proyecto con pruebas.
function finished(options) {
  const repo = repository();
  repo.write('package.json', '{"scripts":{"test":"node -e 0"}}\n');
  repo.commit();
  repo.git('checkout', '-qb', 'carrito');
  repo.change('carrito', options);
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  repo.write('test/cart.test.js', TEST);
  repo.commit();
  return repo;
}

test('/goal termina con 0, y entonces nombra qué mirar y qué tareas quedan', () => {
  const repo = finished({ scenarios: MANUAL });
  repo.write('openspec/changes/carrito/tasks.md', '- [x] sumar\n- [ ] 1.2 textos del botón\n  - [ ] 1.3 revisar en móvil\n');
  const text = repo.status();
  assert.match(text, /Falta:\n- Falta que lo mire la persona: .*«se ve bien \(P1\)».*abrir el carrito en un teléfono\.?\n- 2 tarea\(s\) sin marcar en openspec\/changes\/carrito\/tasks\.md\. La siguiente: 1\.2 textos del botón\n/);
  assert.doesNotMatch(text, /Nada a la vista/);
  assert.match(lastLine(text), /sale con 0 o con 3, .*Al final, dime qué me toca mirar o decidir\.$/);
  assert.equal(repo.gate(lastLine(text)).status, 0);
});

test('/goal sigue con 1, que es lo que arregla el agente', () => {
  const repo = finished({ request: '- P1: «que sume»\n- P2: «que reste»' });
  const goal = lastLine(repo.status());
  assert.match(goal, /Con 1, corrige y repite;/);
  const { out, status } = repo.gate(goal);
  assert.equal(status, 1);
  assert.match(out, /P2 no tiene ningún escenario/);
});

test('/goal se detiene con 2 y dice por qué', () => {
  const repo = finished();
  const goal = lastLine(repo.status());
  assert.match(goal, /con 2, para\./);
  repo.git('mv', 'openspec/changes/carrito', 'openspec/changes/cesta');
  const { out, status } = repo.gate(goal);
  assert.equal(status, 2);
  assert.match(out, /No encuentro el cambio «carrito»/);
});

test('/goal termina con 3 si la persona cambió de idea, y muestra el antes y el después', () => {
  const repo = finished();
  const goal = lastLine(repo.status());
  assert.match(goal, /sale con 0 o con 3, .*dime qué me toca mirar o decidir\./);
  repo.change('carrito', { request: '- P1: «que reste»' });
  repo.commit(); // Su commit no lo decide: lo hizo el agente.
  const { out, status } = repo.gate(goal);
  assert.equal(status, 3);
  const change = /decía P1: «que sume» y ahora dice P1: «que reste»/;
  assert.match(out, change);
  assert.match(repo.status('--sesion'), new RegExp(`Falta:\\n- Decide la persona: .*${change.source}`));
});

test('una ruta prohibida que cambió se la muestra a la persona, y /goal se detiene con 3', () => {
  const repo = finished({ scope: '- `src/**`\n- No tocar: `src/legado/**`' });
  assert.match(repo.status(), /Falta:\n- Nada a la vista/);
  repo.write('src/legado/pagina.js', 'export const a = 1;\n');
  repo.commit();
  const text = repo.status();
  assert.match(text, /Falta:\n- Decide la persona: «carrito» dice que esto no se toca, y cambió: src\/legado\/pagina\.js\. La línea: - No tocar: `src\/legado\/\*\*` → ¿lo pediste tú\?/);
  assert.equal(repo.gate(lastLine(text)).status, 3);
});

test('dice lo que la compuerta deja pasar pero la persona tiene que mirar', () => {
  const repo = finished({ scope: '- `src/cart/**`\n- `src/pagos/**`' });
  repo.write('src/pagos/cobro.js', 'export const a = 1;\n');
  repo.write('test/cart.test.js', "test('suma dos productos', () => {});\n");
  const text = repo.status();
  assert.match(text, /- Falta que lo mire la persona: el alcance de «carrito» incluye src\/pagos\/cobro\.js/);
  assert.match(text, /- Falta que lo mire la persona: .*no veo ninguna comprobación/);
  assert.doesNotMatch(text, /Nada a la vista|PARA LA PERSONA/);
});

test('dice que la rama principal tiene un pedido que aquí falta', () => {
  const repo = repository();
  repo.change('carrito');
  repo.commit();
  repo.git('checkout', '-qb', 'carrito');
  repo.write('src/cart/a.js', 'export const a = 1;\n');
  repo.commit();
  repo.git('checkout', '-q', 'main');
  repo.change('carrito', { request: '- P1: «que sume»\n- P2: «que avise»' });
  repo.commit();
  repo.git('checkout', '-q', 'carrito');
  repo.write('openspec/changes/carrito/tasks.md', '- [x] sumar\n');
  assert.match(repo.status(), /- main tiene un pedido de «carrito» que tu rama no tiene: P2: «que avise» → trae main a tu rama/);
});

test('avisa si PEOS está en una subcarpeta que la compuerta no lee', () => {
  const repo = repository();
  repo.write('web/openspec/config.yaml', '');
  assert.match(repo.status('--target', path.join(repo.root, 'web')), /\nAVISO PEOS está en web\/, dentro de un repositorio mayor/);
});

test('el pedido llega con los renglones de la persona y lo que no se ve no llega', () => {
  const repo = repository();
  repo.change('carrito', {
    request: '- P1: «que sume\r\n  y que avise\r\n  si falta stock»\r\n- P2: «que \u001b[31mre\u202Ecu\u200Berde\u{E0041}\u{E0100}\uFE0F\u3164\uFFF9»\n- P3: «familia 👩🏽‍💻 ❤️ y a\u200Db»',
  });
  assert.match(repo.status(), /- P1: «que sume\n {2}y que avise\n {2}si falta stock»\n- P2: «que {2}\[31mrecuerde»\n- P3: «familia 👩🏽‍💻 ❤️ y ab»\n/u);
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
  const outside = folder();
  outside.change('carrito');
  assert.match(outside.status(), /No puedo leer un repositorio de Git[\s\S]*«que sume»/);

  const empty = repository();
  empty.write('DECISIONES.md', '# Decisiones\n');
  const none = empty.status();
  assert.equal(none, 'No hay ningún cambio abierto.\n');

  const broken = repository();
  mkdirSync(path.join(broken.root, 'openspec/changes/carrito/proposal.md'), { recursive: true });
  assert.match(broken.status(), /carrito.*\n[\s\S]*No puedo leer openspec\/changes\/carrito\/proposal\.md \(EISDIR\)/);

  const silent = repository();
  silent.write('openspec/changes/carrito/proposal.md', '## Why\nx\n');
  assert.match(silent.status(), /«## Pedido».*pregunta a la persona/);
  assert.match(silent.status(), /DECISIONES\.md no existe/);

  const plain = repository();
  plain.change('carrito', { request: 'Que recuerde el carrito.\n- P1: «que sume»' });
  assert.match(plain.status(), /con sus palabras:\nQue recuerde el carrito\.\n- P1: «que sume»\n/, 'un pedido sin número también se muestra');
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
  assert.match(untouched, /con sus palabras:\ncarrito:\n- P1: «que sume»\n- P2: «que reste»\npagos:\n- P1: «que cobre»\nAlcance:\ncarrito:\n/);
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
  assert.match(both, /carrito:\n- P1: «que sume»[\s\S]*pagos:\n- P1: «que cobre»/);
  assert.match(both, /carrito: P2 no tiene ningún escenario/);
  assert.match(lastLine(both), /^\/goal «node \S+ gate --cambio carrito --cierre --run» sale con 0 o con 3,/);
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
  assert.equal(repo.gate(lastLine(text)).status, 1, 'sin código todavía no está terminado');
});

test('si no se pudo comparar lo dice, sin mandar una opción que status no tiene', () => {
  const repo = repository();
  repo.git('branch', '-m', 'main', 'trabajo');
  repo.git('branch', 'otra');
  repo.change('carrito');
  const text = repo.status('--sesion');
  assert.match(text, /^Cambio en vuelo: carrito[\s\S]*«que sume»\nAlcance:\n- `src\/cart/);
  assert.match(text, /No pude comparar tu trabajo: No sé cuál es la rama principal/);
  assert.doesNotMatch(text, /--base <rama>/);
});

// Lo que la persona escribió llega igual: ni se ordena ni se clasifica, porque ahí se pierden o se invierten reglas.
const DECISIONS = `- Antes de todo: nada de telemetría.

## Vigentes

- Se puede tocar:
  - \`src/cart\`
- No tocar nunca:
  - \`src/pagos\`

    porque lo lleva otra persona
  * \`migrations\`

### Textos

1. Siempre de usted.
2) Sin abreviar.

Nunca en rojo:

- precios
- \`\`\`css
  # no es un título
  color: red;
  \`\`\`

Usamos Postgres.

## Rechazadas

* Redis, <!-- caro --> por ahora.
`;
const withoutGaps = (text) => text.replaceAll('<!-- caro -->', '').replace(/\n+/g, '\n');

test('las decisiones llegan tal como están escritas', () => {
  const repo = repository();
  for (const text of [DECISIONS, `\uFEFF# Decisiones\n\n<!--\n- ejemplo\n-->\n${DECISIONS}`.replaceAll('\n', '\r\n')]) {
    repo.write('DECISIONES.md', text);
    const shown = repo.status();
    assert.ok(shown.includes(`No propongas otra vez lo rechazado:\n${withoutGaps(DECISIONS)}`), shown);
    assert.doesNotMatch(shown, /ejemplo|# Decisiones/);
  }
  // Un título suelto puede ser la regla, y un comentario sin cerrar no se traga lo que sigue.
  repo.write('DECISIONES.md', '# Decisiones\n\n## Vigentes\n\n### Pagos no se toca\n\n## Rechazadas\n\n<!-- - ejemplo\n- Redis\n');
  assert.match(repo.status(), /rechazado:\n## Vigentes\n### Pagos no se toca\n## Rechazadas\n<!-- - ejemplo\n- Redis\n$/);
  repo.write('DECISIONES.md', '## Vigentes\n```\n- Redis\n<!-- sin cerrar el código -->');
  assert.match(repo.status(), /```\n- Redis\n/);
});

test('el pedido y el alcance llegan con sus límites, sus notas y su código', () => {
  const repo = repository();
  const request = 'Para la feria:\n\n- P1: «que exporte así»\n\n```csv\n# nombre,precio\n<!-- fijo -->\n```\n\n### Después\n- P2: «que sume»';
  const scope = '- `src/cart/**` salvo `src/cart/precios.csv`\n- Fuera: `src/pagos/**`, lo lleva mi hermano\n\n### Tampoco\n\nEl menú.';
  repo.change('carrito', { request, scope });
  assert.ok(repo.status().includes(`con sus palabras:\n${withoutGaps(request)}\nAlcance:\n${withoutGaps(scope)}\nFalta:\n`), repo.status());

  // Si no caben todas las rutas, ceden antes que los límites.
  const routes = Array.from({ length: 90 }, (_, index) => `- \`src/pantalla-${index}/**\``).join('\n');
  repo.change('carrito', { scope: `${routes}\n${scope}` });
  const long = repo.status();
  assert.match(long, /- `src\/pantalla-0\/\*\*`\n[\s\S]*salvo `src\/cart\/precios\.csv`\n- Fuera: `src\/pagos\/\*\*`, lo lleva mi hermano\n### Tampoco\nEl menú\.\n- y \d+ más/);
});

test('lo que no cabe se quita por bloques enteros, con su título, y se dice', () => {
  const repo = repository();
  const blocks = Array.from({ length: 80 }, (_, order) => order + 10).map((index) => (
    index % 2 ? `- Se puede tocar ${index}:\n  - src/libre-${index}\n  - src/otros-${index}` : `- No tocar nunca ${index}:\n  - src/pagos-${index}\n  - src/datos-${index}`
  ));
  repo.write('DECISIONES.md', `## Vigentes\n${blocks.join('\n')}\n\nNunca en rojo:\n${'- una pantalla con un nombre largo\n'.repeat(3)}`);
  const text = repo.status();
  const kept = blocks.filter((block) => text.includes(`${block}\n`));
  assert.ok(kept.length > 5);
  const [, body, hidden] = text.match(/## Vigentes\n([\s\S]*)Nunca en rojo:\n(?:- una pantalla.*\n){3}- y (\d+) más: lee DECISIONES\.md completo antes de seguir\.\n/);
  assert.equal(body, `${kept.join('\n')}\n`, 'ninguna sublista a medias');
  assert.deepEqual(kept, blocks.slice(-kept.length), 'quedan las más nuevas');
  assert.equal(kept.length + Number(hidden), 80);

  // Un bloque que no cabe entero deja su primera línea y dice cuánto falta.
  repo.write('DECISIONES.md', `## Vigentes\n- No tocar nunca:\n${'  - src/una/ruta/bastante/larga\n'.repeat(90)}- Redis\n`);
  assert.match(repo.status(), /- No tocar nunca:\n {2}\(… y 90 líneas más\)\n- Redis\n- Hay texto cortado: lee DECISIONES\.md completo/);

  // Da igual cómo separe la persona sus reglas: cada una es un bloque, y conserva la línea que las presenta.
  for (const [before, between] of [['- ', '\n'], ['1. ', '\n'], ['', '\n\n']]) {
    const rules = Array.from({ length: 90 }, (_, index) => `${before}Regla ${index + 1} con un texto que ocupa lo suyo.`);
    repo.write('DECISIONES.md', `## Vigentes\n${before ? 'No tocar nunca, aunque lo pida otra persona del equipo:\n\n' : ''}${rules.join(between)}\n`);
    const shown = repo.status();
    assert.match(shown, before ? /\n## Vigentes\nNo tocar nunca, aunque .* del equipo:\n(?:- |1\. )Regla [4-8]\d / : /\n## Vigentes\nRegla [4-8]\d /);
    assert.match(shown, /Regla 90 con un texto que ocupa lo suyo\.\n- y \d+ más: lee DECISIONES/);
  }

  // Resumir un bloque corto no ahorra casi nada: o cabe entero o no sale.
  for (let length = 1500; length < 2000; length += 10) {
    repo.write('DECISIONES.md', `## Vigentes\n- ${'y'.repeat(2000)}\n- No tocar nunca lo que lleva mi hermano:\n  - src/una/ruta/bastante/larga/de/pagos\n  - src/otra/ruta/bastante/larga/de/datos\n- ${'x'.repeat(length)}\n`);
    const shown = statusText(repo.root, { estado: 'x' });
    assert.ok(Buffer.byteLength(shown) <= 2048);
    assert.doesNotMatch(shown, /líneas más/);
  }

  // De cada pedido se ve al menos el principio antes que ninguno entero.
  const detail = '  - con un detalle que también importa bastante\n'.repeat(9);
  repo.change('carrito', { request: Array.from({ length: 11 }, (_, index) => `- P${index + 1}: «pedido ${index + 1}»\n${index === 4 ? '  - corto\n  - y claro\n' : detail}`).join('') });
  const requests = repo.status('--sesion');
  for (let index = 1; index <= 11; index += 1) assert.ok(requests.includes(`- P${index}: «pedido ${index}»\n`), requests);
  assert.match(requests, /- P5: «pedido 5»\n {2}- corto\n {2}- y claro\n/);
  assert.match(requests, /- P11: «pedido 11»\n {2}\(… y 9 líneas más\)\n- Hay texto cortado: lee openspec/);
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
  for (const args of [[], ['--sesion']]) {
    const text = repo.status(...args);
    whole(text);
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

test('--sesion deja fuera lo que solo puede hacer la persona', () => {
  const repo = repository();
  repo.change('carrito');
  repo.write('.githooks/pre-commit', '');
  assert.match(repo.status(), /El commit no se revisa[\s\S]*\n\/goal /);
  const text = repo.status('--sesion');
  assert.match(text, /«que sume»/);
  assert.doesNotMatch(text, /\/goal|la persona puede/);
  assert.match(text, /\nAVISO El commit no se revisa en esta copia\..* hooks\n/, 'el agente lo dice mientras falte');
  for (const [error, ...args] of [['CLI_SESSION_SCOPE', 'gate', '--sesion'], ['CLI_JSON_SCOPE', 'status', '--json'], ['CLI_JSON_SCOPE', 'hooks', '--json']]) {
    assert.match(spawnSync(process.execPath, [cli, ...args, '--target', repo.root], { encoding: 'utf8', env }).stderr, new RegExp(error));
  }
});

test('acorta antes de quitar, dice cuánto falta y manda a leer el archivo', () => {
  const repo = repository();
  const words = 'que el carrito recuerde lo elegido al volver';
  const many = (size, item) => Array.from({ length: size }, (_, index) => `- P${index + 1}: «${item(index + 1)}»`).join('\n');
  const scope = Array.from({ length: 40 }, (_, index) => `- \`src/pantalla-${index}/**\``).join('\n');
  repo.change('carrito', { request: many(14, (index) => `${words} ${index}`), scope });
  const text = repo.status();
  for (let index = 1; index <= 14; index += 1) assert.ok(text.includes(`«${words} ${index}»`), `P${index} llega entero`);
  assert.match(text, /Alcance:\n- `src\/pantalla-0\/\*\*`\n[\s\S]*- y \d+ más: lee openspec\/changes\/carrito\/proposal\.md completo antes de seguir\./);
  assert.match(lastLine(text), /^\/goal /);

  // Una lista larguísima de reglas no echa a los pedidos: pierde las más viejas.
  const decisions = Array.from({ length: 60 }, (_, index) => `- Decisión ${index + 1}, una línea larga que se repite para ocupar espacio.\n`).join('');
  repo.write('DECISIONES.md', `## Vigentes\n${decisions}`);
  const newest = String.raw`- Decisión 60,.*\n[\s\S]*y \d+ más: lee DECISIONES\.md completo antes de seguir\.`;
  assert.match(repo.status('--sesion'), new RegExp(`- P10: [\\s\\S]*${newest}`));
  // Dos listas larguísimas se reparten el mismo espacio.
  repo.write('DECISIONES.md', `## Vigentes\n${decisions}\n## Rechazadas\n${decisions}`);
  assert.match(repo.status('--sesion'), /- P8: [\s\S]*## Vigentes\n[\s\S]*- Decisión 60,[\s\S]*## Rechazadas\n[\s\S]*- Decisión 60,.*\n- y \d+ más: lee DECISIONES\.md completo/);
  repo.write('DECISIONES.md', '# Decisiones\n');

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

  // El peor caso: todo es largo y cada letra ocupa cuatro bytes. `status` comprueba el tope.
  const wide = '🛒'.repeat(400);
  repo.change('x'.repeat(64), { request: `- P1: «${wide}»`, scope: `- \`src/${wide}/**\`` });
  rmSync(path.join(repo.root, 'openspec/changes/carrito'), { recursive: true });
  for (const letters of [300, 400]) {
    repo.write('DECISIONES.md', `## Vigentes\n- ${'🛒'.repeat(letters)}\n\n## Rechazadas\n- ${'🛒'.repeat(letters)}\n`);
    repo.status();
  }
});

const archived = (repo, name, text, time) => {
  repo.write(`openspec/changes/archive/${name}/proposal.md`, text);
  if (time) utimesSync(path.join(repo.root, `openspec/changes/archive/${name}/proposal.md`), time, time);
};

test('contesta qué se terminó y qué no se hará, con un cambio abierto o sin ninguno', () => {
  const repo = repository();
  repo.write('DECISIONES.md', '# Decisiones\n');
  const form = '## Why\nx\n\n## Pedido\n- P1: «que pida teléfono»\n\n## Alcance\n- `src/form.js`\n\n## Qué no\n- No se comprueba si es de verdad:\n  - ni con un SMS\n\n## Otra cosa\n- nada\n';
  archived(repo, '2026-12-24-zeta', '## Pedido\n- P1: «de ayer»\n', 3000);
  // El mismo día manda lo que se escribió más tarde, no el nombre.
  archived(repo, '2026-12-25-telefono', form, 2000);
  archived(repo, '2026-12-25-vista', '## Pedido\n- P1: «de antes»\n', 1000);
  repo.write('openspec/changes/archive/2026-12-26-vacio/notas.md', 'x\n');
  repo.write('openspec/changes/archive/otra/proposal.md', '## Pedido\n- P1: «sin fecha»\n');
  const last = 'Lo último terminado (openspec/changes/archive/2026-12-25-telefono/proposal.md):\n- P1: «que pida teléfono»\nQué no se hizo:\n- No se comprueba si es de verdad:\n  - ni con un SMS\n';
  assert.equal(repo.status(), `No hay ningún cambio abierto.\n${last}`);

  repo.git('checkout', '-qb', 'carrito');
  for (const title of ['## Qué no', '### QUÉ NO se hará', '## Que no', '## No objetivos', '## **Qué no**', '## Que\u0301 no']) {
    repo.write('openspec/changes/carrito/proposal.md', `## Pedido\n- P1: «que sume»\n\n## Alcance\n- \`src/cart/**\`\n\n${title}\n- Descuentos.\n`);
    assert.match(repo.status('--sesion'), /con sus palabras:\n- P1: «que sume»\nAlcance:\n- `src\/cart\/\*\*`\nQué no se hará:\n- Descuentos\.\nFalta:\n/, title);
  }
  const both = repo.status();
  assert.ok(both.includes(last), both);
  assert.match(lastLine(both), /^\/goal /);
  // Sin PEOS instalado sale lo mismo: lo arma el mismo archivo.
  const alone = statusText(repo.root, { cambios: ['carrito'], estado: 'x' });
  assert.ok(alone.includes('Qué no se hará:\n- Descuentos.\n') && alone.includes(last), alone);

  // Con commit manda el commit: al bajar el repositorio, los archivos pierden su hora. Lo que aún no lo tiene va después.
  const copy = repository();
  for (const [name, time] of [['b-primero', 3000], ['a-segundo', 2000], ['c-sin-commit', 1000]]) {
    archived(copy, `2026-12-25-${name}`, `## Pedido\n- P1: «${name}»\n`, time);
    if (name !== 'c-sin-commit') copy.commit();
    assert.match(copy.status(), new RegExp(`Lo último terminado \\(\\S+-${name}/proposal`));
  }

  // Un cambio anterior a PEOS no trae «## Pedido»: se nombra y no se le pide nada a la persona.
  archived(repo, '2026-12-27-antiguo', '## Why\nx\n');
  assert.match(repo.status(), /\nLo último terminado \(openspec\/changes\/archive\/2026-12-27-antiguo\/proposal\.md\):\n- No dice qué se pidió\.\n/);
});

test('si no cabe cede primero lo terminado, luego los límites y los pendientes, y antes que un pedido o una regla', () => {
  const repo = repository();
  repo.git('checkout', '-qb', 'carrito');
  const many = (size, text) => Array.from({ length: size }, (_, index) => `- ${text} ${index + 1}.\n`).join('');
  const change = (limits) => repo.write('openspec/changes/carrito/proposal.md', `## Pedido\n- P1: «que sume»\n- P2: «que reste»\n\n## Alcance\n- \`src/cart/**\`\n\n## Qué no\n${limits}`);
  const whole = (text, ...lines) => lines.forEach((line) => assert.ok(text.includes(`${line}\n`), `${line}\n${text}`));
  const rules = ['- Siempre de usted.', '- Sin telemetría.'];
  const decisions = (pending) => repo.write('DECISIONES.md', `## Vigentes\n${rules.join('\n')}\n\n## Pendientes\n${pending}`);

  archived(repo, '2026-12-25-telefono', `## Pedido\n${many(60, 'P1: «algo ya hecho»')}\n## Qué no\n${many(60, 'Algo que no se hizo')}`);
  change(many(9, 'Un límite de este cambio'));
  decisions(many(9, 'Un detalle por hacer'));
  const first = repo.status('--sesion');
  whole(first, '- P1: «que sume»', '- P2: «que reste»', '- Un límite de este cambio 9.', '- Un detalle por hacer 1.', '- Un detalle por hacer 9.', ...rules);
  assert.match(first, /- P1: «algo ya hecho» 1\.\n[\s\S]*- y \d+ más: lee ese archivo\.\n/);

  change(many(60, 'Un límite de este cambio'));
  decisions(many(60, 'Un detalle por hacer'));
  const second = repo.status('--sesion');
  whole(second, '- P1: «que sume»', '- P2: «que reste»', '- `src/cart/**`', ...rules);
  assert.match(second, /telefono\/proposal\.md\):\n(?:- P1: «algo ya hecho» \d\.\n){0,2}- y 1\d\d más: lee ese archivo\.\n/, 'solo usa el sitio que sobra');
  assert.match(second, /Qué no se hará:\n- Un límite de este cambio 1\.\n[\s\S]*- y \d+ más: lee openspec\/changes\/carrito\/proposal\.md completo antes de seguir\.\n/);
  assert.match(second, /- Un detalle por hacer 60\.\n- y \d+ más: lee DECISIONES\.md completo antes de seguir\.\n/, 'quedan los más nuevos');
});

test('un pendiente menor se anota con una línea en DECISIONES.md', () => {
  const repo = repository();
  const seed = readFileSync(new URL('../blueprint/core/DECISIONES.md', import.meta.url), 'utf8');
  repo.write('DECISIONES.md', seed);
  assert.equal(repo.status(), 'No hay ningún cambio abierto.\n');
  repo.write('DECISIONES.md', seed.replace('## Pendientes\n', '## Pendientes\n\n- El botón tarda en el teléfono.\n').replace('## Vigentes\n', '## Vigentes\n\n- De usted.\n'));
  assert.equal(repo.status(), 'No hay ningún cambio abierto.\nPendientes menores (DECISIONES.md):\n- El botón tarda en el teléfono.\nLo que decidió la persona (DECISIONES.md). No propongas otra vez lo rechazado:\n## Vigentes\n- De usted.\n');
});

test('la línea /goal no estorba: 250 letras como mucho, sin contar la orden', () => {
  const repo = repository();
  repo.change('carrito');
  const goal = lastLine(repo.status()).replace(/«[^»]*»/, '');
  assert.match(goal, /Haz commit antes/, 'la más larga: en la rama principal');
  assert.match(goal, /No cambies pruebas existentes ni \.project-os\./);
  assert.ok(goal.length <= 250, `${goal.length}`);
});
