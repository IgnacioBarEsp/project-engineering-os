import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  clean, cli, component, env, expect, GREEN, lines, RED, repository, runCommand, SCENARIO, site, TEST_FILE,
} from './helpers.mjs';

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

test('--run dice cómo llamar a un programa de su propia carpeta', { skip: process.platform !== 'win32' }, () => {
  const repo = repository({ scripts: { test: 'cd android && gradlew test' } });
  repo.write('android/gradlew.cmd', '@echo corrio\r\n');
  repo.write('test/cart.test.js', TEST_FILE);
  repo.commit();
  assert.match(runCommand(repo.root, '--base', 'main', '--run').stdout, /Si «gradlew» es un archivo de tu proyecto, y no algo que se instala, llámalo con `\.\\gradlew`\./);
  repo.write('package.json', '{"name":"web","scripts":{"test":"cd android && .\\\\gradlew test"}}\n');
  repo.commit();
  assert.equal(runCommand(repo.root, '--base', 'main', '--run').status, 0);
});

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
