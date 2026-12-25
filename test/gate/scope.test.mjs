import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { parseProposal } from '../../src/gate.mjs';
import { expect, lines, repository } from './helpers.mjs';

// Cada fila: texto, lo que permite, lo que prohíbe y lo que queda en duda.
function assertScope(rows) {
  for (const [text, scope, forbidden = '', doubtful = ''] of rows) {
    const read = parseProposal(`## Alcance\n${text}\n`);
    const paths = [read.scope, read.forbidden.map(({ path: file }) => file), read.doubtful.flatMap((item) => item.paths)];
    assert.deepEqual(paths.map((names) => names.join(' ')), [scope, forbidden, doubtful], text);
  }
}

test('un alcance sin carpeta no cubre nada; uno ancho dice cuánto cubre', async () => {
  const repo = repository();
  repo.write('src/x.ts', lines(500));
  repo.change('carrito', ['**']);
  expect(await repo.gate(), 'FALLA', /«\*\*» no nombra una carpeta/);
  repo.change('carrito', ['src/**']);
  expect(await repo.gate(), 'PASA', /carrito cubre 500 líneas/);
  repo.change('carrito', ['src/x.ts']);
  const narrow = await repo.gate();
  expect(narrow, 'PASA');
  assert.doesNotMatch(narrow.text, /AVISO/);
});

