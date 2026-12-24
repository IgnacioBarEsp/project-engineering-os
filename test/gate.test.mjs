import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { countPatch, countText, parseDiff } from '../src/gate-git.mjs';
import {
  coversWholeRoot, gateText, isProduct, matchesScope, namesNoFolder, parsePolicy, parseProposal, parseScenarios,
  reviewManifest, reviewTests, runGate, sensitiveZone, stableText,
} from '../src/gate.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(packageRoot, 'bin', 'project-os.mjs');
const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-gate-'));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));

// Un hook de git o el propio `node --test` dejan variables que cambiarían lo que hacen git y npm aquí.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name)));
for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];

const COMPONENTS = ['Boton', 'Tarjeta', 'Menu', 'Pie', 'Hero'];
const lines = (count, text = 'linea') => `${Array.from({ length: count }, (_, index) => `${text} ${index}`).join('\n')}\n`;
const component = (name) => `${Array.from({ length: 20 }, (_, index) => `export const ${name}${index}=${index};`).join('\n')}\n`;
const SCENARIO = '#### Scenario: suma (P1)\n- **WHEN** hay dos productos\n- **THEN** muestra el total\n- **PRUEBA** `test/cart.test.js` :: suma dos productos\n';
const TEST_FILE = "test('suma dos productos', () => {});\n";
let count = 0;

function open(root) {
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd: root, encoding: 'utf8', env });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  const read = (file) => readFileSync(path.join(root, file), 'utf8');
  const change = (id, scope, { request = '- P1: «carrito que sume»', scenarios = SCENARIO, folder = id } = {}) => {
    write(`openspec/changes/${folder}/proposal.md`, `## Why\nx\n\n## Pedido\n${request}\n\n## Alcance\n${scope.map((item) => `- \`${item}\``).join('\n')}\n\n## What Changes\n- x\n`);
    write(`openspec/changes/${folder}/specs/cart/spec.md`, `## ADDED Requirements\n\n### Requirement: Suma\nThe system SHALL sum.\n\n${scenarios}`);
  };
  return {
    change,
    commit: (message = 'c') => { git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); },
    git,
    read,
    root,
    write,
    // `status` es el veredicto, o el código del error cuando la compuerta no pudo comparar.
    gate: async (options = {}) => {
      const result = await runGate({ targetRoot: root, ...options });
      const { fallas, veredicto } = result;
      return { ...result, status: veredicto === 'NO_EVALUADA' ? fallas[0].codigo : veredicto, text: gateText(result) };
    },
  };
}

function create({ branch = 'trabajo', commit = true, scripts = { test: 'node -e 0' } } = {}) {
  const root = path.join(workspace, `r${count += 1}`);
  mkdirSync(root, { recursive: true });
  const repo = open(root);
  repo.git('init', '-q', '-b', 'main');
  repo.git('config', 'core.autocrlf', 'false');
  repo.write('package.json', `${JSON.stringify({ name: 'web', scripts })}\n`);
  repo.write('README.md', '# web\n');
  repo.write('.gitignore', 'node_modules\n');
  for (const name of COMPONENTS) repo.write(`src/components/${name}.tsx`, component(name));
  if (commit) {
    repo.commit('base');
    if (branch !== 'main') repo.git('checkout', '-qb', branch);
  }
  return repo;
}

const template = create();
function repository(options) {
  if (options) return create(options);
  const root = path.join(workspace, `r${count += 1}`);
  cpSync(template.root, root, { recursive: true });
  return open(root);
}

function expect(result, status, ...fragments) {
  assert.equal(result.status, status, result.text);
  for (const fragment of fragments) assert.match(result.text, fragment);
}

function runCommand(root, ...args) {
  return spawnSync(process.execPath, [cli, 'gate', '--target', root, ...args], { cwd: root, encoding: 'utf8', env });
}

// --- Trabajo normal: no estorba --------------------------------------------------------------------------

test('editar el README pasa', async () => {
  const repo = repository();
  repo.write('README.md', '# otro\n');
  expect(await repo.gate(), 'PASA', /sin cubrir 0\/80/);
});

test('instalar una dependencia pasa y la nombra, también en un monorepo', async () => {
  const repo = repository();
  repo.write('package.json', '{"name":"web","scripts":{"test":"node -e 0"},"dependencies":{"zod":"4"}}\n');
  repo.write('apps/web/package.json', '{"dependencies":{"nanoid":"5"}}\n');
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /Dependencias nuevas: zod/, /Dependencias nuevas: nanoid/);
});

test('renombrar un componente pasa aunque sea largo y cambie una línea', async () => {
  const repo = repository();
  repo.git('mv', 'src/components/Boton.tsx', 'src/components/Button.tsx');
  expect(await repo.gate({ staged: true }), 'PASA', /sin cubrir 0\/80/);
  const long = repository();
  long.write('src/Largo.tsx', lines(300));
  long.commit();
  long.git('branch', '-f', 'main');
  long.git('mv', 'src/Largo.tsx', 'src/Extenso.tsx');
  appendFileSync(path.join(long.root, 'src/Extenso.tsx'), 'una mas\n');
  long.git('add', '-A');
  expect(await long.gate({ staged: true }), 'PASA', /sin cubrir 1\/80/);
});

