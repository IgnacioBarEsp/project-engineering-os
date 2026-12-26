import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { isProduct } from '../../src/gate.mjs';
import { sha256 } from '../../src/hash.mjs';
import { cli, component, COMPONENTS, env, expect, lines, repository, SCENARIO, TEST_FILE } from './helpers.mjs';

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

test('lo que borra una actualización de PEOS no gasta las 80 líneas; borrar lo tuyo o lo que sigue en su registro, sí', async () => {
  const [state, retired] = ['.project-constructor/state.json', '.github/workflows/viejo.yml'];
  for (const [text, files, spent] of [[lines(74), {}, 10], [`${lines(74)}mío\n`, {}, 85], [lines(74), { [retired]: {} }, 84]]) {
    const repo = repository();
    repo.write(retired, text);
    repo.write(state, JSON.stringify({ files: { [retired]: { hash: sha256(lines(74)) } } }));
    repo.commit();
    repo.git('branch', '-f', 'main');
    rmSync(path.join(repo.root, retired));
    repo.write(state, JSON.stringify({ files }));
    repo.write('src/lib/nuevo.ts', lines(10));
    repo.commit();
    expect(await repo.gate({ base: 'main' }), spent > 80 ? 'FALLA' : 'PASA', new RegExp(`· ${spent} de 80`));
  }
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
