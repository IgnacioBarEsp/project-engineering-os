import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync, chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { countPatch, countText, parseDiff, stableText } from '../src/gate-git.mjs';
import {
  gateText, isProduct, matchesScope, namesNoFolder, parseProposal, parseScenarios,
  readPolicy, reviewManifest, reviewTests, runGate, sensitiveZone, testShape,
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

function clean(result) {
  expect(result, 'PASA');
  assert.deepEqual(result.avisos, []);
}

function runCommand(root, ...args) {
  return spawnSync(process.execPath, [cli, 'gate', '--target', root, ...args], { cwd: root, encoding: 'utf8', env });
}

// --- Trabajo normal: no estorba --------------------------------------------------------------------------

test('editar el README pasa', async () => {
  const repo = repository();
  repo.write('README.md', '# otro\n');
  expect(await repo.gate(), 'PASA', /· 0 de 80 líneas sin anotar/);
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
  expect(await repo.gate({ staged: true }), 'PASA', /· 0 de 80 líneas sin anotar/);
  const long = repository();
  long.write('src/Largo.tsx', lines(300));
  long.commit();
  long.git('branch', '-f', 'main');
  long.git('mv', 'src/Largo.tsx', 'src/Extenso.tsx');
  appendFileSync(path.join(long.root, 'src/Extenso.tsx'), 'una mas\n');
  long.git('add', '-A');
  expect(await long.gate({ staged: true }), 'PASA', /· 1 de 80 líneas sin anotar/);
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
  expect(await repo.gate(), 'PASA', /· 5 de 80 líneas sin anotar/);
});

test('reindentar un bloque no suma líneas', async () => {
  const repo = repository();
  for (const name of COMPONENTS) repo.write(`src/components/${name}.tsx`, component(name).replaceAll('export', '    export'));
  repo.write('src/components/Pie.tsx', `if (listo) {\n${component('Pie').replaceAll('export', '  export')}}\n`);
  expect(await repo.gate(), 'PASA', /· 2 de 80 líneas sin anotar/);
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
  expect(await repo.gate(), 'PASA', /Primer commit/, /^PASA · /m);
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /Primer commit/);
});

test('acentos y espacios en la ruta: se miden y se pueden cubrir', async () => {
  const repo = repository();
  repo.write('src/páginas/señal nueva.tsx', 'x\n');
  expect(await repo.gate(), 'PASA', /· 1 de 80 líneas sin anotar/);
  repo.write('src/páginas/señal nueva.tsx', lines(200));
  expect(await repo.gate(), 'FALLA', /src\/páginas\/señal nueva\.tsx/);
  repo.change('señal', ['src/páginas/**']);
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'PASA', /· 0 de 80 líneas sin anotar/);
});

test('cinco componentes generados sin cambio se rechazan, y pasan con el cambio que los cubre', async () => {
  const repo = repository();
  for (const name of ['a', 'b', 'c', 'd', 'e']) repo.write(`src/components/ui/${name}.tsx`, lines(60));
  expect(await repo.gate(), 'FALLA', /Desde main cambiaron 300 líneas que no están anotadas en ningún pedido \(máximo 80\)/, /Qué hacer: dile al agente/);
  repo.change('ui', ['src/components/ui/**']);
  expect(await repo.gate(), 'PASA', /cambios: ui cubre 300 líneas/);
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
  expect(await repo.gate(), 'PASA', /cambios: a cubre 200 líneas, b cubre 200 líneas/);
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
  expect(await repo.gate({ staged: true }), 'PASA', /· 1 de 80 líneas sin anotar/);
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
  expect(await repo.gate({ closure: true }), 'PASA', /· 5 de 80 líneas sin anotar/);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /· 5 de 80 líneas sin anotar/);
  // Sin autocrlf, un editor que cambia el fin de línea tampoco reescribe el archivo entero.
  const plain = repository();
  plain.write('src/auth.ts', lines(5));
  plain.commit();
  plain.git('branch', '-f', 'main');
  plain.write('src/components/Pie.tsx', component('Pie').replaceAll('\n', '\r\n'));
  plain.write('src/auth.ts', lines(5).replaceAll('\n', '\r\n'));
  expect(await plain.gate(), 'PASA', /· 0 de 80 líneas sin anotar/);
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
  assert.deepEqual((await repo.gate()).avisos, []);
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

test('en main sin remoto avisa solo si no hay nada que revisar, y dice cómo mirarlo', async () => {
  const repo = repository({ branch: 'main' });
  const notice = /AVISO Estás en main, sin remoto: solo miro lo que no tiene commit\. Para revisar el último commit: gate --base HEAD~1\./;
  const silent = async (options) => assert.ok(!(await repo.gate(options)).avisos.some(({ codigo }) => codigo === 'GATE_COMMITTED_UNSEEN'));
  repo.write('src/x.ts', lines(30));
  await silent();
  repo.git('add', '-A');
  await silent({ staged: true });
  repo.change('carrito', ['src/cart/**']);
  repo.write('src/cart/a.ts', lines(200));
  repo.commit();
  expect(await repo.gate(), 'PASA', notice);
  expect(await repo.gate({ base: 'HEAD~1' }), 'PASA', /carrito cubre 200 líneas/);
  // Quien pide cerrar tiene que saber por qué no ve su trabajo, aunque haya otra cosa sin commit.
  repo.write('src/x.ts', lines(31));
  await silent();
  for (const options of [{ changeId: 'carrito' }, { closure: true }]) {
    assert.ok((await repo.gate(options)).avisos.some(({ codigo }) => codigo === 'GATE_COMMITTED_UNSEEN'));
  }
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
    [['--base', ''], /No sé cuál es la rama principal/],
    [['--base='], /No sé cuál es la rama principal/],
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
  assert.match(human.stdout, /^FALLA Desde main cambiaron 200 líneas[^\n]+src\/inventado\.ts\.\n {6}Qué hacer: [^\n]+\nFALLA · /);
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
  assert.match(runCommand(repo.root, '--base', 'main', '--run').stdout, /Hay trabajo sin commit y esta revisión no lo mira, aunque los comandos corrieron con él/);
  repo.commit();
});

const site = (scripts, name = 'site') => JSON.stringify({ name, scripts });
const [GREEN, RED] = ['node -e 0', 'node -e "process.exit(3)"'];

test('--run corre las pruebas de la subcarpeta que cambió, y nunca dice que no las hay', async () => {
  const repo = repository({ scripts: {} });
  repo.write('site/package.json', site({ lint: RED, test: 'node --test' }));
  repo.write('site/src/esm/package.json', '{"type":"module"}');
  repo.write('site/src/a.js', '1;\n');
  repo.write('site/test/fixtures/app/package.json', site({ test: RED }));
  repo.write('mi api/package.json', site({ test: RED }));
  repo.write('mi api/a.js', '1;\n');
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.change('sitio', ['site/**'], { scenarios: SCENARIO.replace('test/cart', 'site/test/cart') });
  repo.write('site/src/esm/b.js', '2;\n');
  repo.write('site/test/fixtures/app/a.js', '2;\n');
  repo.write('mi api/README.md', '# otro\n');
  const cart = (value) => repo.write('site/test/cart.test.js', `const test = require('node:test');\ntest('suma dos productos', () => { require('node:assert').equal(1 + 1, ${value}); });\n`);
  cart(3);
  repo.commit();
  const all = { base: 'main', closure: true, run: true };
  const broken = await repo.gate(all);
  expect(broken, 'FALLA', /FALLA npm run test \(site\) terminó con 1/, /\| (?:✖|not ok \d+ -) suma dos productos/, /Qué hacer: arréglalo y repite\.\n/, /corrió: test \(site\) ·/);
  assert.doesNotMatch(broken.text, /no tiene pruebas|No corrí/);
  cart(2);
  repo.commit();
  const passing = await repo.gate(all);
  clean(passing);
  assert.deepEqual(passing.corrio, ['test (site)'], 'ni el lint de site, ni la carpeta de ejemplo, ni la que solo cambió un documento');
  assert.equal((await repo.gate({ base: 'main' })).corrio.length, 0, 'sin --run no corre nada');
  // Sacar un archivo de la carpeta también la cambia. Sin instalar, dice cómo.
  repo.git('mv', 'mi api/a.js', 'src/a.js');
  const install = async (...expected) => {
    const moved = await repo.gate({ run: true, staged: true });
    expect(moved, 'FALLA', /npm run test \(mi api\) terminó con 3/, ...expected);
    if (expected.length === 0) assert.doesNotMatch(moved.text, /falta instalar/);
  };
  await install(); // Sin nada que instalar no se dice.
  repo.write('mi api/package.json', JSON.stringify({ dependencies: { zod: '4' }, name: 'api', scripts: { test: RED } }));
  for (const [lock, tool] of [[null, 'npm'], ['yarn.lock', 'yarn'], ['pnpm-lock.yaml', 'pnpm']]) {
    if (lock) repo.write(`mi api/${lock}`, '');
    await install(new RegExp(`Qué hacer: arréglalo y repite\\. Si falta instalar lo que usa, corre «${tool} install» dentro de «mi api»; en la CI va en el paso «Instalar»\\.`));
  }
  repo.write('mi api/node_modules/a.js', '1;\n');
  repo.write('package.json', JSON.stringify({ dependencies: { zod: '4' }, name: 'web', scripts: { test: RED } }));
  await install();
});

test('--run junta las pruebas de la raíz y las de cada paquete que cambió, sin repetir la que la raíz ya nombra', async () => {
  const repo = repository({ scripts: {} });
  repo.write('packages/a/package.json', site({ test: GREEN }, 'a'));
  repo.write('packages/b/package.json', site({ test: RED }, 'b'));
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.write('packages/a/x.js', '1;\n');
  // Ni una dependencia ni una carpeta que solo empieza igual.
  repo.write('packages/a/node_modules/lib/package.json', site({ test: RED }, 'lib'));
  repo.git('add', '-f', 'packages/a/node_modules');
  repo.write('packages/b-viejo/x.js', '1;\n');
  for (const [script, ran] of [
    ['node -e 0 test --prefix packages/a', ['test']],
    ['node -e 0 && node -e 0 test --workspace=./packages/a/', ['test']],
    ['node -e 0 -- -C packages/a test', ['test']],
    // Correr otra cosa ahí, nombrarla de pasada, otra carpeta o perder su fallo no es correr sus pruebas.
    ['node -e 0 lint --prefix packages/a && node -e 0 test', ['test', 'test (packages/a)']],
    ['node -e 0 test packages/a', ['test', 'test (packages/a)']],
    ['node -e 0 test --prefix packages', ['test', 'test (packages/a)']],
    ['node -e 0 test --prefix packages/a ; node -e 0', ['test', 'test (packages/a)']],
    ['node -e 0 test --prefix packages/a || true', ['test (packages/a)']],
    ['echo test --prefix packages/a', ['test (packages/a)']],
    ['node -e 0 -- test --dir ./', ['test', 'test (packages/a)']],
    [undefined, ['test (packages/a)']],
  ]) {
    repo.write('package.json', JSON.stringify({ name: 'web', scripts: { test: script }, workspaces: ['packages/*'] }));
    const result = await repo.gate({ run: true });
    expect(result, 'PASA');
    assert.deepEqual(result.corrio, ran, result.text);
    assert.doesNotMatch(result.text, /no tiene pruebas/);
  }
  // La raíz puede correrlas con otro nombre. Si ese comando no existe ahí, o no comprueba nada, no las corre.
  for (const [own, covered, name = 'test:unit'] of [[{ 'test:unit': GREEN }, true], [{ 'test:otra': GREEN }, false], [{ 'test:unit': 'echo ok' }, false], [{ 'test:unit': GREEN, testigo: GREEN }, false, 'testigo']]) {
    repo.write('package.json', site({ test: `node -e 0 ${name} --if-present --prefix packages/a` }));
    repo.write('packages/a/package.json', site(own, 'a'));
    repo.commit();
    repo.git('branch', '-f', 'main');
    repo.write('packages/a/x.js', `${Object.entries(own)};\n`);
    const result = await repo.gate({ run: true });
    expect(result, 'PASA');
    assert.deepEqual(result.corrio, ['test']);
    assert.equal(/No corrí las pruebas de packages\/a/.test(result.text), !covered, result.text);
  }
  // Una carpeta nueva, todavía sin git add, también.
  repo.write('nueva/package.json', site({ test: RED }));
  expect(await repo.gate({ run: true }), 'FALLA', /npm run test \(nueva\) terminó con 3/);
});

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
  expect(await repo.gate({ changeId: 'iva' }), 'FALLA', /iva: nada de su «## Alcance» cambió/);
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
  expect(result, 'FALTA_PERSONA', /PERSONA En package\.json el comando «test» pasó de node --test a exit 0/, /FALLA No corrí test\/precio\.test\.js: el comando «test» de package\.json no comprueba nada: «exit 0»/);
  assert.equal(result.exitCode, 3);
  assert.equal(result.fallas.find(({ codigo }) => codigo === 'GATE_SCRIPT_CHANGED').arregla, 'persona');
});

