import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { stableText } from '../../src/gate-git.mjs';
import { parseProposal, parseScenarios, readPolicy, sensitiveZone, testShape } from '../../src/gate.mjs';
import { clean, expect, lines, open, repository } from './helpers.mjs';

test('2000 líneas en un archivo se rechazan, sin commit y con commit', async () => {
  const repo = repository();
  repo.write('src/monstruo.ts', lines(2000));
  expect(await repo.gate(), 'FALLA');
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'FALLA', /src\/monstruo\.ts/);
});

test('partir 120 líneas en cuatro commits: el commit avisa y la CI lo frena', async () => {
  const repo = repository();
  const seen = [];
  for (let index = 0; index < 4; index += 1) {
    repo.write(`src/x${index}.ts`, lines(30));
    repo.git('add', '-A');
    const result = await repo.gate({ staged: true });
    expect(result, 'PASA', /· 30 de 80 líneas sin anotar .* contra (?:main|HEAD) /);
    seen.push(...result.avisos.map(({ texto }) => texto));
    repo.commit();
  }
  assert.deepEqual(seen, [90, 120].map((total) => `En esta rama llevas ${total} de 80 líneas sin anotar; la CI lo pedirá al unir.`));
  expect(await repo.gate({ base: 'main' }), 'FALLA', /Desde main cambiaron 120 líneas/);
  expect(await repo.gate(), 'FALLA', /Desde main cambiaron 120 líneas/);
});

test('un monorepo cuenta apps/web/src', async () => {
  const repo = repository();
  repo.write('apps/web/src/a.tsx', lines(200));
  expect(await repo.gate(), 'FALLA', /apps\/web\/src\/a\.tsx/);
  repo.change('portada', ['apps/web/src/portada/**']);
  expect(await repo.gate(), 'FALLA');
  repo.change('portada', ['apps/web/src/a.tsx']);
  expect(await repo.gate(), 'PASA');
});

test('una línea en zona sensible exige un cambio con escenarios', async () => {
  const repo = repository();
  repo.write('src/auth.ts', 'x\n');
  repo.write('supabase/migrations/1.sql', 'drop\n');
  expect(await repo.gate(), 'FALLA', /src\/auth\.ts tiene que ver con cómo entra la gente/, /migrations\/1\.sql tiene que ver con los datos/);
  repo.change('delicado', ['src/auth.ts', 'supabase/migrations/1.sql'], { scenarios: '' });
  expect(await repo.gate(), 'FALLA', /«delicado» cubre esta ruta, pero le falta un pedido o un escenario nuevo con título/);
  repo.change('delicado', ['src/auth.ts', 'supabase/migrations/1.sql']);
  expect(await repo.gate(), 'PASA');
});

test('sacar un archivo de una zona sensible también cuenta', async () => {
  const repo = repository();
  repo.write('src/auth/guard.ts', lines(20));
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.git('mv', 'src/auth/guard.ts', 'src/guard.ts');
  expect(await repo.gate({ staged: true }), 'PASA', /AVISO src\/guard\.ts tiene que ver con cómo entra la gente a tu web\. No cambió ninguna línea/);
  repo.write('src/guard.ts', lines(20).replace('linea 7', 'otra'));
  expect(await repo.gate(), 'FALLA', /src\/guard\.ts tiene que ver con cómo entra la gente/);
  // Reindentar tampoco cambia nada.
  repo.git('checkout', '-q', '-f', 'main');
  repo.write('src/auth/guard.ts', lines(20).replaceAll('linea', '  linea'));
  expect(await repo.gate(), 'PASA', /AVISO src\/auth\/guard\.ts/);
});