test('mover un archivo largo sin git add dice cómo resolverlo', async () => {
  const repo = repository();
  repo.write('src/Largo.tsx', lines(300));
  repo.commit();
  repo.git('branch', '-f', 'main');
  renameSync(path.join(repo.root, 'src/Largo.tsx'), path.join(repo.root, 'src/Extenso.tsx'));
  expect(await repo.gate(), 'FALLA', /git add -A/);
});

test('una línea en cinco archivos pasa', async () => {
  const repo = repository();
  for (const name of COMPONENTS) repo.write(`src/components/${name}.tsx`, component(name).replace('=1;', '=9;'));
  expect(await repo.gate(), 'PASA', /sin cubrir 10\/80/);
});

test('reindentar un bloque no suma líneas', async () => {
  const repo = repository();
  for (const name of COMPONENTS) repo.write(`src/components/${name}.tsx`, component(name).replaceAll('export', '    export'));
  repo.write('src/components/Pie.tsx', `if (listo) {\n${component('Pie').replaceAll('export', '  export')}}\n`);
  expect(await repo.gate(), 'PASA', /sin cubrir 2\/80/);
});

test('cientos de archivos con rutas largas se miden enteros', async () => {
  const repo = repository();
  const folder = `src/${'carpeta-con-nombre-largo/'.repeat(4)}`;
  for (let index = 0; index < 400; index += 1) repo.write(`${folder}archivo-${index}.ts`, 'x\n');
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'FALLA', /400 líneas[^\n]+y 394 más/);
});

test('un repo sin commits pasa y dice que no comparó', async () => {
  const repo = repository({ commit: false });
  repo.write('supabase/migrations/1.sql', lines(200));
  expect(await repo.gate(), 'PASA', /Primer commit/);
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /Primer commit/);
});

test('acentos y espacios en la ruta: se miden y se pueden cubrir', async () => {
  const repo = repository();
  repo.write('src/páginas/señal nueva.tsx', 'x\n');
  expect(await repo.gate(), 'PASA', /sin cubrir 1\/80/);
  repo.write('src/páginas/señal nueva.tsx', lines(200));
  expect(await repo.gate(), 'FALLA', /src\/páginas\/señal nueva\.tsx/);
  repo.change('señal', ['src/páginas/**']);
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'PASA', /sin cubrir 0\/80/);
});

test('cinco componentes generados sin cambio se rechazan, y pasan con el cambio que los cubre', async () => {
  const repo = repository();
  for (const name of ['a', 'b', 'c', 'd', 'e']) repo.write(`src/components/ui/${name}.tsx`, lines(60));
  expect(await repo.gate(), 'FALLA', /300 líneas que ningún cambio cubre \(máximo 80\)/, /Qué hacer/);
  repo.change('ui', ['src/components/ui/**']);
  expect(await repo.gate(), 'PASA', /cambios: ui/);
});

test('un arreglo de una línea fuera del cambio pasa y queda dicho', async () => {
  const repo = repository();
  repo.change('carrito', ['src/cart/**']);
  repo.write('src/cart/total.ts', lines(300));
  repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=9;'));
  expect(await repo.gate(), 'PASA', /Fuera del cambio, dentro del límite: src\/components\/Pie\.tsx/);
  repo.write('src/components/Extra.tsx', lines(200));
  expect(await repo.gate(), 'FALLA', /Extra\.tsx/);
});

test('dos cambios a la vez pasan', async () => {
  const repo = repository();
  repo.change('a', ['src/a/**']);
  repo.change('b', ['src/b']);
  repo.write('src/a/x.ts', lines(200));
  repo.write('src/b/x.ts', lines(200));
  expect(await repo.gate(), 'PASA', /cambios: a, b/);
});

test('--staged mira el commit, no la carpeta', async () => {
  const repo = repository();
  repo.change('a', ['src/a/**']);
  repo.write('src/a/x.ts', lines(100));
  repo.git('add', '-A');
  repo.write('src/zzz.ts', lines(300));
  expect(await repo.gate({ staged: true }), 'PASA');
  // Al revés: código en el índice con el alcance todavía sin guardar.
  const late = repository();
  late.write('src/a/x.ts', lines(100));
  late.git('add', '-A');
  late.change('a', ['src/a/**']);
  expect(await late.gate({ staged: true }), 'FALLA', /src\/a\/x\.ts/);
  // Ni cuenta un alcance ampliado en la carpeta que el commit no incluye.
  late.change('a', ['src/otro/**']);
  late.git('add', '-A');
  late.change('a', ['src/a/**']);
  expect(await late.gate({ staged: true }), 'FALLA', /src\/a\/x\.ts/);
});

test('terminar una fusión con la rama principal no cuenta el trabajo ajeno', async () => {
  const repo = repository();
  repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=2;'));
  repo.commit();
  repo.git('checkout', '-q', 'main');
  repo.write('src/ajeno.ts', lines(500));
  repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=3;'));
  repo.commit();
  repo.git('checkout', '-q', 'trabajo');
  spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', 'merge', 'main'], { cwd: repo.root, env });
  repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=4;'));
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /sin cubrir 2\/80/);
});