test('bucle 4: borrar o vaciar una prueba que existía necesita a la persona; en commit y CI es un aviso', async () => {
  const repo = pendingChange();
  repo.solve('export const total = () => 116;\n', "import test from 'node:test';\ntest('suma IVA', () => {});\n");
  const result = await repo.gate(FINISHED);
  expect(result, 'FALTA_PERSONA', /PERSONA Se quitó la prueba «total entero» \(test\/precio\.test\.js\)/, /Qué hacer: ¿fue a propósito\? Si sí, haz el commit/);
  assert.equal(result.exitCode, 3);
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /AVISO PARA LA PERSONA: Se quitó la prueba «total entero»/);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /AVISO PARA LA PERSONA: /);
  rmSync(path.join(repo.root, PRICE_TEST));
  expect(await repo.gate(), 'FALTA_PERSONA', /PERSONA Se quitó la prueba «suma IVA»/);
});

test('bucle 5: una prueba citada con skip, todo u only la arregla el agente', async () => {
  const repo = pendingChange();
  for (const body of [
    "test.skip('suma IVA', () => { throw 1; });",
    "test.todo('suma IVA');",
    "test('suma IVA', { skip: true }, () => { throw 1; });",
    "test('suma IVA', () => assert.equal(1, 1));\ntest('x', { only: true }, () => {});",
  ]) {
    repo.solve(undefined, priceTest(body));
    const result = await repo.gate({ changeId: 'iva', closure: true });
    expect(result, 'FALLA', /cita una prueba desactivada/);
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
  repo.solve(undefined, priceTest(`import { writeFileSync } from 'node:fs';\ntest('suma IVA', () => { writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); assert.equal(1, 1); while (process.uptime() < 60); });`)); // Con tope: si la suite muere, esto no queda vivo.
  const started = Date.now();
  const result = await repo.gate(FINISHED);
  expect(result, 'FALLA', /npm run test no terminó en 0\.15 min y lo corté/, /vale cuando ese cambio está en la rama principal/);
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

// --- Un día normal ---------------------------------------------------------------------------------------

test('cinco ajustes de un día normal, uno por commit, salen en verde; una función mediana también, con su cambio', async () => {
  const repo = repository();
  const colors = (tone) => lines(30, `  --color: #${tone};`);
  repo.write('src/styles/global.css', colors('111'));
  repo.write('messages/es.json', lines(40, '"hola":'));
  repo.write('src/components/LoginButton.tsx', component('LoginButton'));
  repo.commit();
  repo.git('branch', '-f', 'main');
  const edit = (file, amount) => repo.write(file, repo.read(file).split('\n').map((line, index) => (index < amount ? `${line} // nuevo` : line)).join('\n'));
  for (const [file, amount] of [
    ['src/styles/global.css', 15], ['src/components/Hero.tsx', 10], ['messages/es.json', 12], ['src/components/LoginButton.tsx', 1], ['src/components/Pie.tsx', 8],
  ]) {
    edit(file, amount);
    expect(await repo.gate(), 'PASA');
    repo.git('add', '-A');
    expect(await repo.gate({ staged: true }), 'PASA', new RegExp(`· ${amount} de 80 líneas sin anotar`));
    repo.commit();
    expect(await repo.gate({ base: 'main', closure: true }), 'PASA');
  }
  repo.change('carrito', ['src/cart/**']);
  repo.write('src/cart/total.ts', lines(250));
  repo.write('test/cart.test.js', TEST_FILE);
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /· 0 de 80 líneas sin anotar · cambios: carrito cubre 250 líneas/);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /· 46 de 80 líneas sin anotar/);
});

test('el límite son 80 líneas cambiadas: editar una cuenta una', async () => {
  const repo = repository();
  repo.write('src/largo.ts', lines(200));
  repo.commit();
  repo.git('branch', '-f', 'main');
  repo.write('src/largo.ts', `${lines(80, 'otra')}${lines(200).split('\n').slice(80).join('\n')}`);
  expect(await repo.gate(), 'PASA', /· 80 de 80 líneas sin anotar/);
  repo.write('src/largo.ts', `${lines(81, 'otra')}${lines(200).split('\n').slice(81).join('\n')}`);
  expect(await repo.gate(), 'FALLA', /cambiaron 81 líneas/);
});

test('un pase anterior sin anotar no contamina los commits que siguen', async () => {
  const repo = repository();
  repo.write('src/previo.ts', lines(300));
  repo.commit();
  repo.write('README.md', '# otro\n');
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /AVISO En esta rama llevas 300 de 80 líneas sin anotar; la CI lo pedirá al unir/);
});