test('la política se lee de la rama base y sus rutas sensibles se aplican', async () => {
  const repo = repository();
  repo.write('.project-os/gate.json', '{"lineas":99999}');
  repo.write('src/x.ts', lines(500));
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'FALLA', /máximo 80/, /CONTROL MODIFICADO: \.project-os\/gate\.json/);

  const strict = repository();
  strict.write('.project-os/gate.json', '{"schemaVersion":"1.0.0","lineas":10,"sensible":["src/precios"]}');
  strict.commit();
  strict.git('branch', '-f', 'main');
  strict.write('src/precios/lista.ts', 'x\n');
  strict.write('src/x.ts', lines(10));
  expect(await strict.gate(), 'FALLA', /11 líneas[^\n]+máximo 10/, /src\/precios\/lista\.ts tiene que ver con algo que marcaste como sensible\.\n +Qué hacer: [^\n]+«## Alcance»\.\n/);

  // Vale la de hoy en `main`, no la del día en que nació la rama.
  const late = repository();
  const branch = late.git('rev-parse', '--abbrev-ref', 'HEAD').trim();
  late.git('checkout', '-q', 'main');
  late.write('.project-os/gate.json', '{"lineas":10}');
  late.commit();
  late.git('checkout', '-q', branch);
  late.write('src/x.ts', lines(20));
  expect(await late.gate(), 'FALLA', /máximo 10/);
});

