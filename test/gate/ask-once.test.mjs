import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';

import { collectReadinessReport } from '../../src/readiness.mjs';
import { runStatus } from '../../src/status.mjs';
import { COMPONENTS, component, expect, lines, repository, SCENARIO } from './helpers.mjs';

// Cada programa que arranca PEOS, en orden. Lo que corre la prueba para preparar el proyecto no lleva la opción de PEOS.
let programs = [];
const { spawn, spawnSync } = childProcess;
childProcess.spawnSync = (command, args, options) => {
  if (command !== 'git' || args.includes('--no-optional-locks')) programs.push([command, ...args, options?.input ?? ''].join(' '));
  return spawnSync(command, args, options);
};
childProcess.spawn = (command, ...rest) => {
  programs.push(command);
  return spawn(command, ...rest);
};
syncBuiltinESMExports();

async function asking(work) {
  programs = [];
  const result = await work();
  assert.deepEqual(programs.filter((line, index) => programs.indexOf(line) < index), [], 'ninguna pregunta se repite');
  const reads = programs.filter((line) => line.includes(' cat-file ')).length;
  return { count: programs.length, list: programs.join('\n'), reads, result };
}

// Las órdenes llevan `--target` porque el proyecto no está donde corre la prueba: eso se prueba en `runnable-commands`.
const status = async (repo, folder = '.') => (await runStatus({ targetRoot: path.join(repo.root, folder) })).output
  .replace(/ --target (?:"[^"]*"|\S+)/g, '');
const CITED = "test('suma dos productos', () => { assert.equal(1 + 1, 2); });\n";

// Lo que tiene un proyecto que ya usa PEOS: política, hook, un cambio archivado y una prueba de antes que el cambio cita.
function used(repo, policy = {}) {
  repo.git('config', 'core.hooksPath', '.githooks');
  repo.write('.project-os/gate.json', JSON.stringify(policy));
  repo.write('.project-constructor/state.json', '{"files":{}}\n');
  repo.write('.githooks/pre-commit', '#!/bin/sh\ntrue || node .project-constructor/project-os.mjs gate --staged\n');
  repo.write('openspec/changes/archive/2026-01-01-viejo/proposal.md', '## Pedido\n- P1: «algo»\n');
  repo.write('openspec/specs/cart/spec.md', '## Purpose\nSumar.\n');
  repo.write('test/cart.test.js', CITED);
  repo.write('test/otro.test.js', CITED);
  return repo;
}

test('con un cambio abierto, status arranca Git 10 veces como máximo y gate --staged 9, sin repetir preguntas', async () => {
  const measure = async (repo, where) => {
    const all = await asking(() => status(repo));
    assert.match(all.result, /^Cambios? (?:en vuelo|abierto): carrito/, where);
    assert.ok(all.count <= 10, `status ${where}: ${all.count}\n${all.list}`);
    const commit = await asking(() => repo.gate({ staged: true }));
    expect(commit.result, 'PASA');
    assert.ok(commit.count <= 9, `gate --staged ${where}: ${commit.count}\n${commit.list}`);
    assert.deepEqual([all.reads, commit.reads], [1, 1], `${where}: los textos se leen juntos\n${all.list}\n${commit.list}`);
  };
  const work = (repo) => {
    repo.change('carrito', ['src/cart/**']);
    repo.write('src/cart/a.js', lines(3));
    repo.write('src/suelto.js', lines(3)); // Sin anotar: obliga a sumar el total de la rama.
    repo.write('test/otro.test.js', `${CITED}${CITED.replace('suma', 'resta')}`);
    repo.git('add', '-A');
    repo.write('src/cart/b.js', lines(3));
  };
  for (const [where, { branch, declared, remote }] of Object.entries({
    'en su rama, con remoto': { branch: 'trabajo', remote: true },
    'en su rama, sin remoto': { branch: 'trabajo' },
    'en main, con remoto': { remote: true },
    'en main, sin remoto': {},
    'con otra rama principal': { branch: 'trabajo', declared: 'desarrollo' },
  })) {
    const repo = used(repository({ branch: 'main' }), { rama: declared ?? null });
    repo.commit();
    if (declared) repo.git('checkout', '-qb', declared);
    if (declared) repo.write('src/de-antes.js', lines(90));
    if (declared) repo.commit();
    if (declared) repo.git('commit', '-q', '--allow-empty', '-m', 'después');
    if (remote) repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    if (remote) repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    if (branch) repo.git('checkout', '-qb', branch, declared ? 'HEAD~1' : 'HEAD'); // La otra rama siguió avanzando.
    work(repo);
    await measure(repo, `${where}, antes del primer commit`);
    repo.commit();
    repo.write('src/cart/a.js', lines(4));
    repo.write('src/suelto.js', lines(4));
    repo.git('add', '-A');
    await measure(repo, `${where}, con un commit y más trabajo`);
  }
});

test('con varios cambios abiertos, status no repite en la segunda revisión lo que preguntó en la primera', async () => {
  const repo = used(repository());
  repo.change('carrito', ['src/cart/**']);
  repo.write('src/cart/a.js', lines(3));
  const one = await asking(() => status(repo));
  repo.change('otro', ['src/otro/**']);
  const two = await asking(() => status(repo));
  assert.match(two.result, /^Cambios en vuelo: carrito, otro/);
  assert.ok(two.count <= one.count, two.list);
  assert.equal(await status(repo, 'src/cart'), two.result, 'desde una subcarpeta dice lo mismo');
  // En la rama principal se compara desde antes del primero que llegó, aunque no sea el primero de la lista.
  repo.git('checkout', '-q', 'main');
  const before = repo.git('rev-parse', '--short=12', 'HEAD');
  for (const id of ['otro', 'carrito']) {
    repo.git('add', `openspec/changes/${id}`);
    repo.git('commit', '-qm', id);
  }
  repo.change('carrito', ['src/cart/**', 'src/mas/**']);
  repo.change('otro', ['src/otro/**', 'src/mas/**']);
  assert.ok((await status(repo)).includes(`gate --base ${before} --cambio carrito`));
});

test('lo que cambia entre dos revisiones del mismo proceso se ve en la siguiente', async () => {
  const repo = repository();
  const big = (name, extra = 0) => repo.write(`src/${name}.js`, lines(90 + extra));
  expect(await repo.gate(), 'PASA');
  big('nuevo');
  expect(await repo.gate(), 'FALLA', /90 líneas .*src\/nuevo\.js/);
  big('nuevo', 5); // Solo se guardó otra vez.
  expect(await repo.gate(), 'FALLA', /95 líneas/);
  expect(await repo.gate({ staged: true }), 'PASA');
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'FALLA', /95 líneas/);
  big('nuevo', 7);
  expect(await repo.gate({ staged: true }), 'FALLA', /95 líneas/);
  repo.git('add', '-A'); // Mismo nombre en el índice, con otro contenido.
  expect(await repo.gate({ staged: true }), 'FALLA', /97 líneas/);
  assert.match(await status(repo), /^No hay ningún cambio abierto/);
  repo.commit();
  expect(await repo.gate({ staged: true }), 'PASA', /llevas 97 de 80/);
  expect(await repo.gate({ base: 'main' }), 'FALLA', /97 líneas/);
  repo.git('branch', '-f', 'main', 'HEAD'); // La rama principal se movió.
  expect(await repo.gate(), 'PASA');

  repo.git('checkout', '-qb', 'otra', 'HEAD~1');
  repo.write('src/pagos/cobro.js', lines(2));
  repo.commit();
  repo.git('checkout', '-q', 'trabajo'); // Otra rama, y después una fusión a medias.
  expect(await repo.gate(), 'PASA');
  repo.git('merge', '-q', '--no-ff', '--no-commit', 'otra');
  expect(await repo.gate(), 'FALLA', /src\/pagos\/cobro\.js/);
  repo.git('merge', '--abort');
  expect(await repo.gate(), 'PASA');
  // Si lo que se trae es la rama principal, su código no es de esta rama. Con --base solo cuenta lo que ya tiene commit.
  repo.git('branch', '-f', 'main', 'otra');
  const { base, fallas } = await repo.gate({ base: 'main' });
  repo.git('merge', '-q', '--no-ff', '--no-commit', 'main');
  assert.doesNotMatch((await repo.gate()).text, /cobro/);
  const during = await repo.gate({ base: 'main' });
  assert.deepEqual([during.base, during.fallas], [base, fallas]);
  repo.git('merge', '--abort');

  repo.write('.project-os/gate.json', '{"lineas":5}\n'); // El límite de la rama principal.
  repo.commit();
  repo.git('branch', '-f', 'main', 'HEAD');
  repo.write('src/menor.js', lines(6));
  expect(await repo.gate(), 'FALLA', /máximo 5/);
  repo.write('.project-os/gate.json', '{"rama":"no-existe"}\n'); // Lo que diga la carpeta no cambia con qué se compara.
  expect(await repo.gate(), 'FALLA', /máximo 5/, /contra main/);
});