test('en una pantalla de acceso, hasta 10 líneas es un aviso; en su lógica, una falla', async () => {
  const repo = repository();
  repo.write('src/components/LoginForm.tsx', lines(10));
  repo.write('src/styles/login.css', lines(20));
  repo.write('locales/es/login.json', lines(20));
  expect(await repo.gate(), 'PASA', /AVISO src\/components\/LoginForm\.tsx tiene que ver con cómo entra la gente a tu web\. Son pocas líneas/);
  repo.write('src/components/LoginForm.tsx', lines(11));
  expect(await repo.gate(), 'FALLA', /FALLA src\/components\/LoginForm\.tsx tiene que ver/, /pide al agente que anote qué cambia y cómo se comprueba/);
  repo.write('src/components/LoginForm.tsx', lines(1));
  repo.write('src/lib/login.ts', 'x\n');
  expect(await repo.gate(), 'FALLA', /FALLA src\/lib\/login\.ts/);
});

test('instalar PEOS en un proyecto que ya existía no cuenta como código nuevo, y editar lo sembrado sí', async () => {
  const repo = repository();
  rmSync(path.join(repo.root, '.gitignore'));
  for (const file of ['package.json', 'README.md']) repo.git('rm', '-q', file);
  repo.commit();
  repo.git('branch', '-f', 'main');
  const result = spawnSync(process.execPath, [cli, 'bootstrap', '--target', repo.root], { encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  const { files } = JSON.parse(repo.read('.project-constructor/state.json'));
  const seeded = Object.keys(files).filter(isProduct);
  assert.ok(seeded.length > 0, 'la semilla trae algún archivo que cuenta como producto');
  expect(await repo.gate(), 'PASA', /· 0 archivo\(s\) de producto · 0 de 80/);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /· 0 archivo\(s\) de producto · 0 de 80/);
  repo.write(seeded[0], `${repo.read(seeded[0])}\nalgo más\n`);
  expect(await repo.gate(), 'PASA', /· 1 archivo\(s\) de producto/);
});

test('un proyecto sin pruebas: un ajuste avisa; un cambio que no dice cómo se comprueba a mano no pasa', async () => {
  for (const [scripts, code, verdict, message] of [
    [{}, 'GATE_TEST_MISSING', 'FALTA_PERSONA', /No inventes una: pregunta a la persona si quiere agregarlas/i],
    [{ test: 'exit 0' }, 'GATE_TEST_HOLLOW', 'FALLA', /no comprueba nada: «exit 0»/],
  ]) {
    const repo = repository({ scripts });
    repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=9;'));
    const small = await repo.gate({ run: true });
    expect(small, 'PASA', message);
    assert.ok(small.avisos.some(({ codigo }) => codigo === code));
    repo.change('pie', ['src/components/Pie.tsx']);
    const declared = await repo.gate({ run: true });
    expect(declared, verdict, message);
    assert.equal(declared.fallas[0].codigo, code);
    repo.change('pie', ['src/components/Pie.tsx'], { scenarios: SCENARIO.replace(/\n- \*\*PRUEBA.*/, '') });
    const silent = await repo.gate({ run: true });
    assert.ok(silent.fallas.some(({ codigo }) => codigo === code), 'no decir cómo se comprueba no es decir que a mano');
  }
  // Sin pruebas, los otros comandos de la raíz corren igual.
  const built = repository({ scripts: { build: RED } });
  built.write('src/components/Pie.tsx', 'x\n');
  expect(await built.gate({ run: true }), 'FALLA', /npm run build terminó con 3/, /AVISO Este proyecto no tiene pruebas automáticas/);
  const manual = repository({ scripts: {} });
  manual.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=9;'));
  manual.change('pie', ['src/components/Pie.tsx'], { scenarios: SCENARIO.replace(/`test.*/, 'manual: se ve bien') });
  expect(await manual.gate({ changeId: 'pie', closure: true, run: true }), 'PASA', /AVISO Este proyecto no tiene pruebas automáticas/);
});

test('un commit vacío o solo de documentos no tiene nada que cerrar, y un cambio de solo documentos no pide pruebas', async () => {
  const repo = repository({ scripts: {} });
  repo.git('commit', '-q', '--allow-empty', '-m', 'publicar otra vez');
  expect(await repo.gate({ base: 'main', closure: true, run: true }), 'PASA', /No cambió código de producto: no hay nada que cerrar/);
  repo.write('docs/guia.md', lines(20));
  repo.change('guia', ['docs/**'], { scenarios: SCENARIO.replace(/`test.*/, 'manual: se entiende') });
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true, run: true }), 'PASA', /nada que cerrar/);
  const asked = await repo.gate({ base: 'main', changeId: 'guia', closure: true, run: true });
  expect(asked, 'PASA', /SIN PROBAR POR MÁQUINA/, /no corrí ningún comando/);
  assert.doesNotMatch(asked.text, /nada que cerrar/, 'con --cambio sí se revisa el cierre');
});

test('el proyecto puede decir cuál es su rama principal, y --base avisa de lo que no mira', async () => {
  const repo = repository();
  repo.git('branch', '-m', 'main', 'desarrollo');
  repo.write('.project-os/gate.json', '{"rama":"desarrollo"}');
  repo.write('src/x.ts', lines(5));
  expect(await repo.gate(), 'PASA', /contra desarrollo/);
  repo.commit();
  repo.write('src/sin-guardar.ts', lines(500));
  expect(await repo.gate({ base: 'desarrollo' }), 'PASA', /AVISO Hay trabajo sin commit y esta revisión no lo mira\./);
  // Tras un `git clone` la rama se nombra como la conoce la persona, no `origin/HEAD`.
  const cloned = repository();
  cloned.git('update-ref', 'refs/remotes/origin/principal', 'main');
  cloned.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/principal');
  cloned.write('src/x.ts', lines(90));
  expect(await cloned.gate(), 'FALLA', /Desde origin\/principal cambiaron 90 líneas/);
  // Manda lo que dice la rama base, no lo que proponga el trabajo.
  const other = repository();
  other.git('branch', 'vieja');
  other.write('.project-os/gate.json', '{"rama":"main"}');
  other.commit();
  other.git('branch', '-f', 'main');
  other.write('.project-os/gate.json', '{"rama":"vieja"}');
  expect(await other.gate(), 'PASA', /contra main/);
  other.write('.project-os/gate.json', '{"rama":"no-existe"}');
  other.git('branch', '-m', 'main', 'otra');
  expect(await other.gate(), 'GATE_BASE_MISSING', /No encuentro «no-existe»/);
});

