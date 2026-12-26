import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { clean, cli, env, expect, lines, open, repository, runCommand, workspace } from './helpers.mjs';

let count = 0;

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
  const notice = /AVISO Estás en main, sin remoto: solo miro lo que no tiene commit\. Para revisar el último commit: npx --yes create-project-engineering-os@\S+ gate --target \S+ --base HEAD~1$/m;
  // Con un solo commit no hay con qué compararlo: esa orden fallaría.
  assert.equal((await repo.gate()).avisos[0].texto, 'Estás en main, sin remoto: solo miro lo que no tiene commit.');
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

test('una etiqueta llamada main no sustituye a la rama', async () => {
  const repo = repository();
  repo.write('src/x.ts', lines(500));
  repo.commit();
  repo.git('tag', 'main');
  expect(await repo.gate({ base: 'main' }), 'FALLA', /src\/x\.ts/);
  expect(await repo.gate(), 'FALLA', /src\/x\.ts/);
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

test('PEOS en una subcarpeta de un repositorio mayor: lo dice en vez de no ver ningún cambio', async () => {
  const repo = repository();
  repo.write('web/openspec/changes/carrito/proposal.md', '## Pedido\n- P1: x\n');
  const targetRoot = path.join(repo.root, 'web');
  expect(await repo.gate({ targetRoot }), 'PASA', /AVISO PEOS está en web\/, dentro de un repositorio mayor/);
  expect(await repo.gate({ changeId: 'carrito', targetRoot }), 'GATE_CHANGE_MISSING', /PEOS está en web\/, dentro de un repositorio mayor/);
  // Estar en una carpeta cualquiera del proyecto no es ese caso.
  clean(await repo.gate({ targetRoot: path.join(repo.root, 'src') }));
});