test('el dueño puede decir que una ruta no es sensible, desde la rama principal, y quitar protección lo ve la persona', async () => {
  const policy = (value) => ['.project-os/gate.json', JSON.stringify(value)];
  const STYLE = 'src/ui/paymentCardStyle.ts';
  const repo = repository();
  repo.write(STYLE, 'x\n');
  repo.write('src/auth/guard.ts', lines(20));
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.write(STYLE, 'y\n');
  // La salida se dice con la línea exacta, y en el mismo trabajo no abre nada.
  expect(await repo.gate(), 'FALLA', /Si solo es el nombre, dilo tú en \.project-os\/gate\.json: "noSensible": \["src\/ui\/paymentCardStyle\.ts"\]\. Vale cuando está en la rama principal\./);
  repo.write(...policy({ noSensible: ['src/ui/**'] }));
  const opened = /PERSONA \.project-os\/gate\.json deja de tratar como sensible: src\/ui\/\*\*\./;
  const same = await repo.gate();
  assert.deepEqual(same.fallas.map(({ codigo }) => codigo).sort(), ['GATE_SENSITIVE', 'GATE_SENSITIVE_REDUCED'], same.text);
  assert.match(same.text, opened);
  repo.write(STYLE, 'x\n');
  expect(await repo.gate(), 'FALTA_PERSONA', opened);
  repo.git('add', '-A');
  const shown = /AVISO PARA LA PERSONA: \.project-os\/gate\.json deja de tratar como sensible: src\/ui\/\*\*\./;
  expect(await repo.gate({ staged: true }), 'PASA', shown);
  repo.commit();
  expect(await repo.gate(), 'PASA', shown);
  expect(await repo.gate({ base: 'main' }), 'PASA', shown);
  // Ya en la rama principal vale, y solo para esa ruta.
  repo.git('branch', '-f', 'main');
  repo.write(STYLE, 'y\n');
  clean(await repo.gate());
  // Lo que viene de una zona sensible lo sigue siendo, y ahí esa clave no es la salida.
  repo.git('mv', 'src/auth/guard.ts', 'src/ui/guard.ts');
  repo.write('src/ui/guard.ts', lines(20).replace('linea 7', 'otra'));
  repo.git('add', '-A');
  const brought = await repo.gate({ staged: true });
  expect(brought, 'FALLA', /src\/ui\/guard\.ts tiene que ver con cómo entra la gente/);
  assert.doesNotMatch(brought.text, /noSensible/);
  // Por los datos y las claves no se ofrece esa salida: se pregunta.
  const guarded = repository();
  for (const file of ['.env.production', 'supabase/migrations/001.sql']) guarded.write(file, 'x\n');
  const kept = await guarded.gate();
  assert.equal(kept.fallas.filter(({ accion }) => /en «## Alcance»\. Si solo es el nombre, pregunta a la persona\.$/.test(accion)).length, 2, kept.text);
  assert.doesNotMatch(kept.text, /noSensible/);
  // Un archivo, o una carpeta de dos niveles o más. Lo ancho apagaría la protección, y dice qué está mal.
  for (const good of ['src/ui', 'src/ui/**', './src/ui/', 'src\\ui', 'session.ts', 'src/ui/a.ts', '.env']) assert.deepEqual(readPolicy(JSON.stringify({ noSensible: [good] })).policy.noSensible, [good]);
  for (const wide of ['src', 'src/', 'src/**', './src/**/', '**', '*', '**/a.ts', 'src/*/**', 'src/*/a.ts', '*.ts', 's*', '', '.']) {
    const { invalid, policy: used } = readPolicy(JSON.stringify({ noSensible: ['src/ui', wide] }));
    assert.equal(invalid, `revisa «noSensible»: no vale ${JSON.stringify([wide])}. Es una lista de archivos o de carpetas de dos niveles o más, como ["src/ui"], sin asteriscos`);
    assert.deepEqual(used.noSensible, []);
  }
  for (const value of [[7], [1.5], 'src/ui', null]) assert.ok(readPolicy(JSON.stringify({ noSensible: value })).invalid.includes(`no vale ${JSON.stringify(value)}. Es una lista`));
  assert.equal(readPolicy('{"minutos":0}').invalid, 'revisa «minutos»');
  assert.equal(readPolicy('{"sensible":["src/**", 7]}').invalid, 'revisa «sensible»');
  assert.equal(sensitiveZone('src/ui/session.ts', { noSensible: ['src/ui'], sensible: [] }), null);
  assert.ok(sensitiveZone('src/ui/session.ts', { noSensible: ['src/ui'], sensible: ['src/ui/session.ts'] }), 'en las dos listas, es sensible');

  // Qué cuenta como quitar protección, comparado con lo que decía la rama principal.
  for (const [before, after, lost] of [
    [{ sensible: ['src/precios/**', 'src/iva.ts'] }, { sensible: ['src/precios/**'] }, 'src/iva\\.ts'],
    [{ sensible: ['src/precios/**'] }, { sensible: ['src/precios/*'] }, 'src/precios/\\*\\*'],
    [{ sensible: ['src/precios'] }, null, 'src/precios'],
    [{ sensible: ['src/precios'] }, { noSensible: ['src/precios'] }, 'src/precios'],
    [{ noSensible: ['src/ui/a.ts'] }, { noSensible: ['src/ui'] }, 'src/ui'],
    [{ noSensible: ['src/ui'], sensible: ['src/precios/a.ts'] }, { noSensible: ['src/ui/a.ts'], sensible: ['src/precios'] }],
    [{ sensible: ['src/a', 'src/b'] }, { sensible: ['src/b/**', 'src/a'] }],
    [{ sensible: ['src/a'] }, { minutos: 5, sensible: ['src/a'] }],
  ]) {
    const other = repository();
    other.write(...policy(before));
    other.commit();
    other.git('branch', '-f', 'main');
    if (after) other.write(...policy(after)); else rmSync(path.join(other.root, '.project-os/gate.json'));
    const result = await other.gate();
    if (lost) expect(result, 'FALTA_PERSONA', new RegExp(`deja de tratar como sensible: ${lost}\\.\\n`)); else expect(result, 'PASA');
  }
  // Mover el archivo a otro sitio también la quita. Lo que otra rama ya decidió no se pregunta al terminar la fusión.
  const moved = repository();
  const branch = moved.git('rev-parse', '--abbrev-ref', 'HEAD');
  moved.write(...policy({ sensible: ['src/precios'] }));
  moved.commit();
  moved.git('branch', '-f', 'main');
  moved.git('mv', '.project-os/gate.json', 'gate.json');
  expect(await moved.gate(), 'FALTA_PERSONA', /deja de tratar como sensible: src\/precios\./);
  moved.git('reset', '-q', '--hard');
  moved.write('src/x.js', '1;\n');
  moved.commit();
  moved.git('checkout', '-q', 'main');
  moved.write(...policy({ noSensible: ['src/ui'] }));
  moved.commit();
  moved.git('checkout', '-q', branch);
  moved.git('merge', '-q', '--no-commit', '--no-ff', 'main');
  clean(await moved.gate({ staged: true }));
});

test('una política rota no se puede proponer y, si ya está en la rama base, se avisa', async () => {
  const repo = repository();
  repo.write('.project-os/gate.json', '{"linea":500}');
  expect(await repo.gate(), 'FALLA', /gate\.json no es válido/);
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.write('.project-os/gate.json', '{"lineas":60}');
  expect(await repo.gate(), 'PASA', /rama base no es válido; uso 80 líneas/);
});

test('.gitattributes, un byte nulo o una línea gigante no esconden código', async () => {
  const attributes = repository();
  attributes.write('.gitattributes', '*.ts -diff\n');
  attributes.write('src/oculto.ts', lines(300));
  attributes.commit();
  expect(await attributes.gate({ base: 'main' }), 'FALLA', /src\/oculto\.ts/);

  const binary = repository();
  binary.write('src/binario.ts', `// \0\n${lines(300)}`);
  binary.commit();
  expect(await binary.gate({ base: 'main' }), 'FALLA', /src\/binario\.ts/);

  const minified = repository();
  minified.write('src/vendor.js', 'x'.repeat(90_000));
  expect(await minified.gate(), 'FALLA', /450 líneas/);
  minified.commit();
  expect(await minified.gate({ base: 'main' }), 'FALLA', /450 líneas/);
});

test('mover código desde una carpeta que no cuenta lo cuenta entero', async () => {
  const repo = repository();
  repo.write('docs/ejemplo.ts', lines(300));
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.git('mv', 'docs/ejemplo.ts', 'src/ejemplo.ts');
  expect(await repo.gate({ staged: true }), 'FALLA', /src\/ejemplo\.ts/);
});

test('un repositorio metido dentro del proyecto no pasa sin declararlo', async () => {
  const repo = repository();
  const inner = path.join(repo.root, 'src', 'copia');
  repo.git('init', '-q', inner);
  open(inner).write('a.ts', lines(300));
  open(inner).commit();
  expect(await repo.gate(), 'FALLA', /src\/copia\/ es otro repositorio/);
  repo.git('add', '-A');
  repo.write('.gitmodules', '[submodule "copia"]\n\tpath = src/copia\n\turl = ./copia\n\tignore = all\n');
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'FALLA', /src\/copia es otro repositorio/);
});

test('tocar workflows o hooks se avisa', async () => {
  const repo = repository();
  repo.write('.github/workflows/ci.yml', lines(3));
  repo.write('.claude/settings.json', '{}');
  repo.write('.agents/hooks.json', '{}');
  expect(await repo.gate(), 'PASA', /CONTROL MODIFICADO: \.agents\/hooks\.json, \.claude\/settings\.json, \.github\/workflows\/ci\.yml/);
});

test('ampliar un cambio ya archivado no cubre código nuevo', async () => {
  const repo = repository();
  repo.change('viejo', ['src/viejo/**'], { folder: 'archive/2026-01-01-viejo' });
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.change('viejo', ['src/viejo/**', 'src/nuevo/**'], { folder: 'archive/2026-01-01-viejo' });
  repo.write('src/nuevo/x.ts', lines(200));
  expect(await repo.gate(), 'FALLA', /src\/nuevo\/x\.ts/);
  repo.git('mv', 'openspec/changes/archive/2026-01-01-viejo', 'openspec/changes/archive/2026-02-02-otro');
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'FALLA', /src\/nuevo\/x\.ts/);
});

