import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  ALL, execute, follow, json, launcher, NEW, OLD, OPENSPEC, peos, PEOS, PIN, project, save, snapshot,
  SPEC, TOOLS, write,
} from './helpers.mjs';

test('lo que ya escribió npm no choca ni cuenta como deriva', { timeout: 180_000 }, async () => {
  const root = await project();
  assert.equal((await execute(root, `npm install -D ${PEOS}@${NEW}`, [], { shell: true })).code, 0);
  assert.equal(json(root, 'package.json').devDependencies[PEOS], `^${NEW}`);
  const written = ['package.json', 'package-lock.json'].map((file) => snapshot(root)[file]);
  assert.match(written[1], /"integrity"/);
  const applied = await peos(root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.match(applied.out, /Falta: 1\) npm run project-os:check 2\)/, 'ya está instalada');
  assert.deepEqual(['package.json', 'package-lock.json'].map((file) => snapshot(root)[file]), written);
  assert.equal((await peos(root, 'upgrade', '--check')).code, 0);

  // Reordenar no es cambiar.
  const lock = json(root, 'package-lock.json');
  write(root, 'package-lock.json', { packages: lock.packages, ...Object.fromEntries(Object.entries(lock).reverse()) });
  assert.equal((await peos(root, 'upgrade', '--check')).code, 0);

  // Y cuando sí hay que fijarla, el archivo conserva su orden, su sangría y sus saltos de línea.
  const state = json(root, '.project-constructor/state.json');
  write(root, '.project-constructor/state.json', { ...state, packageVersion: OLD });
  const own = `{\r\n\t"private": true,\r\n\t"dependencies": {\r\n\t\t"${PEOS}": "~${OLD}",\r\n\t\t"${OPENSPEC}": "${SPEC}"\r\n\t},\r\n\t"name": "mi-web"\r\n}\r\n`;
  write(root, 'package.json', own);
  assert.equal((await peos(root, 'upgrade', '--apply')).code, 0);
  assert.equal(snapshot(root)['package.json'],
    `{\r\n\t"private": true,\r\n\t"dependencies": {\r\n\t\t"${OPENSPEC}": "${SPEC}"\r\n\t},\r\n\t"name": "mi-web",\r\n\t"devDependencies": {\r\n\t\t"${PEOS}": "${NEW}"\r\n\t}\r\n}\r\n`);
});

test('si upgrade no puede empezar, imprime el comando que sigue', { timeout: 180_000 }, async () => {
  const root = await project();
  const stops = async (code) => {
    const original = snapshot(root);
    const stopped = await peos(root, 'upgrade', '--apply');
    assert.equal(stopped.code, 2, stopped.out);
    assert.match(stopped.out, new RegExp(`${code}[\\s\\S]*No se escribió nada`));
    assert.deepEqual(snapshot(root), original);
    return stopped;
  };
  write(root, 'package.json', { ...json(root, 'package.json'), devDependencies: { [OPENSPEC]: SPEC, [PEOS]: '0.4.0' } });
  await follow(root, await stops('UPGRADE_DEPENDENCY_COLLISION'), PIN);
  rmSync(path.join(root, 'package-lock.json'));
  await follow(root, await stops('UPGRADE_LOCKFILE_UNUSABLE'), `npm install -D -E ${ALL}`);

  // Un archivo de PEOS editado por su dueño: mover su versión basta, y se conserva.
  const [governed, own] = ['.github/workflows/project-constructor.yml', '.github/workflows/mio.yml'];
  write(root, governed, `${snapshot(root)[governed]}# mi cambio\n`);
  const edited = snapshot(root);
  const refused = await peos(root, 'upgrade', '--apply');
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /project-constructor\.yml[\s\S]*Mueve tu versión a otro archivo y repite el comando/);
  assert.deepEqual(snapshot(root), edited);
  renameSync(path.join(root, governed), path.join(root, own));
  assert.equal((await peos(root, 'upgrade', '--apply')).code, 0);
  assert.equal(snapshot(root)[own], edited[governed]);
  assert.doesNotMatch(snapshot(root)[governed], /mi cambio/);

  // Aún sin PEOS: el comando es el de agregarlo. Lo ejecuta este mismo CLI, sin pasar por npx.
  rmSync(path.join(root, '.project-constructor'), { recursive: true });
  const fresh = await peos(root, 'upgrade', '--check');
  assert.equal(fresh.code, 2);
  const [, args] = new RegExp(`\`npx --yes ${PEOS}@${NEW} (bootstrap --target \\. --adopt)\``).exec(fresh.out) ?? [];
  assert.ok(args, fresh.out);
  await save(root);
  assert.equal((await peos(root, ...args.split(' '))).code, 0);
  const again = await peos(root, 'bootstrap', '--adopt');
  assert.equal(again.code, 0, again.out);
});