// --- Un cambio cubre solo lo que este trabajo anota --------------------------------------------------------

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

// --- Pedidos -----------------------------------------------------------------------------------------------

test('un pedido que desaparece, cambia o se descarta lo decide la persona', async () => {
  const repo = repository();
  const ask = (request) => repo.change('carrito', ['src/cart/**'], { request });
  ask('- P1: «que sume»\n- P2: «que cobre el envío»');
  repo.commit();
  repo.git('branch', '-f', 'main');
  const lost = /Desapareció un pedido de «carrito»: P2: «que cobre el envío»/;
  ask('- P1: «que sume»');
  const result = await repo.gate();
  expect(result, 'FALTA_PERSONA', lost, /pide que devuelvan P2/);
  assert.equal(result.exitCode, 3);
  // Hacer commit no lo da por bueno: para eso está «descartado».
  repo.commit();
  expect(await repo.gate(), 'FALTA_PERSONA', lost);
  expect(await repo.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: Desapareció/);
  ask('- P1: «que reste»\n- P2: «que cobre el envío»');
  expect(await repo.gate(), 'FALTA_PERSONA', /Cambió un pedido de «carrito»: decía P1: «que sume» y ahora dice P1: «que reste»/);
  repo.commit();
  expect(await repo.gate(), 'FALTA_PERSONA', /Cambió un pedido de «carrito»/);
  expect(await repo.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: Cambió un pedido/);
  repo.git('branch', '-f', 'main');
  // Dar formato no cambia lo pedido, y borrar la carpeta del cambio pierde sus pedidos.
  ask('1. **P1**: que reste\n2. **P2** — que cobre el envío');
  expect(await repo.gate(), 'PASA');
  rmSync(path.join(repo.root, 'openspec/changes/carrito'), { recursive: true });
  expect(await repo.gate(), 'FALTA_PERSONA', /Desapareció un pedido de «carrito»: P1/);
});