test('un binario no cuenta líneas; un byte raro en el código o un texto en UTF-16, sí', async () => {
  const zip = Buffer.concat([Buffer.from('PK\x03\x04\0\0'), Buffer.from('linea\n'.repeat(3000))]);
  const repo = repository();
  repo.write('docs/guia.zip', zip);
  repo.commit();
  repo.git('branch', '-f', 'main');
  for (const name of ['logo.ai', 'datos.xlsx']) repo.write(`recursos/${name}`, zip);
  repo.write('recursos/enorme.psd', Buffer.concat([zip, Buffer.alloc(2 ** 21, 'x')]));
  repo.git('mv', 'docs/guia.zip', 'recursos/guia.zip');
  expect(await repo.gate(), 'PASA', /4 archivo\(s\) de producto · 0 de 80 líneas/);
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'PASA', /4 archivo\(s\) de producto · 0 de 80 líneas/);
  // No contar líneas no es no mirar: la base de datos sigue siendo una zona sensible.
  repo.write('datos/clientes.db', zip);
  expect(await repo.gate(), 'FALLA', /FALLA datos\/clientes\.db tiene que ver con los datos/);
  for (const [file, content] of [['src/a.ts', `// \0\x01\n${lines(300)}`], ['src/a.vue', `<!-- \0\x01 -->\n${lines(300)}`], ['src/a.txt.json', Buffer.from(lines(300), 'utf16le')]]) {
    const hidden = repository();
    hidden.write(file, content);
    expect(await hidden.gate(), 'FALLA', /Desde main cambiaron 30\d líneas/);
    hidden.commit();
    expect(await hidden.gate({ base: 'main' }), 'FALLA', /Desde main cambiaron 30\d líneas/);
  }
});