test('el alcance acepta las formas naturales, no amplía lo excluido y dice qué línea no entendió', async () => {
  const read = (text) => {
    const { scope, unreadScope } = parseProposal(`## Pedido\n- P1: a\n\n${text}\n\n## Why\n- \`src/no\`\n`);
    return [scope, unreadScope];
  };
  for (const [text, scope, unread = []] of [
    ['## Alcance\n- src/cart/**', ['src/cart/**']],
    ['## Alcance\n- Carrito: `src/cart/**`', ['src/cart/**']],
    ['## Alcance\n1. **`src/cart/**`**', ['src/cart/**']],
    ['## Alcance del cambio\nsrc/cart/** y src/total.ts.', ['src/cart/**', 'src/total.ts']],
    ['### Alcance\n- El total (src/cart/total.ts)', ['src/cart/total.ts']],
    ['## Alcance\n- app/(shop)/[id]/page.tsx', ['app/(shop)/[id]/page.tsx']],
    ['## Alcance\n- `src/no-tocar/**`, `src/sin/a.ts`', ['src/no-tocar/**', 'src/sin/a.ts']],
    ['## Alcance\n- src/auth/log-out', ['src/auth/log-out']],
    ['## Alcance\n- `src/cart`\n- Fuera: `src/auth`', ['src/cart']],
    ['## Alcance\n- `src/cart`\n- Fuera:\n  - `src/auth`', ['src/cart']],
    ['## Alcance\n- `src/cart`\n### Fuera de alcance\n- src/auth', ['src/cart']],
    ['## Alcance\n- No cambia nada más\n- `src/cart`', ['src/cart'], ['- No cambia nada más']],
    ['## Alcance\n- el carrito', [], ['- el carrito']],
  ]) assert.deepEqual(read(text), [scope, unread], text);
  const repo = repository();
  repo.change('carrito', ['x']);
  const proposal = 'openspec/changes/carrito/proposal.md';
  const text = repo.read(proposal);
  repo.write(proposal, text.replace('- `x`', '- el carrito'));
  expect(await repo.gate(), 'PASA', /no veo ninguna ruta en «## Alcance»/, /esta línea de «## Alcance» no cuenta[^\n]+: - el carrito/);
  repo.write(proposal, text.replace(/## Alcance\n.*\n/, ''));
  expect(await repo.gate(), 'PASA', /no veo ninguna ruta en «## Alcance»/);
});

test('una línea prohíbe solo si empieza por la orden, con cualquier signo delante', () => {
  const [A, B] = ['`src/a/**`', '`src/b/**`'];
  const [a, b] = ['src/a/**', 'src/b/**'];
  assertScope([
    ...[
      '- No tocar: X', '- NO TOCAR X', '- **No tocar:** X', '- ¡No tocar X!', '- ⚠️ No tocar: X', '- [no tocar] X', '- «No tocar»: X', '2. No tocar: X', '- [ ] No tocar: X', '- [x] No tocar: X', '- No tocar → X',
      '- No se toca X', '- No se tocan: X', '- Prohibido: X', '- Prohibidas: X', '- Rutas prohibidas: X', '- Fuera: X', '- Fuera de alcance: X', '- Fuera del alcance X',
      '- Do not touch X', '- Don’t touch X', '- Forbidden: X', '- Out of scope: X', 'No tocar:\n  X', '| No tocar | X |', '- No tocar X, porque lo usa otra tienda', '- No tocar: X (es de mi hermano, no mío)',
    ].map((text) => [text.replace('X', B), '', b]),
    ['- No tocar: src/b/**.', '', b], ['- No tocar “src/b/**”', '', b], ['- No tocar: src\\b\\**', '', 'src\\b\\**'], ['- No tocar: .env', '', '.env'], ['- ¡No tocar src/b/**!', '', b], [`- No tocar: ${A} / ${B}`, '', `${a} ${b}`], ['- No tocar: src/a/**, src/b/**. Es de otro equipo', '', `${a} ${b}`],
    [`- No tocar: ${A}, ${B} y \`c/d\``, '', `${a} ${b} c/d`], [`- No tocar ${A} ni ${B}, que son de otro`, '', `${a} ${b}`],
    // Lo que viene después de otras palabras, o a lo que se le añade algo, no se adivina.
    [`- No tocar ${B}, trabaja en ${A}`, '', b, a], [`- No tocar: ${B}, ${A} sí`, '', b, a], [`- No tocar src/b/**. src/a/** es lo mío`, '', b, a], [`- No tocar ${B} (salvo ${A})`, '', b, a], [`- No tocar ${B}, ${A} (sí)`, '', b, a], [`No tocar: ${B}\n${A}`, '', b, a], [`No tocar: ${B}\n\n${A}`, a, b], [`- No tocar: ${B}\n  - ${A} para el pie`, '', b, a],
    // Un título prohíbe lo que cuelga de él, y una línea que ya trae su ruta no dice nada de las siguientes.
    [`### No tocar\n- ${B}\n- El panel: \`c/d\`\n### Pantallas\n- ${A}`, a, `${b} c/d`], [`**No tocar**\n\n- ${B}\n\nSe toca:\n- ${A}`, a, b], [`- No tocar:\n  - ${B}\n- ${A}`, a, b],
    [`Se toca:\n- ${A}\nNo se toca:\n- ${B}`, a, b], [`No tocar: ${B}\n\n- ${A}\n- \`c/d\``, `${a} c/d`, b], [`- No tocar: ${B}\n- ${A}`, a, b],
    [`### No tocar\n${B}\n- \`c/d\``, '', `${b} c/d`], [`### No tocar\n- ${B}: es de\nmi hermano\n\n### Se toca\n- ${A}`, a, b],
  ]);
});

test('lo que niega o exceptúa de otra forma queda en duda: ni permite ni prohíbe', () => {
  const [A, B] = ['`src/a/**`', '`src/b/**`'];
  const [a, b] = ['src/a/**', 'src/b/**'];
  assertScope([
    ...[
      '- X: no modificar', '- X no', '- X (no se toca)', '- Nunca toques X', '- Que nadie toque X', '- Nada de X', '- Ningún archivo de X', '- Evitar X', '- Excluido: X', '- Intocable: X', '- Dejar intacto X',
      '- X: solo lectura', '- X queda fuera', '- Leave X alone', '- You can’t change X', '- Avoid X', '- Read-only: X', '- 🚫 X', '- !X', '- ~~X~~', '- ~~No tocar~~: X', '- X está bloqueado', '- X\nno tocar', '- No tocar la carpeta X', '- Fuera de Santiago: X',
      '- No tocar nada fuera de X', '- No solo X', '- X\n  no se toca', '- X\n  - no tocar', '- X\n\n  - el viejo\n  - no tocar', '| X | no tocar |', '- No-tocar: X', '- El botón no responde al tocar en X', '- X (no existe todavía)',
    ].map((text) => [text.replace('X', B), '', '', b]),
    [`- ${A}, pero no\n  ${B}`, '', '', `${a} ${b}`], [`> ${A}, menos\n> ${B}`, '', '', `${a} ${b}`], [`- ${A} sin ${B}`, '', '', `${a} ${b}`],
    // Un título que no es la orden, o que se queda sin lista, tampoco se adivina.
    [`### Qué no se toca\n- ${B}`, '', '', b], [`Lo que no se toca\n- ${B}`, '', '', b], [`**No:**\n- ${B}\n\n**Sí:**\n- ${A}`, a, '', b], [`- No tocar:\n- ${B}\n- ${A}`, '', '', `${b} ${a}`], [`- No tocar\n- ${B}`, '', '', b], [`- Lo que no se toca:\n- ${B}\n- Se toca:\n- ${A}`, a, '', b],
    [`- ${A}, salvo:\n  - ${B}\n- \`c/d\``, 'c/d', '', `${a} ${b}`], [`Todo ${A}, menos:\n- ${B}`, '', '', `${a} ${b}`], [`- No tocar ${B}:\n  - \`src/b/x\``, '', b, 'src/b/x'],
    [`### No tocar\nSe toca:\n- ${A}`, '', '', a], [`No tocar\n- ${B}\nSí tocar\n- ${A}`, '', '', `${b} ${a}`], [`No tocar:\n- ${B}\n\nLo demás va en ${A}`, '', b, a], [`### No tocar\n- ${B}\n- ${A} sí`, '', b, a],
    [`No tocar:\n\nLo de mi hermano:\n- ${B}`, '', '', b], [`No tocar:\n- ${A}\n\nY lo de mi hermano\n\n- ${B}`, '', a, b], [`No tocar ${A}:\n- ${B}`, '', a, b],
    [`### No tocar\n- ${A}\n#### Panel\n- ${B}`, '', a, b], [`### No tocar\n#### Panel\n- ${A}\n#### Pie\n- ${B}`, '', '', `${a} ${b}`],
  ]);
  const words = 'no|ni|sin|nunca|jamás|tampoco|nadie|nada|ningún|menos|fuera|afuera|aparte|salvo|salvando|quitando|excepto|sigue igual|queda igual|todo igual|tal cual|ojo con|ojo:|ojo,|cuidado con|cuidado:|cuidado,|solo lectura|solo de lectura|lectura:|solo leer|como está|vetado|restringido|inalterado|preserva|prohibidísimo|excluye|evita|intocable|intacto|respeta|conserva|consérvalo'
    + '|protege|congela|bloqueado|bloquear|mantén|mantener|evítalo|déjalo|jamas|ningun|mantiene|ignora|omite|salta|deja|not|never|nothing|none|cannot|dont|don’t|without|unless|but|out|off|avoid|leave|keep|skip|as is|read-only|readonly|forbids|untouched|unchanged|disallowed|blocked|locked|restricted|stay away from|non-goals|apart from|frozen|protected|⛔|❌|✗|✘|✖|🔒|🛑|🙅|⚠️';
  assertScope(words.split('|').map((word) => [`- Esto ${word} ${B}`, '', '', b]));
  const { doubtful, unreadScope } = parseProposal(`## Alcance\n### No tocar\n- ${'x'.repeat(900)} sin ${B}`);
  assert.deepEqual([doubtful[0].line.length, unreadScope], [200, []]);
  // Lo demás permite, sin estorbar.
  assertScope([
    [`- Solo ${A}`, a], [`- Solo ${A}, nada más`, a], [`- Exclusivamente ${A}`, a], [`- Las notas del casino, ${A}`, a], [`- El total: ${A} y\n  ${B}`, `${a} ${b}`], ['- `src/no-tocar/**`, src/sin/a.ts, `src/fuera.ts`', 'src/no-tocar/** src/sin/a.ts src/fuera.ts'],
    // Estas palabras solo dudan con la forma que niega: solas describen el trabajo.
    ...['al menos dos decimales', 'bloque de ayuda', 'bloquea el fondo', 'tarjetas de igual altura', 'se guarda igual que la hora', 'tiempo de lectura', 'ojo para mostrar la contraseña', 'Cuidado de la piel'].map((words) => [`- ${A}: ${words}`, a]),
    [`- No tocar los precios\n- ${A}`, a], [`Este cambio no toca los precios.\n\n- ${A}`, a], [`### Carrito\n#### Total\n- ${A}`, a],
  ]);
});

test('la negación pegada a la ruta deja la ruta en duda, y su nombre no niega nada', () => {
  const b = 'src/b/**';
  assertScope([
    ...['- `!src/b/**`', '- !src/b/**', '- ~~src/b/**~~', '- `~~src/b/**~~`', '- ❌src/b/**', '- `🚫 src/b/**`', '- src/b/**(no tocar)', '- `src/b/** (no tocar)`', '- src/b/**—no tocar', '- Excluido/intocable: `src/b/**`', '- **Read-only/legacy:** src/b/**', '- Lectura/consulta: `src/b/**`']
      .map((text) => [text, '', '', b]),
    ['- src/b(no)', '', '', 'src/b'], ['- Excluido/intocable: `README.md`', '', '', 'README.md'], ['- `src/a/**`, `!src/b/**`', '', '', `src/a/** ${b}`],
    // Dentro de las comillas también manda la orden.
    ['- `No tocar: src/b/**`', '', b],
    // Solo cuentan los bordes: el nombre de una carpeta no es una frase.
    ...['dist/out/**', 'out/index.html', 'src/bloqueado/**', 'src/no-tocar/**', 'sin-uso/a.ts', 'app/(no-auth)/page.tsx', 'app/(no-auth)', 'src/a(no).ts', 'src/(sin sesión)/**', 'src/mi carpeta/a (1).ts', 'src/informe(1).pdf', '@no/pkg'].map((name) => [`- \`${name}\``, name]),
    // Ni lo que va entre comillas sin ser una ruta.
    ...['!important', 'Sin stock', 'npm ci --no-audit --silent'].map((code) => [`- \`src/a/**\`: \`${code}\``, `src/a/** ${code}`]),
    ['- src/bloqueado/**, dist/out/**: `src/a/**`', 'src/bloqueado/** dist/out/** src/a/**'], ['- src/fuera: el pie', 'src/fuera'], ['- ✅ src/a/**', 'src/a/**'],
  ]);
});

test('un título de alcance que niega se lee como cualquier otro, y uno hermano que prohíbe también cuenta', () => {
  const read = (text) => {
    const { doubtful, forbidden, scope, unreadScope } = parseProposal(`## Why\n- \`x/y\`\n\n${text}\n\n## Criterios\n- \`x/z\`\n`);
    return [scope, forbidden.map(({ path: file }) => file), doubtful.flatMap(({ paths }) => paths), unreadScope];
  };
  const [A, B] = ['- `src/a/**`', '- `src/b/**`'];
  const [a, b] = [['src/a/**'], ['src/b/**']];
  for (const [text, ...expected] of [
    [`## Alcance\n${A}\n### Alcance prohibido\n${B}`, a, b], [`## Alcance prohibido\n${B}\n\n## Alcance\n${A}`, a, b], [`## Alcance (no tocar)\n${B}`, [], b],
    [`## Alcance excluido\n${B}`, [], [], b, ['## Alcance excluido']], [`## Alcance\n${A}\n### Alcance negativo (no tocar)\n${B}`, a, [], b, ['### Alcance negativo (no tocar)']],
    ...['No tocar', 'Rutas prohibidas', 'Fuera de alcance', '**No tocar:**', 'Out of scope', 'Do not touch', 'Forbidden paths'].flatMap((title) => [[`## Alcance\n${A}\n\n## ${title}\n${B}`, a, b], [`## ${title}\n${B}\n\n## Alcance\n${A}`, a, b]]),
    // Un título que no niega no estorba, y lo que se deja fuera suele ser una frase.
    [`## Alcance del cambio\n${A}\n### Pantallas\n${B}`, ['src/a/**', 'src/b/**'], [], [], ['### Pantallas']], [`## Alcance\n${A}\n### Alcance técnico\n${B}\n### Pantallas\n- \`c/d\``, ['src/a/**', 'src/b/**', 'c/d'], [], [], ['### Pantallas']], [`## Alcance\n${A}\n### Pedido\n${B}`, a],
    [`## Fuera de alcance\n- Rediseñar la portada\n\n## Alcance\n${A}`, a], [`## Alcance\n${A}\n\n## No tocar\n- La carpeta vieja`, a, [], [], ['- La carpeta vieja']],
    // Lo demás sigue sin leerse: otra sección, u otra altura.
    [`## Alcance\n${A}\n\n## Qué no\n${B}\n### No tocar\n${B}`, a], [`## Alcance\n${A}\n\n# No tocar\n${B}`, a], [`## No tocar\n${B}`, []], [`No tocar\n\n${B}`, []],
  ]) assert.deepEqual(read(text), [...expected, ...[[], [], [], []].slice(expected.length)], text);
});

test('la viñeta hija que empieza por la orden es su propia línea', () => {
  const [A, B] = ['`src/a/**`', '`src/b/**`'];
  const [a, b] = ['src/a/**', 'src/b/**'];
  assertScope([
    [`- ${A}\n  - No tocar: ${B}`, a, b], [`- ${A}\n\n  - No tocar: ${B}\n\n- \`c/d\``, `${a} c/d`, b], [`- ${A}: el pie\n  - No tocar:\n    - ${B}\n    - \`c/d\``, a, `${b} c/d`],
    [`- El panel:\n  - ${A}\n  - No tocar: ${B}\n  - \`c/d\``, `${a} c/d`, b], [`1. ${A}\n   1. No tocar: ${B}`, a, b],
    // Lo demás que cuelga sigue siendo de su madre: ni la orden sin ruta ni las hermanas de la prohibida se sueltan.
    [`- Fuera:\n  - ${A}\n  - No tocar: ${B}\n  - \`c/d\``, '', `${a} c/d ${b}`], [`- ${A}\n  - No tocar`, '', '', a], [`- ${A}\n  - No tocar nada de ${B}`, '', '', `${a} ${b}`], [`- ${A}, salvo:\n  - No tocar: ${B}\n  - \`c/d\``, '', b, `${a} c/d`],
    // «*» al final vigila todo lo que hay debajo.
    ['- No tocar: `src/b/*`, src/a/*', '', `${b} ${a}`], ['- `src/b/*`', 'src/b/*'], ['- No tocar: `src/b/*.js`', '', 'src/b/*.js'],
  ]);
});

test('una ruta sin cubrir por una línea dudosa se cita en la FALLA, y aclararla la cubre', async () => {
  const start = (text) => {
    const repo = repository();
    repo.change('web', ['x']);
    const proposal = 'openspec/changes/web/proposal.md';
    const base = repo.read(proposal);
    return { ...repo, scope: (next) => repo.write(proposal, base.replace('- `x`', () => next)) };
  };
  const how = /Si no se puede tocar, escribe `- No tocar: ruta`\. Si se puede, quita la frase que niega\. Si no lo sabes, pregunta a la persona\./;
  const repo = start();
  repo.scope('- `src/ui/**`: el menú ya no se corta en el celular');
  repo.commit();
  assert.match((await repo.gate({ changeId: 'web' })).fallas.find(({ codigo }) => codigo === 'GATE_NO_WORK').accion, /^haz el trabajo del cambio/, 'todavía no cambió nada');
  repo.write('src/ui/a.js', lines(100));
  const cited = /«web» ya nombra lo que cambió, pero no se entiende\. La línea: - `src\/ui\/\*\*`: el menú ya no se corta en el celular/;
  const check = async (options) => {
    const result = await repo.gate(options);
    expect(result, 'FALLA');
    const { accion } = result.fallas.find(({ codigo }) => codigo === 'GATE_UNCOVERED');
    assert.match(accion, cited);
    assert.match(accion, how);
    assert.doesNotMatch(accion, /anota lo primero/, 'ya está anotado');
  };
  await check();
  const alone = await repo.gate({ changeId: 'web' });
  assert.match(alone.fallas.find(({ codigo }) => codigo === 'GATE_NO_WORK').accion, cited);
  repo.git('add', '-A');
  await check({ staged: true });
  repo.commit();
  await check({ base: 'main' });
  // Cada línea se cita una vez, y como mucho tres.
  const times = async () => (await repo.gate()).fallas.find(({ codigo }) => codigo === 'GATE_UNCOVERED').accion.split('ya nombra lo que cambió').length - 1;
  repo.write('src/ui/b.js', lines(9));
  assert.equal(await times(), 1);
  repo.scope(['ui', 'pie', 'menu', 'mapa'].map((name) => `- \`src/${name}/**\`: ya no se corta`).join('\n'));
  for (const name of ['pie', 'menu', 'mapa']) repo.write(`src/${name}/a.js`, lines(9));
  assert.equal(await times(), 3);
  for (const name of ['pie', 'menu', 'mapa']) rmSync(path.join(repo.root, 'src', name), { recursive: true });
  repo.scope('- `src/ui/**`: el menú ya no se corta en el celular');
  // Si además hay código que nadie nombró, se piden las dos cosas.
  repo.write('src/otro.js', lines(100));
  const { accion } = (await repo.gate()).fallas.find(({ codigo }) => codigo === 'GATE_UNCOVERED');
  assert.match(accion, cited);
  assert.match(accion, /anota lo primero/);
  rmSync(path.join(repo.root, 'src/otro.js'));
  repo.scope('- `src/ui/**`: el menú se ve entero en el celular');
  assert.equal((await repo.gate()).fallas.length, 0);
  // Bajo un título claro, la duda es de la línea.
  assert.deepEqual(parseProposal('## Alcance\n### No tocar\n- `a/b`\n- `c/d` sí').doubtful.map(({ title }) => title), [false]);
  // Una ruta sensible, y una duda que viene del título.
  const titled = start();
  titled.scope('- No tocar:\n- `src/login/**`');
  titled.write('src/login/a.js', lines(3));
  const [failure] = (await titled.gate()).fallas;
  assert.equal(failure.codigo, 'GATE_SENSITIVE');
  assert.match(failure.accion, /«web» ya nombra lo que cambió, pero no se entiende\. La duda viene del título «- No tocar:»: quita ese título o usa ### No tocar\. Si no lo sabes, pregunta a la persona\./);
  assert.doesNotMatch(failure.accion, /quita la frase|anote/);
});

test('un alcance ancho dice qué archivos de acceso o de dinero deja pasar', async () => {
  const repo = repository();
  repo.change('carrito', ['src/**']);
  repo.write('src/auth/guard.ts', lines(20));
  repo.write('src/pagos.ts', lines(20));
  repo.write('src/cart.ts', lines(20));
  const result = await repo.gate();
  expect(result, 'PASA', /AVISO PARA LA PERSONA: el alcance de «carrito» incluye src\/auth\/guard\.ts, que tiene que ver con cómo entra la gente/, /incluye src\/pagos\.ts, que tiene que ver con el dinero/);
  assert.deepEqual(result.avisos.map(({ archivo }) => archivo), ['src/auth/guard.ts', 'src/pagos.ts']);
});