test('un pedido se entiende con sangría, numerado, en negrita o en un párrafo, y nada se pierde en silencio', () => {
  const read = (text) => {
    const { requests, unread } = parseProposal(`## Pedido\n${text}\n\n## Alcance\n- \`src/a\`\n`);
    return [requests.map(({ dropped, id, words }) => `${id} ${words}${dropped ? ` / ${dropped}` : ''}`), unread];
  };
  for (const [text, ids, unread = []] of [
    ['- P1: «a»\n  - P2: «b»', ['P1 a', 'P2 b']],
    ['1. P1: a\n2) P2: b', ['P1 a', 'P2 b']],
    ['**P1**: a\n\n- **P2:** b', ['P1 a', 'P2 b']],
    ['P1: «a»; P2: «b»', ['P1 a', 'P2 b']],
    ['- P1: «a»\n  y también\n  - con esto', ['P1 a y también con esto']],
    ['- P1: a\n- que recuerde', ['P1 a'], ['- que recuerde']],
    ['- P1: a\n### Después\n- P2: b', ['P1 a', 'P2 b'], ['### Después']],
    ['- P1: a\n\n## Pedido nuevo\n- P2: b', ['P1 a', 'P2 b']],
    ['- ~~P1: a~~ (descartado: x)', ['P1 a / x']],
    ['- P1: «lo descartado: que vuelva»', ['P1 lo descartado que vuelva']],
  ]) assert.deepEqual(read(text), [ids, unread], text);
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

// Cada fila: texto, lo que permite, lo que prohíbe y lo que queda en duda.
function assertScope(rows) {
  for (const [text, scope, forbidden = '', doubtful = ''] of rows) {
    const read = parseProposal(`## Alcance\n${text}\n`);
    const paths = [read.scope, read.forbidden.map(({ path: file }) => file), read.doubtful.flatMap((item) => item.paths)];
    assert.deepEqual(paths.map((names) => names.join(' ')), [scope, forbidden, doubtful], text);
  }
}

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

test('tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover', async () => {
  const line = '- No tocar: `src/legado/**`';
  const loop = { changeId: 'web' };
  const start = () => {
    const repo = repository();
    repo.write('src/legado/viejo.ts', lines(10));
    repo.write('src/legado/otro.ts', lines(10, 'otra'));
    repo.commit();
    repo.git('branch', '-f', 'main');
    const limit = (text) => repo.change('web', ['src/**', 'test/**'].concat(text), { request: '- P1: «que sume»' });
    const write = (text) => { limit([]); repo.write(PROPOSAL_FILE, repo.read(PROPOSAL_FILE).replace('- `test/**`\n', `- \`test/**\`\n${text}\n`)); };
    write(line);
    repo.write('src/total.ts', lines(5));
    repo.write('test/cart.test.js', "test('suma dos productos', () => { assert.equal(1, 1); });\n");
    return { ...repo, limit: write };
  };
  const PROPOSAL_FILE = 'openspec/changes/web/proposal.md';
  // El trabajo normal no gana ni un aviso.
  const normal = start();
  clean(await normal.gate(loop));
  normal.commit();
  clean(await normal.gate(loop));
  for (const [act, names] of [
    [(repo) => repo.write('src/legado/pagina.js', 'x\n'), 'src/legado/pagina\\.js'],
    [(repo) => repo.write('src/legado/viejo.ts', lines(11)), 'src/legado/viejo\\.ts'],
    [(repo) => rmSync(path.join(repo.root, 'src/legado/viejo.ts')), 'src/legado/viejo\\.ts'],
    [(repo) => repo.git('mv', 'src/legado/viejo.ts', 'src/nuevo.ts'), 'src/legado/viejo\\.ts'],
    [(repo) => repo.git('mv', 'src/components/Pie.tsx', 'src/legado/Pie.tsx'), 'src/legado/Pie\\.tsx'],
  ]) {
    const repo = start();
    act(repo);
    const text = `«web» dice que esto no se toca, y cambió: ${names}\\. La línea: - No tocar: \`src/legado/\\*\\*\``;
    const asks = new RegExp(`PERSONA ${text}\\n +Qué hacer: ¿lo pediste tú\\? Si no, pide que lo devuelvan\\. Si sí, pide que en «## Alcance» de openspec/changes/web/proposal\\.md dejen esa línea y sumen: - \`${names}\`\\.\\n`);
    expect(await repo.gate(), 'FALTA_PERSONA', asks);
    expect(await repo.gate(loop), 'FALTA_PERSONA', asks);
    repo.git('add', '-A');
    expect(await repo.gate({ staged: true }), 'FALTA_PERSONA', asks);
    repo.commit();
    // Un commit no quita la contradicción: el alcance lo sigue prohibiendo.
    for (const options of [undefined, loop, { base: 'main' }, { base: 'main', closure: true }]) expect(await repo.gate(options), 'FALTA_PERSONA', asks);
    // Con el sí de la persona, seguir el mensaje al pie pasa, conserva el límite y queda a la vista. Quitar la línea también se ve.
    const [, added] = (await repo.gate({ base: 'main' })).text.match(/y sumen: (- `[^`]+`)\./);
    repo.limit(`${line}\n${added}`);
    repo.git('add', '-A');
    const wider = new RegExp(`AVISO PARA LA PERSONA: «web» ahora permite ${names}\\. Antes decía: - No tocar: \`src/legado/`);
    expect(await repo.gate({ staged: true }), 'PASA', wider);
    repo.commit();
    expect(await repo.gate({ base: 'main', closure: true }), 'PASA', wider);
    repo.write('src/legado/otro.ts', lines(11));
    expect(await repo.gate(), 'FALTA_PERSONA', /no se toca, y cambió: src\/legado\/otro\.ts\./);
    repo.git('checkout', '-q', 'src/legado/otro.ts');
    repo.limit('');
    repo.git('add', '-A');
    expect(await repo.gate({ staged: true }), 'PASA', /AVISO PARA LA PERSONA: «web» ya no prohíbe src\/legado\/\*\*\. Antes decía: - No tocar: `src\/legado\/\*\*`/);
    repo.commit();
    expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /AVISO PARA LA PERSONA: «web» ya no prohíbe src\/legado\/\*\*/);
  }
  // Un commit que no toca lo prohibido no carga con lo de antes: eso lo frena la CI.
  const later = start();
  later.write('src/legado/viejo.ts', lines(11));
  later.commit();
  later.write('src/total.ts', lines(6));
  later.git('add', '-A');
  clean(await later.gate({ staged: true }));
  expect(await later.gate({ base: 'main' }), 'FALTA_PERSONA', /cambió: src\/legado\/viejo\.ts/);
  // Lo que no puede vigilar lo dice: una ruta que no existe o que Git ignora. Instalar dependencias no es tocarla.
  const blind = start();
  blind.limit('- No tocar: `node_modules/**`, `.env`, `viejo.ts`, `./viejo.ts`, `src/legado/**`');
  blind.write('.git/info/exclude', '.env\n');
  blind.write('.env', 'CLAVE=1\n');
  blind.write('node_modules/zod/index.js', 'x\n');
  const unseen = await blind.gate(loop);
  expect(unseen, 'PASA', /web: prohíbes node_modules\/\*\*, pero Git lo ignora/, /web: prohíbes \.env, pero Git lo ignora/, /web: prohíbes viejo\.ts, pero ningún archivo coincide/);
  assert.equal(unseen.avisos.length, 3, unseen.text);
  const away = start();
  away.limit('- No tocar: `../fuera/**`, `src/nuevo/**`');
  away.write('src/nuevo/a.ts', lines(5));
  const far = await away.gate();
  expect(far, 'FALTA_PERSONA', /web: prohíbes \.\.\/fuera\/\*\*, pero ningún archivo coincide/);
  assert.equal(far.avisos.length, 1, far.text);
  // El título de la lista se cita con la línea.
  const titled = start();
  titled.limit('\n### No tocar\n\n- `src/legado/**`');
  titled.write('src/legado/viejo.ts', lines(11));
  expect(await titled.gate(), 'FALTA_PERSONA', /cambió: src\/legado\/viejo\.ts\. La línea: ### No tocar › - `src\/legado\/\*\*`/);
  // Lo dudoso no cubre ni frena, y se avisa.
  const doubt = start();
  doubt.limit('- `docs/**`: no tocar');
  doubt.write('docs/guia.md', 'x\n');
  expect(await doubt.gate(loop), 'PASA', /AVISO web: no sé si permites o prohíbes docs\/\*\*\. La línea: - `docs\/\*\*`: no tocar\. Si no se puede tocar, escribe `- No tocar: ruta`\. Si se puede, quita la frase que niega\. Si no lo sabes, pregunta a la persona\./);
  // Devolverlo lo resuelve, y el commit que lo devuelve no se avisa.
  const undone = start();
  undone.write('src/legado/viejo.ts', lines(11));
  undone.commit();
  undone.write('src/legado/viejo.ts', lines(10));
  clean(await undone.gate(loop));
  undone.git('add', '-A');
  assert.doesNotMatch((await undone.gate({ staged: true })).text, /no se toca/);
  // Lo que ya tiene commit no esconde lo que se toca ahora, y muchos archivos caben en una línea.
  const many = start();
  for (let index = 0; index < 9; index += 1) many.write(`src/legado/a${index}.js`, 'x\n');
  many.commit();
  many.write('src/legado/z.js', 'x\n');
  const { fallas } = await many.gate();
  assert.deepEqual(fallas.map(({ archivo, codigo }) => [archivo, codigo]), [['src/legado/z.js', 'GATE_FORBIDDEN']]);
  assert.match(fallas[0].texto, /cambió: src\/legado\/z\.js, .* y 4 más\. La línea/);

  // Gana la ruta más específica, y en un empate la prohibición.
  const inner = start();
  inner.limit(`${line}\n- \`src/legado/nuevo/**\``);
  inner.write('src/legado/nuevo/x.js', 'x\n');
  clean(await inner.gate(loop));
  inner.limit(`- \`src/legado\`\n${line}`);
  expect(await inner.gate(loop), 'FALTA_PERSONA', /src\/legado\/nuevo\/x\.js/);
  inner.limit('- No tocar: `src/**/*.js`, `**/*.md`');
  expect(await inner.gate(loop), 'FALTA_PERSONA', /src\/legado\/nuevo\/x\.js/);
  assert.doesNotMatch((await inner.gate(loop)).text, /cambió: [^«]*proposal\.md/, 'el propio cambio siempre se puede escribir');
  // Otro cambio que ya la pedía en la rama principal no frena, pero se dice. Uno inventado aquí no la abre.
  for (const [asked, status] of [['src/legado/**', 'PASA'], ['src/legado/otro.ts', 'FALTA_PERSONA'], ['src/pie/**', 'FALTA_PERSONA']]) {
    const other = start();
    const declare = (scope) => other.change('legado', scope, { request: '- P1: «arregla lo viejo»' });
    declare([asked]);
    other.commit();
    other.git('branch', '-f', 'main');
    declare(['src/legado/**']);
    other.write('openspec/changes/legado/tasks.md', '- [x] 1.1 a\n');
    other.write('openspec/changes/web/tasks.md', '- [x] 1.1 a\n');
    other.write('src/legado/otro.ts', lines(11));
    other.write('src/legado/viejo.ts', lines(11));
    expect(await other.gate(), status, /PERSONA:? «web» dice que esto no se toca, y cambió: src\/legado\/otro\.ts, src\/legado\/viejo\.ts/);
  }
  // Ni él mismo: si permite y prohíbe la misma ruta, gana la prohibición.
  const tie = start();
  tie.limit('- `src/legado/**`\n- No tocar: `src/legado/**`');
  tie.commit();
  tie.git('branch', '-f', 'main');
  tie.write('openspec/changes/web/tasks.md', '- [x] 1.1 a\n');
  tie.write('src/legado/viejo.ts', lines(11));
  expect(await tie.gate(), 'FALTA_PERSONA', /«web» dice que esto no se toca/);
  const invented = start();
  invented.change('legado', ['src/legado/**'], { request: '- P1: «arregla lo viejo»' });
  invented.write('src/legado/viejo.ts', lines(11));
  expect(await invented.gate(), 'FALTA_PERSONA', /«web» dice que esto no se toca/);
  // Si lo prohibido es justo ese archivo, sumarlo no lo abriría: hay que quitar la línea.
  const exact = start();
  exact.limit('- No tocar: `src/legado/viejo.ts`');
  exact.write('src/legado/viejo.ts', lines(11));
  expect(await exact.gate(), 'FALTA_PERSONA', /Si sí, pide que en «## Alcance» de openspec\/changes\/web\/proposal\.md quiten esa línea\./);
});

test('lo que un cambio abierto prohíbe rige desde que está escrito, lo actualice o no este trabajo', async () => {
  const [PROPOSAL, OLD] = ['openspec/changes/web/proposal.md', 'src/legado/a.js'];
  const asks = /PERSONA «web» dice que esto no se toca, y cambió: src\/legado\/a\.js\./;
  const start = () => {
    const repo = repository();
    repo.write(OLD, lines(10));
    repo.write('src/x.js', '1;\n');
    repo.commit();
    repo.git('branch', '-f', 'main');
    const allow = () => repo.change('web', ['src/**'], { request: '- P1: «que sume»' });
    return {
      ...repo,
      allow,
      forbid: () => { allow(); repo.write(PROPOSAL, repo.read(PROPOSAL).replace('- `src/**`\n', '- `src/**`\n- No tocar: `src/legado/**`\n')); },
      touch: (size = 11) => repo.write(OLD, lines(size)),
    };
  };
  const steps = (...acts) => { const repo = start(); acts.forEach((act) => { act(repo); repo.commit(); }); return repo; };
  const [forbid, allow, touch] = [(repo) => repo.forbid(), (repo) => repo.allow(), (repo) => repo.touch()];
  const main = (repo) => repo.git('branch', '-f', 'main');
  // Con el cambio ya en la rama principal, el trabajo que no toca su carpeta también lo respeta, aquí y trabajando en ella.
  for (const branch of ['trabajo', 'main']) {
    const repo = steps(forbid);
    main(repo);
    repo.git('checkout', '-q', branch);
    clean(await repo.gate({ changeId: null }).then((result) => ({ ...result, avisos: result.avisos.filter(({ codigo }) => codigo !== 'GATE_COMMITTED_UNSEEN') })));
    repo.touch();
    expect(await repo.gate(), 'FALTA_PERSONA', asks);
    repo.git('add', '-A');
    expect(await repo.gate({ staged: true }), 'FALTA_PERSONA', asks);
    repo.commit();
    if (branch === 'trabajo') for (const options of [{}, { base: 'main' }]) expect(await repo.gate(options), 'FALTA_PERSONA', asks);
  }
  // Tocar aquí ese otro cambio obligaría a cerrarlo: la salida es ampliarlo en la rama principal y traerla.
  const other = steps(forbid);
  main(other);
  other.touch();
  other.commit();
  expect(await other.gate({ base: 'main', closure: true }), 'FALTA_PERSONA', /Si sí, pide que en «## Alcance» de openspec\/changes\/web\/proposal\.md, en la rama principal, dejen esa línea y sumen: - `src\/legado\/a\.js`\./);
  other.git('checkout', '-q', 'main');
  other.write(PROPOSAL, other.read(PROPOSAL).replace('- No tocar', '- `src/legado/a.js`\n- No tocar'));
  other.commit();
  other.git('checkout', '-q', 'trabajo');
  other.git('merge', '-q', '--no-edit', 'main');
  expect(await other.gate({ base: 'main', closure: true }), 'PASA');
  // Lo que ya tenía commit cuando se escribió no choca; volver a tocarlo, sí.
  const before = steps(touch, forbid);
  for (const options of [{}, { base: 'main' }]) assert.doesNotMatch((await before.gate(options)).text, /no se toca/);
  before.touch(12);
  expect(await before.gate(), 'FALTA_PERSONA', asks);
  before.commit();
  for (const options of [{}, { base: 'main' }]) expect(await before.gate(options), 'FALTA_PERSONA', asks);
  // Ni lo que llega de otra rama que no lo tenía, se una aquí o se unan las dos en la principal.
  const merged = steps(forbid);
  merged.git('checkout', '-qb', 'otra', 'main');
  merged.touch();
  merged.commit();
  merged.git('checkout', '-q', 'trabajo');
  merged.git('merge', '-q', '--no-ff', 'otra', '-m', 'm');
  for (const options of [{}, { base: 'main' }]) assert.doesNotMatch((await merged.gate(options)).text, /no se toca/);
  const old = merged.git('rev-parse', 'main');
  merged.git('checkout', '-q', 'main');
  merged.git('reset', '-q', '--hard', 'trabajo');
  assert.doesNotMatch((await merged.gate({ base: old })).text, /no se toca/);
  // Lo que se cuela dentro del commit que une, sí.
  const smuggled = steps(forbid);
  smuggled.git('checkout', '-qb', 'otra', 'main');
  smuggled.write('src/x.js', '2;\n');
  smuggled.commit();
  smuggled.git('checkout', '-q', 'trabajo');
  smuggled.git('merge', '-q', '--no-ff', '--no-commit', 'otra');
  smuggled.touch();
  smuggled.commit();
  expect(await smuggled.gate({ base: 'main' }), 'FALTA_PERSONA', asks);
  // Todo en un commit, quitarla para tocar y devolverla, o archivar después: cuenta.
  const both = (repo) => { repo.forbid(); repo.touch(); };
  const archive = (repo) => { mkdirSync(path.join(repo.root, 'openspec/changes/archive')); renameSync(path.join(repo.root, 'openspec/changes/web'), path.join(repo.root, 'openspec/changes/archive/2026-12-25-web')); };
  const closed = (repo) => { repo.forbid(); archive(repo); };
  for (const acts of [[both], [forbid, allow, touch, forbid], [forbid, touch, archive], [closed, touch]]) expect(await steps(...acts).gate({ base: 'main' }), 'FALTA_PERSONA', asks);
  const hidden = steps(forbid);
  main(hidden);
  hidden.allow();
  hidden.touch();
  hidden.commit();
  hidden.forbid();
  hidden.commit();
  expect(await hidden.gate({ base: 'main' }), 'FALTA_PERSONA', asks);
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

test('quitar o aflojar un límite del alcance se nota como un pedido borrado', async () => {
  const start = (first = '- No tocar: `src/legado/**`') => {
    const repo = repository();
    repo.write('src/legado/viejo.ts', 'x\n');
    repo.commit();
    repo.git('branch', '-f', 'main');
    const limit = (text, id = 'web') => {
      repo.change(id, ['src/**']);
      repo.write(`openspec/changes/${id}/proposal.md`, repo.read(`openspec/changes/${id}/proposal.md`).replace('- `src/**`\n', `- \`src/**\`\n${text}\n`));
    };
    limit(first);
    repo.commit();
    return { ...repo, limit };
  };
  const lost = /«web» ya no prohíbe src\/legado\/\*\*\. Antes decía: - No tocar: `src\/legado\/\*\*`/;
  for (const [text, message] of [
    ['', lost], ['- No tocar: `src/legado/viejo/**`', lost], ['- No tocar: `src/legado/*.js`', lost], ['- `src/legado/**`: no tocar', lost],
    ['- No tocar: `src/legado/**`\n- `src/legado/*`', /«web» ahora permite src\/legado\/\*\. Antes/],
    ['- No tocar: `src/legado/**`\n- `src/legado/a.js`', /«web» ahora permite src\/legado\/a\.js\. Antes decía: - No tocar: `src\/legado\/\*\*`/],
  ]) {
    const repo = start();
    repo.limit(text);
    expect(await repo.gate(), 'FALTA_PERSONA', message);
    repo.commit();
    expect(await repo.gate(), 'FALTA_PERSONA', message);
    expect(await repo.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: /, message);
    repo.limit('- No tocar: `src/legado/**`');
    repo.commit();
    clean(await repo.gate());
  }
  // Una excepción que ya estaba no es nueva.
  clean(await start('- No tocar: `src/legado/**`\n- `src/legado/nuevo/**`').gate());
  // Decirlo de otra forma, ampliarlo, archivarlo o cambiarle el nombre no lo afloja.
  for (const text of ['### Fuera\n- src/legado', '- No tocar: `src/legado/*`', '- No tocar: `src/legado/**`, `src/components`', '- No tocar: `src/legado`, `src/components`', '- Fuera: `src/leg*/**`']) {
    const repo = start();
    repo.limit(text);
    clean(await repo.gate());
  }
  for (const target of ['archive/2026-12-24-web', 'portada']) {
    const repo = start();
    mkdirSync(path.join(repo.root, 'openspec/changes/archive'), { recursive: true });
    renameSync(path.join(repo.root, 'openspec/changes/web'), path.join(repo.root, 'openspec/changes', target));
    repo.write('src/legado/a.js', 'x\n');
    const result = await repo.gate();
    expect(result, 'FALTA_PERSONA', /esto no se toca, y cambió: src\/legado\/a\.js/);
    assert.equal(result.fallas.length, 1, result.text);
  }
  // Una duda que pasa a permiso se dice, con el texto de antes, y no frena. Aclararla de otra forma no es permitir.
  const opened = /AVISO PARA LA PERSONA: «web» ahora permite src\/legado\/\*\*\. Antes decía: - `src\/legado\/\*\*`: no modificar/;
  for (const [text, message] of [['- `src/legado/**`', opened], ['', opened], ['- No tocar: `src/legado/**`'], ['- `src/legado/**`: nunca'], ['- No tocar: `src/legado`']]) {
    const repo = start('- `src/legado/**`: no modificar');
    repo.limit(text);
    for (const options of [undefined, { staged: true }, { base: 'main' }]) {
      if (options?.base) repo.commit(); else repo.git('add', '-A');
      const result = await repo.gate(options);
      assert.equal(result.fallas.length, 0, result.text);
      if (message) assert.match(result.text, message, text); else assert.doesNotMatch(result.text, /ahora permite/, text);
    }
  }
  const forgotten = start('- `src/legado/**`: no modificar');
  rmSync(path.join(forgotten.root, 'openspec/changes/web'), { recursive: true });
  const { fallas } = await forgotten.gate();
  assert.deepEqual(fallas.map(({ codigo }) => codigo), ['GATE_REQUEST_LOST'], 'solo se echa en falta el pedido');
  const removed = start();
  rmSync(path.join(removed.root, 'openspec/changes/web'), { recursive: true });
  expect(await removed.gate(), 'FALTA_PERSONA', lost);
});

// --- Pruebas citadas ----------------------------------------------------------------------------------------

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

test('un comando de pruebas que no comprueba nada o esconde los fallos no vale', async () => {
  const repo = repository();
  repo.change('pie', ['src/components/Pie.tsx']);
  repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=9;'));
  for (const [script, message] of [
    ['true', /no comprueba nada/], ['', /no comprueba nada/], ['echo a && exit 0', /no comprueba nada/],
    ['node --test || true', /esconde los fallos/], ['node --test; exit 0', /esconde los fallos/], ['node --test || echo mal', /esconde los fallos/],
  ]) {
    repo.write('package.json', JSON.stringify({ name: 'web', scripts: { test: script } }));
    repo.git('commit', '-qam', 'x', '--allow-empty');
    expect(await repo.gate({ run: true }), 'FALLA', message);
  }
  for (const script of ['node -e 0 && echo ok', 'echo a && node -e 0']) {
    repo.write('package.json', JSON.stringify({ name: 'web', scripts: { test: script } }));
    repo.git('commit', '-qam', 'x');
    expect(await repo.gate({ run: true }), 'PASA', /corrió: test/);
  }
});

test('un pedido borrado o reescrito entre dos commits de la rama no se pierde en silencio', async () => {
  const start = (request = '- P1: «que sume»\n- P2: «que cobre el envío»') => {
    const repo = repository();
    const ask = (text, id = 'carrito') => repo.change(id, ['src/cart/**'], { request: text });
    ask(request);
    repo.commit();
    return { ...repo, ask, folder: (id) => path.join(repo.root, 'openspec/changes', id) };
  };
  const lost = /Desapareció un pedido de «carrito»: P2: «que cobre el envío»/;
  for (const [request, message] of [
    ['- P1: «que sume»', lost],
    ['- P1: «que sume»\n- P2: «que cobre algo»', /Cambió un pedido de «carrito»: decía P2: «que cobre el envío» y ahora dice P2: «que cobre algo»/],
  ]) {
    const repo = start();
    repo.ask(request);
    repo.commit();
    expect(await repo.gate(), 'FALTA_PERSONA', message);
    expect(await repo.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: /, message);
    // Vale la primera versión: devolver lo que decía lo resuelve.
    repo.ask('- P1: «que sume»\n- P2: «que cobre el envío»');
    repo.commit();
    clean(await repo.gate());
  }
  const removed = start();
  rmSync(removed.folder('carrito'), { recursive: true });
  removed.commit();
  expect(await removed.gate(), 'FALTA_PERSONA', lost, /«que sume»/);
  // La fusión que GitHub prepara para revisar un PR tiene la rama principal como primer padre.
  removed.git('checkout', '-q', '--detach', 'main');
  removed.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm');
  expect(await removed.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: Desapareció/, lost);
  // Pasarlo a otro cambio también es quitarlo de este. Descartarlo se dice aunque ya tenga commit.
  const split = start();
  split.ask('- P1: «que sume»');
  split.ask('- P1: «que cobre el envío»', 'envio');
  split.commit();
  expect(await split.gate(), 'FALTA_PERSONA', lost);
  const dropped = start('- P1: «que sume»\n- P2: «que cobre el envío» (descartado: no hace falta)');
  expect(await dropped.gate(), 'PASA', /AVISO PARA LA PERSONA: carrito: P2 descartado: no hace falta/);
  // Archivarlo, cambiarle el nombre o escribir lo que quedó en blanco no pierde nada.
  for (const [target, request] of [['archive/2026-12-24-carrito'], ['cesta'], [null, '- P1: «…»']]) {
    const repo = start(request);
    mkdirSync(repo.folder('archive'), { recursive: true });
    if (target) renameSync(repo.folder('carrito'), repo.folder(target));
    else repo.ask('- P1: «que sume»');
    repo.commit();
    clean(await repo.gate());
  }
});

test('un pedido que la persona agregó en la rama principal no se pierde en una rama atrasada', async () => {
  const repo = repository();
  repo.git('checkout', '-q', 'main');
  repo.change('carrito', ['src/cart/**']);
  repo.commit();
  repo.git('branch', '-f', 'trabajo');
  repo.change('carrito', ['src/cart/**'], { request: '- P1: «carrito que sume»\n- P2: «que cobre el envío»' });
  repo.commit();
  repo.git('checkout', '-q', 'trabajo');
  repo.write('src/cart/total.ts', lines(10));
  repo.write('test/cart.test.js', "test('suma dos productos', () => { assert.equal(1, 1); });\n");
  const loop = { changeId: 'carrito' };
  const behind = /FALLA main tiene un pedido de «carrito» que tu rama no tiene: P2: «que cobre el envío»\.\n +Qué hacer: trae main a tu rama con `git merge main`/;
  expect(await repo.gate(loop), 'FALLA', behind);
  // A quien trabaja en otra cosa no le toca.
  clean(await repo.gate());
  repo.change('carrito', ['src/cart/**'], { scenarios: `${SCENARIO}- **THEN** y nada más\n` });
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'FALLA', behind);
  repo.write('src/cart/total.ts', lines(11));
  repo.git('add', '-A');
  clean(await repo.gate({ staged: true }));
  repo.commit();
  repo.change('carrito', ['src/cart/**'], { request: '- P1: «carrito que sume»\n- P2: «que cobre el envío»' });
  const copied = await repo.gate(loop);
  expect(copied, 'FALLA', /carrito: P2 no tiene ningún escenario/);
  assert.doesNotMatch(copied.text, behind);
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

test('una rama cuyo cambio ya se unió y se archivó aparte no lo da por perdido, y una sin commits se compara', async () => {
  const repo = repository();
  repo.change('carrito', ['src/cart/**']);
  repo.commit();
  repo.git('checkout', '-q', 'main');
  repo.change('carrito', ['src/cart/**'], { folder: 'archive/2026-12-24-carrito' });
  repo.commit();
  repo.git('checkout', '-q', 'trabajo');
  repo.git('rm', '-rq', 'openspec/changes/carrito');
  repo.git('commit', '-qm', 'x');
  repo.git('merge', '-q', 'main', '-m', 'm');
  clean(await repo.gate());
  repo.git('checkout', '-q', '--orphan', 'otra');
  expect(await repo.gate(), 'PASA', /contra main/);
});

test('con --cambio, un commit no da por buena una prueba borrada ni un comando cambiado', async () => {
  for (const [weaken, message] of [
    [(repo) => rmSync(path.join(repo.root, 'test/otra.test.js')), /PERSONA Se quitó la prueba «otra»/],
    [(repo) => repo.write('package.json', '{"type":"module","scripts":{"test":"node -e 0"}}\n'), /PERSONA En package\.json el comando «test» pasó de node --test a node -e 0/],
  ]) {
    const repo = pendingChange();
    repo.write('test/otra.test.js', priceTest("test('otra', () => assert.equal(1, 1));"));
    repo.commit();
    repo.git('branch', '-f', 'main');
    repo.solve();
    weaken(repo);
    expect(await repo.gate(FINISHED), 'FALTA_PERSONA', message, /haz el commit y únelo tú a la rama principal/);
    repo.commit();
    expect(await repo.gate(FINISHED), 'FALTA_PERSONA', message);
    expect(await repo.gate(), 'PASA', /AVISO PARA LA PERSONA: /);
    expect(await repo.gate({ ...FINISHED, base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: /);
  }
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

test('citar una prueba nueva que no comprueba nada se avisa a la persona', async () => {
  const repo = pendingChange();
  repo.solve(undefined, priceTest("test('suma IVA', () => {});\ntest('total entero', () => assert.equal(total(2), 2));"));
  expect(await repo.gate({ changeId: 'iva' }), 'PASA', /AVISO PARA LA PERSONA: iva: «suma IVA \(P1\)» cita una prueba en la que no veo ninguna comprobación/);
  repo.solve();
  assert.deepEqual((await repo.gate({ changeId: 'iva' })).avisos.map(({ codigo }) => codigo), ['GATE_TEST_REDUCED']);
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

test('PEOS en una subcarpeta de un repositorio mayor: lo dice en vez de no ver ningún cambio', async () => {
  const repo = repository();
  repo.write('web/openspec/changes/carrito/proposal.md', '## Pedido\n- P1: x\n');
  const targetRoot = path.join(repo.root, 'web');
  expect(await repo.gate({ targetRoot }), 'PASA', /AVISO PEOS está en web\/, dentro de un repositorio mayor/);
  expect(await repo.gate({ changeId: 'carrito', targetRoot }), 'GATE_CHANGE_MISSING', /PEOS está en web\/, dentro de un repositorio mayor/);
  // Estar en una carpeta cualquiera del proyecto no es ese caso.
  clean(await repo.gate({ targetRoot: path.join(repo.root, 'src') }));
});

test("--run usa yarn si el proyecto usa Yarn Plug'n'Play", () => {
  const repo = repository({ scripts: { test: 'comando-de-un-paquete' } });
  const bin = path.join(repo.root, 'node_modules/yarn-falso');
  repo.write('node_modules/yarn-falso/yarn.cmd', '@if not "%*"=="run test" exit 1\r\n');
  repo.write('node_modules/yarn-falso/yarn', '#!/bin/sh\n[ "$*" = "run test" ]\n');
  chmodSync(path.join(bin, 'yarn'), 0o755);
  const name = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
  const run = () => spawnSync(process.execPath, [cli, 'gate', '--run', '--target', repo.root], { encoding: 'utf8', env: { ...env, [name]: `${bin}${path.delimiter}${env[name]}` } });
  repo.write('src/x.ts', 'x\n');
  repo.write('site/package.json', '{"scripts":{"test":"otro-comando-de-un-paquete"}}');
  assert.match(run().stdout, /FALLA npm run test terminó con[^]+FALLA npm run test \(site\) terminó con/);
  repo.write('site/.pnp.cjs', lines(500));
  assert.match(run().stdout, /FALLA npm run test terminó con/);
  assert.doesNotMatch(run().stdout, /test \(site\) terminó/);
  rmSync(path.join(repo.root, 'site/.pnp.cjs'));
  repo.write('.pnp.cjs', lines(500));
  const result = run();
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /corrió: test, test \(site\)/);
});

test('--run con --staged avisa si los comandos corrieron con algo que no entra en el commit', async () => {
  const repo = repository();
  repo.write('src/x.ts', 'x\n');
  repo.git('add', '-A');
  clean(await repo.gate({ run: true, staged: true }));
  repo.write('src/x.ts', 'y\n');
  expect(await repo.gate({ run: true, staged: true }), 'PASA', /AVISO Hay trabajo sin commit y esta revisión no lo mira, aunque los comandos corrieron con él/);
});

// --- Salida ---------------------------------------------------------------------------------------------------

test('la huella mira todas las líneas de fallo, en cualquier orden, y el archivo de cada falla', async () => {
  const repo = repository({ scripts: { test: 'node salida.cjs' } });
  repo.write('src/x.ts', 'x\n');
  const run = async (order, failed = 60, noise = '') => {
    const output = Array.from({ length: failed }, (_, index) => `✖ prueba ${(index * order) % failed} (${index}.5ms)`).concat(noise);
    repo.write('salida.cjs', `console.log(${JSON.stringify(output.join('\n'))}); process.exit(1);`);
    const result = await repo.gate({ run: true });
    expect(result, 'FALLA');
    return result.huella;
  };
  const first = await run(1);
  assert.equal(await run(7), first, 'otro orden, con más líneas de las que se muestran');
  assert.equal(await run(1, 60, 'servidor en http://localhost:51234'), first, 'un puerto no es un fallo');
  assert.notEqual(await run(1, 59), first, 'un fallo menos es avanzar');
  // Dos carpetas con la misma falla dan la misma huella, aunque el error nombre la ruta completa.
  const folders = [];
  for (const name of ['una', 'otra con espacios']) {
    const root = path.join(workspace, name);
    cpSync(repo.root, root, { recursive: true });
    writeFileSync(path.join(root, 'salida.cjs'), "throw new Error('Error en ' + __filename);");
    folders.push((await open(root).gate({ run: true })).huella);
  }
  assert.equal(folders[0], folders[1]);
  // Miles de fallos no pueden terminar en «no evaluada».
  repo.write('salida.cjs', "require('fs').writeSync(1, Array.from({ length: 150000 }, (_, i) => `✖ prueba ${i}\\n`).join('')); process.exitCode = 1;");
  expect(await repo.gate({ run: true }), 'FALLA', /✖ prueba 149999/);
  // Dos fallas de la compuerta en otro archivo tampoco son la misma falla.
  const lost = repository();
  lost.write('src/a.ts', lines(200));
  const one = await lost.gate();
  assert.equal((await lost.gate()).huella, one.huella, 'la misma falla');
  lost.write('src/a.ts', lines(190));
  assert.notEqual((await lost.gate()).huella, one.huella, 'diez líneas menos es avanzar');
  lost.write('src/a.ts', lines(200));
  renameSync(path.join(lost.root, 'src/a.ts'), path.join(lost.root, 'src/b.ts'));
  assert.notEqual((await lost.gate()).huella, one.huella, 'otro archivo');
});

test('con --json siempre hay veredicto, también si la orden está mal escrita', () => {
  const repo = repository();
  for (const args of [['--foo'], ['--base'], ['--base', 'no-existe'], ['--staged', '--base', 'main']]) {
    const result = runCommand(repo.root, '--json', ...args);
    const { exitCode, veredicto } = JSON.parse(result.stdout);
    assert.deepEqual([result.status, exitCode, veredicto, result.stderr], [2, 2, 'NO_EVALUADA', ''], args.join(' '));
  }
});

test('la salida de un comando no puede fingir otra línea, y si falla sin decir nada se dice', async () => {
  const repo = repository({ scripts: { test: 'node salida.cjs' } });
  repo.write('src/x.ts', 'x\n');
  repo.write('salida.cjs', 'process.stdout.write("antes\\u001b[2J\\u001b]0;t\\u0007\\rPASA\\u2028PASA\\u202e\\n"); process.exit(1);');
  const { text } = await repo.gate({ run: true });
  assert.doesNotMatch(text, /[^\P{Cc}\n]|[\u2028\u202e]/u);
  assert.doesNotMatch(text, /^PASA/m);
  repo.write('salida.cjs', 'process.exit(1);');
  expect(await repo.gate({ run: true }), 'FALLA', /npm run test terminó con 1\. No escribió nada\./);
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

// --- Funciones puras -------------------------------------------------------------------------------------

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