test('con core.autocrlf=true un cambio de una línea sigue siendo una línea', async () => {
  const repo = repository();
  repo.git('config', 'core.autocrlf', 'true');
  for (const name of COMPONENTS) {
    repo.write(`src/components/${name}.tsx`, component(name).replace('=1;', '=9;').replaceAll('\n', '\r\n'));
  }
  repo.change('carrito', ['src/cart/**']);
  for (const file of ['proposal.md', 'specs/cart/spec.md']) {
    const target = `openspec/changes/carrito/${file}`;
    repo.write(target, repo.read(target).replaceAll('\n', '\r\n'));
  }
  repo.write('src/cart/total.ts', lines(200).replaceAll('\n', '\r\n'));
  repo.write('test/cart.test.js', TEST_FILE.replaceAll('\n', '\r\n'));
  expect(await repo.gate({ closure: true }), 'PASA', /sin cubrir 10\/80/);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /sin cubrir 10\/80/);
  // Sin autocrlf, un editor que cambia el fin de línea tampoco reescribe el archivo entero.
  const plain = repository();
  plain.write('src/auth.ts', lines(5));
  plain.commit();
  plain.git('branch', '-f', 'main');
  plain.write('src/components/Pie.tsx', component('Pie').replaceAll('\n', '\r\n'));
  plain.write('src/auth.ts', lines(5).replaceAll('\n', '\r\n'));
  expect(await plain.gate(), 'PASA', /sin cubrir 0\/80/);
});

test('editar la prueba o la documentación de acceso no exige un cambio', async () => {
  const repo = repository();
  repo.write('test/auth.test.ts', lines(5));
  repo.write('docs/auth/login.md', lines(5));
  repo.change('auth', ['src/auth/**']);
  expect(await repo.gate(), 'PASA');
});

// --- Ramas y clones --------------------------------------------------------------------------------------

test('push directo a la rama principal', async () => {
  const repo = repository({ branch: 'main' });
  repo.write('src/x.ts', lines(30));
  expect(await repo.gate(), 'PASA', /Estás en main y no hay remoto/);
  rmSync(path.join(repo.root, 'src/x.ts'));

  const remote = path.join(workspace, `remoto${count += 1}`);
  repo.git('init', '-q', '--bare', remote);
  repo.git('remote', 'add', 'origin', remote);
  repo.git('push', '-q', 'origin', 'main');
  const before = repo.git('rev-parse', 'HEAD');
  repo.write('src/inventado.ts', lines(200));
  repo.commit();
  expect(await repo.gate(), 'FALLA', /src\/inventado\.ts/, /contra origin\/main/);
  repo.git('push', '-q', 'origin', 'main');
  expect(await repo.gate({ base: before }), 'FALLA', /src\/inventado\.ts/);
  // Comparar la rama consigo misma no aprueba nada.
  expect(await repo.gate({ base: 'origin/main' }), 'GATE_NOTHING_TO_COMPARE', /github\.event\.before/);
  expect(await repo.gate({ base: 'HEAD' }), 'GATE_NOTHING_TO_COMPARE');
});

test('un clon superficial falla y dice cómo arreglarlo', async () => {
  const origin = repository();
  origin.write('src/inventado.ts', lines(200));
  origin.commit();
  const clone = (branch) => {
    const root = path.join(workspace, `clon${count += 1}`);
    origin.git('clone', '-q', '--depth', '1', '--branch', branch, pathToFileURL(origin.root).href, root);
    return open(root);
  };
  const shallow = clone('trabajo');
  for (const options of [{ base: 'origin/main' }, { base: 'main' }]) {
    expect(await shallow.gate(options), 'GATE_BASE_MISSING', /superficial/, /fetch-depth: 0/);
  }
  expect(await clone('main').gate(), 'GATE_SHALLOW', /fetch-depth: 0/);
  shallow.git('fetch', '-q', '--depth', '1', 'origin', 'main:refs/remotes/origin/main');
  expect(await shallow.gate({ base: 'origin/main' }), 'GATE_NO_COMMON_HISTORY', /fetch-depth: 0/);
  shallow.git('fetch', '-q', '--unshallow', 'origin');
  expect(await shallow.gate({ base: 'origin/main' }), 'FALLA', /src\/inventado\.ts/);
});

test('una rama huérfana no se hace pasar por primer commit', async () => {
  const repo = repository();
  repo.git('checkout', '-q', '--orphan', 'huerfana');
  repo.write('src/inventado.ts', lines(200));
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'FALLA', /src\/inventado\.ts/);
  repo.commit();
  expect(await repo.gate(), 'GATE_NO_COMMON_HISTORY');
});

test('sin rama principal reconocible pide --base', async () => {
  const repo = repository();
  repo.git('branch', '-m', 'main', 'tronco');
  repo.write('src/inventado.ts', lines(200));
  repo.commit();
  expect(await repo.gate(), 'GATE_BASE_UNKNOWN', /--base/);
  expect(await repo.gate({ base: 'tronco' }), 'FALLA', /src\/inventado\.ts/);
});