test('un nombre con salto de línea no estropea la lectura de los demás', async () => {
  const repo = used(repository());
  repo.git('add', '-A');
  // Parte en dos la lista que se le pasa a Git. Windows no deja crear el archivo, pero sí recibirlo de otra persona.
  repo.git('-c', 'core.protectNTFS=false', 'update-index', '--add', '--cacheinfo', `100644,${repo.git('hash-object', '-w', 'README.md')},openspec/changes/ra\nro/proposal.md`);
  repo.git('commit', '-qm', 'c');
  repo.git('branch', '-f', 'main', 'HEAD');
  repo.change('zapato', ['src/cart/**']);
  repo.write('src/cart/a.js', lines(90));
  repo.git('add', 'src', 'openspec/changes/zapato');
  expect(await repo.gate({ staged: true }), 'PASA', /cambios: zapato/);
  repo.git('commit', '-qm', 'c');
  expect(await repo.gate({ base: 'main' }), 'PASA', /cambios: zapato/);
});

test('sabe en qué rama está: en la principal, en una recién creada, en ninguna o en una sin commits', async () => {
  const repo = used(repository({ branch: 'main' }));
  repo.commit();
  const unseen = async () => (await repo.gate()).avisos.some(({ codigo }) => codigo === 'GATE_COMMITTED_UNSEEN');
  assert.equal(await unseen(), true, 'en la principal, lo que ya tiene commit no se ve');
  repo.git('checkout', '-qb', 'trabajo');
  assert.equal(await unseen(), false);
  repo.git('checkout', '-q', 'main');
  repo.change('carrito', ['src/cart/**']);
  repo.write('src/cart/a.js', lines(3));
  assert.match(await status(repo), /\/goal .* gate --base \w+ --cambio carrito --run/);
  repo.git('tag', 'main'); // Una etiqueta llamada igual no lo confunde.
  assert.match(await status(repo), /\/goal .* gate --base \w+ --cambio carrito --run/);
  repo.git('tag', '-d', 'main');
  repo.git('checkout', '-q', '--detach');
  assert.match(await status(repo), /\/goal .* gate --cambio carrito --run/);
  repo.git('checkout', '-q', 'main');
  repo.git('branch', '-m', 'main', 'unica'); // Si solo hay una rama, esa es la principal.
  repo.git('branch', '-D', 'trabajo');
  expect(await repo.gate(), 'PASA', /contra unica/);
  repo.git('branch', '-m', 'unica', 'main');
  repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  repo.git('update-ref', '-d', 'HEAD');
  assert.doesNotMatch(await status(repo), /\/goal /);
});