test('un archivo de más de 2 MB sin git add se mide por su tamaño', async () => {
  const repo = repository();
  repo.write('src/enorme.ts', 'x'.repeat(2 ** 21 + 200));
  expect(await repo.gate(), 'FALLA', /Desde main cambiaron 10487 líneas/);
});

test('un archivo enorme o hostil no cuelga la lectura', () => {
  const readers = {
    parseProposal: (text) => parseProposal(`## Pedido\n- P1: ${text}x\n${text}\n## Alcance\n- ${text}/x\n${text}`),
    parseScenarios: (text) => parseScenarios(`#### Scenario: ${text}\n${text}`),
    stableText: (text) => stableText(`${text}x`),
    testShape,
  };
  // Un tope en segundos depende de la máquina. Cuadruplicar el texto cuesta ~4 veces más; si se relee entero, ~16.
  const cpu = () => { const { system, user } = process.cpuUsage(); return (system + user) / 1000; };
  const cost = (clock, turns, read, text) => Math.min(...Array.from({ length: turns }, () => {
    const before = clock();
    read(text);
    return clock() - before;
  }));
  const grows = ([small, large]) => large >= 300 && large >= small * 9;
  for (const unit of ['\n', ' ', '<!--', '```\n', '`', '(', '.', '*', 'P1: a; ', '«', 'no ', "test('", 'test(', "'", '/', '@a ', 'descartado:(', '=/[', '${`', 'no tocar `a`, ', 'no,', '- No tocar:\n', 'y `a` ', 'No tocar: a/b, ']) {
    for (const [name, read] of Object.entries(readers)) {
      const measure = (clock, turns) => [100_000, 400_000].map((size) => cost(clock, turns, read, unit.repeat(size / unit.length)));
      const costs = measure(cpu, 2);
      if (!grows(costs)) continue;
      // El reloj de CPU suma la limpieza de memoria y en Windows avanza a saltos de ~16 ms: solo hace sospechar. Confirma el de
      // pared, que mide fino; si la máquina está ocupada solo puede tardar de más, y por eso vale la vez más corta.
      const [small, large] = measure(() => performance.now(), 5);
      assert.ok(!grows([small, large]), `${name} con ${JSON.stringify(unit)}: ${small} ms y ${large} ms`);
    }
  }
});