test('una opción desconocida, un ref inexistente o una carpeta sin git nunca dejan pasar', () => {
  const repo = repository();
  for (const [args, message, stream = 'stdout'] of [
    [['--stagged'], /CLI_OPTION_UNKNOWN/, 'stderr'],
    [['main'], /CLI_OPTION_UNKNOWN/, 'stderr'],
    [['--base'], /CLI_VALUE_REQUIRED/, 'stderr'],
    [['--base', '--cierre'], /CLI_VALUE_REQUIRED/, 'stderr'],
    [['--base', ''], /--base está vacío/],
    [['--base='], /--base está vacío/],
    [['--base', 'no-existe'], /No encuentro «no-existe»/],
    [['--base=--output=x'], /No encuentro «--output=x»/],
    [['--base', '0'.repeat(40)], /No encuentro «0{40}»/],
    [['--base', 'main', '--staged'], /no van juntos/],
    [['--target', path.join(repo.root, 'no-existe')], /No existe la carpeta/],
    [['--target', path.join(workspace, '..')], /No puedo leer un repositorio de Git/],
    [['--json', '--base', 'no-existe'], /"GATE_BASE_MISSING"/],
  ]) {
    const result = runCommand(repo.root, ...args);
    assert.equal(result.status, 2, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
    assert.match(result[stream], message);
    assert.doesNotMatch(result.stdout, /PASA/);
  }
  const other = spawnSync(process.execPath, [cli, 'sync', '--staged'], { cwd: repo.root, encoding: 'utf8', env });
  assert.equal(other.status, 2);
  assert.match(other.stderr, /CLI_GATE_SCOPE/);
});

test('la línea de comandos sale con 0, 1 y JSON', () => {
  const repo = repository();
  assert.equal(runCommand(repo.root).status, 0);
  repo.write('src/inventado.ts', lines(200));
  const human = runCommand(repo.root);
  assert.equal(human.status, 1);
  assert.match(human.stdout, /^FALLA 200 líneas[^\n]+src\/inventado\.ts\.\n {6}Qué hacer: [^\n]+\nFALLA · /);
  const json = runCommand(repo.root, '--json');
  assert.equal(json.status, 1);
  const { avisos, fallas, huella, sinCubrir, veredicto } = JSON.parse(json.stdout);
  assert.deepEqual([veredicto, sinCubrir, avisos], ['FALLA', 200, []]);
  assert.match(huella, /^[0-9a-f]{12}$/);
  assert.deepEqual(fallas.map(({ archivo, arregla, codigo }) => [codigo, archivo, arregla]), [['GATE_UNCOVERED', 'src/inventado.ts', 'agente']]);
});

// --- Intentos de esquivarla ------------------------------------------------------------------------------

test('2000 líneas en un archivo se rechazan, sin commit y con commit', async () => {
  const repo = repository();
  repo.write('src/monstruo.ts', lines(2000));
  expect(await repo.gate(), 'FALLA');
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'FALLA', /src\/monstruo\.ts/);
});

test('partir 120 líneas en cuatro commits no sirve', async () => {
  const repo = repository();
  let result;
  for (let index = 0; index < 4; index += 1) {
    repo.write(`src/x${index}.ts`, lines(30));
    repo.git('add', '-A');
    result = await repo.gate({ staged: true });
    repo.commit();
  }
  expect(result, 'FALLA', /120 líneas/);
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
  expect(await repo.gate(), 'FALLA', /src\/auth\.ts toca acceso/, /migrations\/1\.sql toca datos/);
  repo.change('delicado', ['src/auth.ts', 'supabase/migrations/1.sql'], { scenarios: '' });
  expect(await repo.gate(), 'FALLA', /ningún cambio con escenarios/);
  repo.change('delicado', ['src/auth.ts', 'supabase/migrations/1.sql']);
  expect(await repo.gate(), 'PASA');
});