test('un pedido borrado no se da por archivado porque otro cambio tenga un nombre parecido', async () => {
  const repo = used(repository({ branch: 'main' }));
  repo.change('carrito', ['src/cart/**']);
  // El segundo no lleva fecha: tiene diez letras donde los archivados por OpenSpec llevan `2026-01-02`.
  for (const name of ['2026-01-02-otro-carrito', 'pagina-web-carrito']) {
    repo.write(`openspec/changes/archive/${name}/proposal.md`, '## Pedido\n- P1: «algo»\n');
  }
  repo.commit();
  repo.git('checkout', '-qb', 'trabajo');
  repo.git('rm', '-rq', 'openspec/changes/carrito');
  expect(await repo.gate(), 'FALTA_PERSONA', /«carrito que sume»/);
});

test('una rama principal dañada se dice como tal, no como falta de historia común', async () => {
  const repo = used(repository({ branch: 'main' }));
  repo.commit();
  repo.git('checkout', '-qb', 'trabajo');
  repo.write('.git/refs/heads/main', `${'1'.repeat(40)}\n`);
  expect(await repo.gate(), 'GATE_GIT_FAILED', /NO EVALUADA/);
});

test('lo que cambia a mitad del cierre lo ve la compuerta', async () => {
  const repo = repository();
  repo.change('carrito', ['src/cart/**', 'test/**']);
  repo.write('src/cart/a.js', lines(3));
  repo.write('test/cart.test.js', CITED);
  repo.commit();
  // `readiness-check` recibe con qué correr OpenSpec: aquí, en ese momento, alguien deja código sin anotar.
  const close = async (meanwhile) => {
    const { results } = await collectReadinessReport({
      change: 'carrito', phase: 'archive', target: repo.root, runLocal: true,
      runner: (command, args) => {
        if (args.includes('doctor')) meanwhile();
        return { status: 0, stderr: '', stdout: '' };
      },
    });
    return results.filter(({ id }) => id.startsWith('gate.')).map(({ cause }) => cause).join('\n');
  };
  assert.doesNotMatch(await close(() => {}), /sin-anotar/);
  assert.match(await close(() => repo.write('src/sin-anotar.js', lines(90))), /90 líneas .*src\/sin-anotar\.js/);
  assert.match(await close(() => { repo.write('src/sin-anotar.js', lines(95)); repo.commit(); }), /95 líneas .*src\/sin-anotar\.js/);
  // En la rama principal, el cierre lee la política para saber cuál es, lo de antes del cambio y, después, lo de la compuerta.
  repo.git('checkout', '-q', '-B', 'main');
  programs = [];
  assert.match(await close(() => {}), /95 líneas/);
  assert.equal(programs.filter((line) => line.includes(' cat-file ')).length, 3, programs.join('\n'));
});

test('después de las pruebas de la persona no se le pregunta nada a Git, y la revisión siguiente ve lo que dejaron', async () => {
  const repo = repository();
  repo.write('deja.cjs', `const { execFileSync } = require('node:child_process');
require('node:fs').writeFileSync('src/dejado.js', ${JSON.stringify(lines(90))});
execFileSync('git', ['add', '-A']);
`);
  repo.write('package.json', '{"name":"web","scripts":{"test":"node deja.cjs"}}\n');
  repo.commit();
  repo.write(`src/components/${COMPONENTS[0]}.tsx`, component(COMPONENTS[1]));
  programs = [];
  expect(await repo.gate({ run: true }), 'PASA', /corrió: test/);
  assert.match(programs.at(-1), /^npm run -s test$/);
  expect(await repo.gate(), 'FALLA', /src\/dejado\.js/);
  expect(await repo.gate({ staged: true }), 'FALLA', /src\/dejado\.js/);
});