test('con otro gestor en la raíz todo dice el mismo comando, y es de ese gestor', { timeout: 180_000 }, async () => {
  const root = await project();
  rmSync(path.join(root, 'package-lock.json'));
  write(root, 'pnpm-lock.yaml', '');
  await save(root);
  const original = snapshot(root);
  const command = `\`pnpm add -D -E ${PEOS}@${NEW}\``;
  const said = [];
  for (const args of [['upgrade', '--check'], ['upgrade', '--apply'], ['sync']]) {
    const stopped = await peos(root, ...args);
    assert.equal(stopped.code, 2, stopped.out);
    assert.ok(stopped.out.includes(command), stopped.out);
    assert.doesNotMatch(stopped.out, /`npm /);
    said.push(stopped.out);
  }
  assert.deepEqual(said, Array(3).fill(said[0]), 'un solo mensaje');
  assert.deepEqual(snapshot(root), original);
  // Lo que hace ese comando, sin exigir que pnpm esté instalado aquí.
  assert.equal((await execute(root, `npm install --no-package-lock -D -E ${PEOS}@${NEW}`, [], { shell: true })).code, 0);
  const applied = await peos(root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.match(applied.out, /Falta: 1\) pnpm run project-os:check 2\)/);
  assert.equal(existsSync(path.join(root, 'package-lock.json')), false);
  for (const args of [['hooks'], ['sync', '--check'], ['upgrade', '--check']]) assert.equal((await launcher(root, ...args)).code, 0, String(args));
  const report = JSON.parse((await peos(root, 'doctor', '--json')).out).results;
  assert.equal(report.find(({ id }) => id === 'dependencies.lockfile').status, 'PASS');
  // Fijada, pero sin instalar.
  rmSync(path.join(root, 'node_modules'), { recursive: true });
  assert.ok((await launcher(root, 'hooks')).out.includes('ejecuta `pnpm install`.'));
  assert.ok((await peos(root, 'upgrade', '--apply')).out.includes('`pnpm install`'));
});

test('con el lock roto se dice el comando que lo rehace, y con package.json roto cuál corregir', { timeout: 240_000 }, async () => {
  const conflict = (text) => text.replace('\n', '\n<<<<<<< HEAD\n  "private": true,\n=======\n  "private": false,\n>>>>>>> otra\n');
  const bom = (text) => `\ufeff${text}`;
  const v1 = (text) => JSON.stringify({
    lockfileVersion: 1,
    dependencies: Object.fromEntries(Object.entries(JSON.parse(text).packages).filter(([name]) => name).map(([name, entry]) => [name.replace('node_modules/', ''), entry])),
  });
  for (const isolated of [false, true]) {
    const root = await project({ isolated });
    const folder = isolated ? `${TOOLS}/` : '';
    const read = (file) => readFileSync(path.join(root, file), 'utf8');
    const [lock, manifestFile] = [`${folder}package-lock.json`, `${folder}package.json`];
    const good = { [lock]: read(lock), [manifestFile]: read(manifestFile) };
    for (const damage of [conflict, bom]) {
      write(root, manifestFile, damage(good[manifestFile]));
      const stopped = await peos(root, 'upgrade', '--apply');
      assert.equal(stopped.code, 2, stopped.out);
      assert.ok(stopped.out.includes(`Corrige ${manifestFile}, guárdalo en UTF-8 sin BOM y repite el comando.`), stopped.out);
      assert.doesNotMatch(stopped.out, /npm|UNEXPECTED/);
    }
    for (const damage of [conflict, bom, v1]) {
      write(root, manifestFile, good[manifestFile]);
      write(root, lock, damage(good[lock]));
      const original = snapshot(root);
      const stopped = await peos(root, 'upgrade', '--apply');
      assert.equal(stopped.code, 2, stopped.out);
      assert.deepEqual(snapshot(root), original);
      await follow(root, stopped, `npm install -D -E ${isolated ? `--ignore-scripts --prefix "${TOOLS}" ` : ''}${ALL}`);
    }
    assert.equal((await peos(root, 'upgrade', '--apply')).code, 0);
  }
});