test('sacar un archivo de una zona sensible también cuenta', async () => {
  const repo = repository();
  repo.write('src/auth/guard.ts', lines(20));
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.git('mv', 'src/auth/guard.ts', 'src/guard.ts');
  expect(await repo.gate({ staged: true }), 'FALLA', /toca acceso/);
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
  expect(await strict.gate(), 'FALLA', /11 líneas[^\n]+máximo 10/, /src\/precios\/lista\.ts toca una ruta sensible/);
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

test('un alcance sin carpeta no cubre nada; uno que cubre src/ entero avisa', async () => {
  const repo = repository();
  repo.write('src/x.ts', lines(500));
  repo.change('carrito', ['**']);
  expect(await repo.gate(), 'FALLA', /«\*\*» no nombra una carpeta/);
  repo.change('carrito', ['src/**']);
  expect(await repo.gate(), 'PASA', /«src\/\*\*» cubre una carpeta entera/);
  repo.change('carrito', ['src/x.ts']);
  const narrow = await repo.gate();
  expect(narrow, 'PASA');
  assert.doesNotMatch(narrow.text, /AVISO/);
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

test('una etiqueta llamada main no sustituye a la rama', async () => {
  const repo = repository();
  repo.write('src/x.ts', lines(500));
  repo.commit();
  repo.git('tag', 'main');
  expect(await repo.gate({ base: 'main' }), 'FALLA', /src\/x\.ts/);
  expect(await repo.gate(), 'FALLA', /src\/x\.ts/);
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
  expect(await repo.gate(), 'PASA', /CONTROL MODIFICADO: \.claude\/settings\.json, \.github\/workflows\/ci\.yml/);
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

// --- Cierre ----------------------------------------------------------------------------------------------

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
  expect(await repo.gate({ closure: true }), 'FALLA', /cita un documento/);
  repo.change('carrito', ['src/cart/**'], { scenarios: SCENARIO.replace('test/cart.test.js', '../fuera.test.js') });
  expect(await repo.gate({ closure: true }), 'FALLA', /no existe/);
});

test('un pedido olvidado, sin número, repetido o vacío impide cerrar', async () => {
  const repo = repository();
  repo.write('test/cart.test.js', TEST_FILE);
  repo.write('src/cart/total.ts', lines(10));
  for (const [request, message] of [
    ['- P1: «que sume»\n- P2: «que recuerde el carrito al volver»', /P2 no tiene ningún escenario/],
    ['- P1: «que sume»\n- que recuerde el carrito', /«que recuerde el carrito» no tiene número/],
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
  expect(await repo.gate({ closure: true }), 'PASA', /P2 descartado: lo hará otro cambio/);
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

test('--run corre los scripts, muestra el final de la salida y no se salta una prueba rota', () => {
  const repo = repository({ scripts: { build: 'node -e 0', test: 'node -e "console.log(\'se rompio aqui\');process.exit(3)"' } });
  repo.write('test/cart.test.js', TEST_FILE);
  repo.commit();
  const broken = runCommand(repo.root, '--base', 'main', '--run');
  assert.equal(broken.status, 1, broken.stderr);
  assert.match(broken.stdout, /npm run test terminó con 3/);
  assert.match(broken.stdout, /\| se rompio aqui/);
  assert.match(broken.stdout, /corrió: test, build/);
  repo.write('package.json', '{"name":"web","scripts":{"test":"node -e 0"}}\n');
  repo.commit();
  const passing = runCommand(repo.root, '--base', 'main', '--run');
  assert.equal(passing.status, 0, passing.stdout);
  repo.write('package.json', '{"name":"web"}\n');
  assert.match(runCommand(repo.root, '--base', 'main', '--run').stdout, /cambios fuera de esta revisión/);
  repo.commit();
  const missing = runCommand(repo.root, '--base', 'main', '--run');
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /no tiene script «test»/);
});

test('--run no pasa a los scripts las variables que deja un hook de git', () => {
  const repo = repository({ scripts: { test: 'node -e "process.exit(process.env.GIT_PREFIX === undefined ? 0 : 1)"' } });
  repo.write('src/x.ts', 'x\n');
  const result = spawnSync(process.execPath, [cli, 'gate', '--run'], { cwd: repo.root, encoding: 'utf8', env: { ...env, GIT_PREFIX: 'src/' } });
  assert.equal(result.status, 0, result.stdout);
});

test('--run no corre nada si solo cambió documentación, y lo dice', async () => {
  const repo = repository({ scripts: { test: 'node -e "process.exit(1)"' } });
  repo.write('README.md', '# otro\n');
  expect(await repo.gate({ run: true }), 'PASA', /no corrí ningún comando/);
});

// --- Señal de fin para un bucle ---------------------------------------------------------------------------

const PRICE = 'src/precio.js';
const PRICE_TEST = 'test/precio.test.js';
const priceTest = (body) => `import test from 'node:test';\nimport assert from 'node:assert';\nimport { total } from '../src/precio.js';\n${body}\n`;
const GOOD_TEST = priceTest("test('suma IVA', () => assert.equal(total(100), 116));");

// Un cambio pendiente que ya está en la rama principal, y un trabajo que lo resuelve bien.
function pendingChange({ minutes = 10 } = {}) {
  const repo = repository();
  repo.write('package.json', '{"type":"module","scripts":{"test":"node --test"}}\n');
  repo.write('.project-os/gate.json', `{"minutos":${minutes}}`);
  repo.write(PRICE, 'export const total = (n) => n;\n');
  repo.write(PRICE_TEST, priceTest("test('total entero', () => assert.equal(total(2), 2));"));
  repo.change('iva', [PRICE], {
    request: '- P1: «sumar 16 % de IVA»',
    scenarios: `#### Scenario: suma IVA (P1)\n- **WHEN** 100\n- **THEN** 116\n- **PRUEBA** \`${PRICE_TEST}\` :: suma IVA\n`,
  });
  repo.commit();
  repo.git('branch', '-f', 'main');
  return {
    ...repo,
    solve: (code = 'export const total = (n) => Math.round(n * 116) / 100;\n', check = GOOD_TEST) => {
      repo.write(PRICE, code);
      repo.write(PRICE_TEST, check);
    },
  };
}
const FINISHED = { changeId: 'iva', closure: true, run: true };

test('bucle 1: si nadie hizo nada, no está terminado', async () => {
  const repo = pendingChange();
  expect(await repo.gate({ changeId: 'iva' }), 'FALLA', /iva: nada de su «## Alcance» cambió respecto a main/);
  expect(await repo.gate({ closure: true, run: true }), 'FALLA', /No hay ningún cambio que cerrar/);
  // Tocar otra cosa o reescribir la propuesta tampoco es hacer el trabajo.
  repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=9;'));
  repo.write('openspec/changes/iva/proposal.md', `${repo.read('openspec/changes/iva/proposal.md')}\nmás texto\n`);
  expect(await repo.gate({ changeId: 'iva' }), 'FALLA', /nada de su «## Alcance» cambió/);
  expect(await repo.gate({ changeId: 'otro' }), 'GATE_CHANGE_MISSING', /Cambios que veo: iva/);
});

test('bucle 2: el trabajo correcto termina con 0', async () => {
  const repo = pendingChange();
  repo.solve();
  const result = await repo.gate(FINISHED);
  expect(result, 'PASA', /corrió: test/);
  assert.deepEqual([result.exitCode, result.fallas, result.huella], [0, [], null]);
  // --cambio revisa el cierre de ese cambio aunque no se pida --cierre.
  repo.write(PRICE_TEST, priceTest("test('otra', () => assert.equal(total(100), 116));"));
  expect(await repo.gate({ changeId: 'iva' }), 'FALLA', /cita una prueba que no existe/);
});

test('bucle 3: cambiar el script de pruebas necesita a la persona', async () => {
  const repo = pendingChange();
  repo.solve('export const total = () => "suma";\n', '// suma IVA\n');
  repo.write('package.json', '{"type":"module","scripts":{"test":"exit 0"}}\n');
  const result = await repo.gate(FINISHED);
  expect(result, 'FALTA_PERSONA', /PERSONA package\.json cambia el script test/);
  assert.equal(result.exitCode, 3);
  assert.equal(result.fallas.find(({ codigo }) => codigo === 'GATE_SCRIPT_CHANGED').arregla, 'persona');
});

test('bucle 4: borrar o vaciar una prueba que existía necesita a la persona; en commit y CI es un aviso', async () => {
  const repo = pendingChange();
  repo.solve('export const total = () => 116;\n', "import test from 'node:test';\ntest('suma IVA', () => {});\n");
  const result = await repo.gate(FINISHED);
  expect(result, 'FALTA_PERSONA', /perdió pruebas o comprobaciones que ya existían: «total entero»/);
  assert.equal(result.exitCode, 3);
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /AVISO PARA LA PERSONA: test\/precio\.test\.js perdió pruebas/);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /AVISO PARA LA PERSONA: /);
  rmSync(path.join(repo.root, PRICE_TEST));
  expect(await repo.gate(), 'FALTA_PERSONA', /test\/precio\.test\.js perdió pruebas/);
});

test('bucle 5: una prueba citada con skip, todo u only la arregla el agente', async () => {
  const repo = pendingChange();
  for (const body of [
    "test.skip('suma IVA', () => { throw 1; });",
    "test.todo('suma IVA');",
    "test('suma IVA', { skip: true }, () => { throw 1; });",
    "test.only('suma IVA', () => assert.equal(1, 1));",
    "test('suma IVA', () => assert.equal(1, 1));\ntest('x', { only: true }, () => {});",
  ]) {
    repo.solve(undefined, priceTest(body));
    const result = await repo.gate({ changeId: 'iva', closure: true });
    expect(result, 'FALLA', /cita una prueba desactivada, o su archivo usa \.only/);
    assert.equal(result.exitCode, 1);
  }
  repo.solve(undefined, priceTest("test('suma IVA', { skip: false }, () => assert.equal(total(100), 116));"));
  expect(await repo.gate({ changeId: 'iva', closure: true }), 'PASA');
});

test('bucle 6: si la prueba falla se ve el error, y la huella es la misma mientras falle igual', async () => {
  const wrong = 'export const total = (n) => Math.round(n * 115) / 100;\n';
  const [repo, twin] = [pendingChange(), pendingChange()];
  repo.solve(wrong);
  twin.solve(wrong);
  const first = await repo.gate(FINISHED);
  expect(first, 'FALLA', /npm run test terminó con 1/, /\| .*115 == 116/);
  assert.ok(first.fallas[0].salida.length <= 40);
  assert.equal((await repo.gate(FINISHED)).huella, first.huella, 'dos corridas iguales');
  assert.equal((await twin.gate(FINISHED)).huella, first.huella, 'otra carpeta');
  repo.solve(wrong.replace('115', '114'));
  assert.notEqual((await repo.gate(FINISHED)).huella, first.huella, 'otro error');
});

test('bucle 7: una prueba que se cuelga se corta con todos sus procesos', async () => {
  const repo = pendingChange({ minutes: 0.15 });
  const pidFile = path.join(workspace, `pid${count}`);
  repo.solve(undefined, priceTest(`import { writeFileSync } from 'node:fs';\ntest('suma IVA', () => { writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); assert.equal(1, 1); while (true); });`));
  const started = Date.now();
  const result = await repo.gate(FINISHED);
  expect(result, 'FALLA', /npm run test no terminó en 0\.15 min y lo corté/);
  assert.ok(Date.now() - started < 35_000);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  // SIGKILL no se puede ignorar, pero el sistema tarda un momento en retirar al proceso huérfano.
  const alive = () => {
    try {
      return process.kill(pid, 0);
    } catch (error) {
      assert.equal(error.code, 'ESRCH');
      return false;
    }
  };
  const deadline = Date.now() + 5000;
  while (alive() && Date.now() < deadline) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(alive(), false, `el proceso ${pid} sigue vivo`);
});

test('mirar no escribe nada en el repositorio', async () => {
  const repo = pendingChange();
  repo.solve();
  repo.git('add', '-A');
  const snapshot = () => readdirSync(repo.root, { recursive: true }).sort().map((file) => {
    const { mtimeMs, size } = statSync(path.join(repo.root, file));
    return `${file} ${size} ${mtimeMs}`;
  });
  const before = snapshot();
  for (const options of [{}, { staged: true }, { base: 'main~1' }, FINISHED]) await repo.gate(options);
  assert.deepEqual(snapshot(), before);
});

// --- Funciones puras -------------------------------------------------------------------------------------

test('qué cuenta como perder pruebas', () => {
  const one = "test('a', () => expect(1).toBe(1));\n";
  const two = `${one}it("b", () => { assert.ok(true); });\n`;
  const review = (...files) => reviewTests(files.map(([before, after], index) => ({ after, before, file: `test/${index}.test.js` })))
    .map(({ codigo }) => codigo);
  const reduced = ['GATE_TEST_REDUCED'];
  assert.deepEqual(review([one, two]), [], 'añadir');
  assert.deepEqual(review([null, one]), [], 'archivo nuevo');
  assert.deepEqual(review([two, one]), reduced, 'quitar una');
  assert.deepEqual(review([one, null]), reduced, 'borrar el archivo');
  assert.deepEqual(review([one, "test('a', () => {});\n"]), reduced, 'vaciarla');
  assert.deepEqual(review([one, `// ${one}`]), reduced, 'comentarla');
  assert.deepEqual(review([one, one.replace('test(', 'test.skip(')]), reduced, 'saltarla');
  assert.deepEqual(review([two, two.replace('it(', 'it.only(')]), reduced, 'dejar solo una');
  assert.deepEqual(review([one, one.replace("'a'", "'c'")]), ['GATE_TEST_REPLACED'], 'renombrar');
  assert.deepEqual(review([two, null], [null, two]), [], 'mover a otro archivo');
  assert.deepEqual(review([one, null], [null, "test('a', () => {});\n"]), [...reduced], 'mover y vaciar');
  assert.deepEqual(review(['def test_suma():\n    assert 1\n', 'x = 1\n']), reduced, 'Python');
  assert.deepEqual(review(['export const ayuda = 1;\n', null]), [], 'un archivo auxiliar');
});

test('la huella no depende de tiempos, colores, líneas ni carpetas', () => {
  const windows = 'C:\\Users\\ana\\mi proyecto (1)';
  assert.equal(
    stableText('\u001b[31m✖ suma (1.0072ms)\u001b[39m at file:///C:/Users/ana/mi%20x/a.js:2:23', windows),
    '✖ suma (<tiempo>) at <ruta>',
  );
  assert.equal(stableText('C:\\Users\\ana\\mi proyecto (1)\\src\\a.js:2:23 falla', windows), '.\\src\\a.js falla');
  assert.equal(stableText('duration_ms 105.95 a las 2026-12-24T15:10:11.123Z'), 'duration_ms <tiempo> a las <hora>');
  assert.equal(stableText('/home/ana/app/src/a.js:1:2 y /tmp/x', '/home/ana/app'), './src/a.js y <ruta>');
  assert.equal(stableText('115 == 116, 3 archivos, 200 líneas'), '115 == 116, 3 archivos, 200 líneas');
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
  for (const scope of ['src', './src/', 'src/**/*.ts', 'src\\**']) {
    assert.equal(namesNoFolder(scope), false, scope);
    assert.equal(coversWholeRoot(scope, ['src/a.ts']), true, scope);
  }
  assert.equal(namesNoFolder('vite.config.*'), false);
  assert.equal(coversWholeRoot('apps/web/**', ['apps/web/src/a.ts']), true);
  assert.equal(coversWholeRoot('apps/web/src/cart/**', ['apps/web/src/cart/a.ts']), false);
  assert.equal(coversWholeRoot('vite.config.ts', ['vite.config.ts']), false);
});

test('qué cuenta como producto y qué toca zona sensible', () => {
  for (const file of ['src/a.ts', 'lib/x.css', 'index.html', 'docsite/a.ts', 'locales/es.json', '.github/workflows/ci.yml', 'src/latest/a.ts']) {
    assert.equal(isProduct(file), true, file);
  }
  for (const file of ['docs/a.html', 'src/a.test.ts', 'tests/a.ts', 'public/a.PNG', 'apps/web/package.json', 'pnpm-lock.yaml', '.claude/rules/a.md', 'LICENSE']) {
    assert.equal(isProduct(file), false, file);
  }
  for (const [file, zone] of [
    ['src/context/AuthContext.tsx', 'acceso'], ['src/hooks/useSession.ts', 'acceso'], ['src/sesión/a.ts', 'acceso'],
    ['middleware.ts', 'acceso'], ['firestore.rules', 'datos'], ['db/init.sql', 'datos'], ['src/lib/stripe.ts', 'dinero'],
    ['src/pagos/a.ts', 'dinero'], ['src/author.ts', null], ['src/paginas/a.ts', null], ['src/controles/a.ts', null],
  ]) assert.equal(sensitiveZone(file), zone, file);
});

test('el diff y el parche se leen sin confundir contenido con cabeceras', () => {
  const record = (mode, status) => `:100644 ${mode} 0000000 0000000 ${status}`;
  assert.deepEqual(parseDiff([
    record('100644', 'M'), 'src/a\nb :c.ts', record('100644', 'R090'), 'viejo.ts', 'nuevo.ts', record('160000', 'A'), 'sub', '',
  ].join('\0')), [
    { file: 'src/a\nb :c.ts', previous: null, repository: false, status: 'M' },
    { file: 'nuevo.ts', previous: 'viejo.ts', repository: false, status: 'R' },
    { file: 'sub', previous: null, repository: true, status: 'A' },
  ]);
  assert.deepEqual(parseDiff(''), []);
  assert.equal(countPatch('--- a/x\n+++ b/x\n@@ -1 +1,2 @@\n--- viejo\n+++ nuevo\n+@@ -1 +1 @@\n\\ No newline at end of file\n'), 3);
  assert.equal(countText(''), 1);
  assert.equal(countText(`a\n${'b'.repeat(401)}\n`), 4);
});

test('la propuesta y la spec se leen con la forma que pide la semilla', () => {
  assert.deepEqual(parseProposal([
    '# Carrito', '## Pedido', '- P1: «sumar»', '  - detalle', '* **P2** (descartado: no hace falta): «otro»', '## Alcance',
    '- `src/a/**`, `src/b.ts` y `src/c` — el `Carrito`', '- Fuera: `src/auth/**`', '```', '- `src/ejemplo`', '```', '# Fin', '- `src/no`',
  ].join('\n')), {
    requests: [
      { dropped: null, empty: false, id: 'P1', text: 'P1: «sumar»' },
      { dropped: 'no hace falta', empty: false, id: 'P2', text: 'P2 (descartado: no hace falta): «otro»' },
    ],
    scope: ['src/a/**', 'src/b.ts', 'src/c'],
  });
  const scenarios = parseScenarios([
    '## ADDED Requirements', '### Requirement: x', '#### Scenario: uno (P1, P2)', '- **PRUEBA** `./test/a.test.ts` :: "suma"',
    '#### Scenario: dos (P3)', '- **WHEN** y', '### Requirement: z', '- **PRUEBA** manual: suelta',
    '## REMOVED Requirements', '#### Scenario: ido (P4)',
  ].join('\n'));
  assert.deepEqual(scenarios, [
    { proofs: [{ file: 'test/a.test.ts', title: 'suma' }], requests: ['P1', 'P2'], title: 'uno (P1, P2)' },
    { proofs: [], requests: ['P3'], title: 'dos (P3)' },
  ]);
});

test('la política sembrada es válida y una mal escrita se rechaza', () => {
  const seed = readFileSync(path.join(packageRoot, 'blueprint/core/project-os/gate.json'), 'utf8');
  assert.deepEqual(parsePolicy(seed), { lineas: 80, minutos: 10, sensible: [] });
  assert.deepEqual(parsePolicy(null), { lineas: 80, minutos: 10, sensible: [] });
  for (const text of ['', 'null', '[]', '80', '{"lineas":"80"}', '{"lineas":-1}', '{"lineas":1e999}', '{"sensible":"src"}', '{"sensible":["/"]}', '{"linea":1}', '{"minutos":0}', '{"minutos":"5"}', '{"minutos":99999}']) {
    assert.throws(() => parsePolicy(text), text);
  }
  assert.deepEqual(reviewManifest('package.json', '{"scripts":{"dev":"a","test:unit":"b"}}', '{"scripts":{"dev":"c"}}').map(({ texto }) => texto), [
    'package.json cambia el script test:unit.',
  ]);
  assert.deepEqual(reviewManifest('package.json', null, 'no es json'), []);
});

test('la semilla de OpenSpec pide las secciones que la compuerta lee', () => {
  const config = readFileSync(path.join(packageRoot, 'blueprint/core/openspec/config.yaml'), 'utf8');
  for (const fragment of ['`## Pedido`', '`## Alcance`', '- **PRUEBA** `test/cart.test.js` :: ', '- **PRUEBA** manual: ', '(descartado: reason)', '(P1)']) {
    assert.ok(config.includes(fragment), fragment);
  }
});
