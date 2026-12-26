import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { archive, archived, beforeArchiving, change, copies, cut, env, files, project, state, tampered, temporary, TIMEOUT } from './helpers.mjs';

/** Un cambio que crea una capability y toca otra, y `ends`: tras seguir un mensaje, archivar termina una sola vez y sin perder nada. */
function twoSpecs() {
  const web = project();
  change(web, 'base');
  assert.equal(archive(web, 'base').status, 0);
  change(web, 'pendiente');
  change(web);
  web.write('openspec/changes/ver/specs/base/spec.md', web.read('openspec/changes/ver/specs/ver/spec.md').replace('Requirement: Ver', 'Requirement: Otra'));
  web.commit();
  const [before, source] = [state(web), web.at('openspec/changes/ver')];
  const target = () => `openspec/changes/archive/${archived(web).find((name) => name.endsWith('-ver'))}`;
  const ends = (what) => {
    const { out, status } = archive(web);
    assert.equal(status, 0, `${what}: ${out}`);
    assert.equal(archived(web).filter((name) => name.endsWith('-ver')).length, 1, what);
    for (const [name, text] of before.filter(([file]) => /^changes[\\/]ver[\\/](?!\.openspec)/.test(file))) assert.equal(web.read(`${target()}/${name.slice(12)}`), text, name);
    assert.match(web.read('openspec/specs/base/spec.md'), /Requirement: Otra/);
    web.git('reset', '-q', '--hard');
    web.git('clean', '-fdq');
    assert.deepEqual(state(web), before);
  };
  return { before, ends, folder: 'openspec/changes/ver', source, target, web };
}

/** Copia encima de lo que haya. No usa `cpSync`: Node 22 no sabe pisar un archivo si la ruta lleva una ñ. */
function overlay(from, to) {
  if (statSync(from).isFile()) return writeFileSync(to, readFileSync(from));
  mkdirSync(to, { recursive: true });
  return readdirSync(from).forEach((name) => overlay(path.join(from, name), path.join(to, name)));
}

test('si algo tiene abierta la carpeta o una spec, no cambia nada y dice qué cerrar', TIMEOUT, async () => {
  const web = project();
  change(web);
  rmSync(web.at('openspec/changes/archive'), { force: true, recursive: true });
  const before = state(web);
  const folder = web.at('openspec/changes/ver');
  const blocked = (what) => {
    const { out, status } = archive(web);
    assert.equal(status, 1, `${what}: ${out}`);
    assert.match(out, /No archivé «ver»\. No cambié nada: [^]*openspec\/changes\/ver[^]*ciérral[^]*repite/, what);
    assert.deepEqual(state(web), before, what);
    assert.deepEqual(readdirSync(web.at('openspec/changes')), ['ver'], what);
  };
  const holding = async (command, args, options) => {
    const child = spawn(command, args, { ...options, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    await once(child.stdout, 'data');
    return async () => { child.kill(); await once(child, 'exit'); };
  };
  if (process.platform === 'win32') {
    // Una terminal parada en la carpeta, y un programa con un archivo suyo abierto.
    for (const [what, ...held] of [
      ['terminal', process.execPath, ['-e', "console.log('ya'); process.stdin.resume();"], { cwd: folder }],
      ['archivo', 'powershell', ['-NoProfile', '-Command', "$h = [IO.File]::Open($env:ABIERTO, 'Open', 'Read', 'Read'); 'ya'; Start-Sleep 600"], { env: { ...process.env, ABIERTO: path.join(folder, 'proposal.md') } }],
    ]) {
      const release = await holding(...held);
      try { blocked(what); } finally { await release(); }
    }
  }

  // Un servidor de desarrollo que vigila la carpeta no estorba.
  const watchers = ['', 'specs', 'specs/ver'].map((name) => watch(path.join(folder, name)).on('error', () => {}));
  const { out, status } = archive(web);
  watchers.forEach((watcher) => watcher.close());
  assert.equal(status, 0, out);
  assert.equal(existsSync(folder), false);
  assert.equal(web.npm('project-os:check').status, 0);
});

test('si la copia falla o no se puede deshacer, no se pierde nada y seguir lo que dice lo termina', TIMEOUT, () => {
  const { before, ends, folder, source, target, web } = twoSpecs();

  // Una copia que no copia, como la de un fallo de Node 22: no se borra el origen.
  const empty = tampered(web, "fs.renameSync = () => boom('EPERM');\nfs.cpSync = () => {};");
  assert.equal(empty.status, 1, empty.out);
  assert.match(empty.out, /No cambié nada: [^]*la copia de [^]* no quedó igual/);
  assert.deepEqual(state(web), before);
  assert.deepEqual(copies(), []);

  // No se puede deshacer: dice qué devolver y qué borrar.
  const yaml = "String(file).endsWith('.openspec.yaml')";
  for (const [what, code, back, drop] of [
    ['la vuelta no copia', `let times = 0;\nfs.renameSync = () => boom('EPERM');\nfs.cpSync = (...args) => { if ((times += 1) === 1) real.cpSync(...args); };\nfs.rmSync = (file, options) => {\n  if (file === ${JSON.stringify(source)}) { real.rmSync(file + '/proposal.md'); boom('EBUSY'); }\n  return real.rmSync(file, options);\n};`, [folder], ['target']],
    ['disco lleno', `fs.writeFileSync = (file, ...rest) => {\n  if (ours(file) && ${yaml}) { real.writeFileSync(file, ''); boom('ENOSPC'); }\n  return real.writeFileSync(file, ...rest);\n};`, [folder], []],
    ['todo se bloquea', `let dead = false;\nfs.writeFileSync = (file, ...rest) => { dead ||= ours(file) && ${yaml}; return dead ? boom('EBUSY') : real.writeFileSync(file, ...rest); };\nfor (const name of ['readFileSync', 'renameSync', 'rmSync']) fs[name] = (file, ...rest) => (dead && ours(file) ? boom('EBUSY') : real[name](file, ...rest));`, [folder, 'openspec/specs/base/spec.md'], ['target', 'openspec/specs/ver']],
  ]) {
    const { out, status } = tampered(web, code);
    assert.equal(status, 1, out);
    const [, copy, returned, removed] = out.match(/Quedó a medias [^\n]* está en (.+?)\. Si escribiste algo mientras tanto, guárdalo aparte\. Después copia de ahí, encima de lo que haya, (.+?)(?:; borra (.+?))?; y repite\.\n$/) ?? assert.fail(out);
    assert.deepEqual(returned.split(', '), back, what);
    assert.deepEqual(removed?.split(', ') ?? [], drop.map((name) => (name === 'target' ? target() : name)), what);
    assert.deepEqual(readdirSync(path.join(copy, 'openspec/changes')), ['ver'], 'solo lo que hay que comparar');
    for (const name of returned.split(', ')) overlay(path.join(copy, name), web.at(name));
    for (const name of removed?.split(', ') ?? []) rmSync(web.at(name), { recursive: true });
    rmSync(path.dirname(copy), { recursive: true });
    ends(what);
  }
});

test('si el proceso muere a mitad del cierre, repetir dice cómo terminarlo y no archiva dos veces', TIMEOUT, () => {
  const { ends, folder, source, target, web } = twoSpecs();
  // Copiando, o borrando ya el origen: quedan las dos carpetas.
  for (const code of [
    "fs.cpSync = (from, to, options) => { real.cpSync(from, to, options); real.rmSync(to + '/proposal.md'); process.exit(9); };",
    "fs.rmSync = (file) => { real.rmSync(file + '/proposal.md'); process.exit(9); };",
  ]) {
    assert.equal(tampered(web, `fs.renameSync = () => boom('EPERM');\n${code}`).status, 9);
    const { out, status } = archive(web);
    assert.equal(status, 1, out);
    assert.ok(out.endsWith(`ya existe ${target()}, sin terminar de cerrar. Si es este mismo cambio, porque algo cortó el cierre, copia a ${folder} lo que solo esté ahí, borra ${target()} y repite. Si es otro, cambia el nombre de ${folder} y repite.\n`), out);
    cpSync(web.at(target()), source, { filter: () => true, force: false, recursive: true });
    rmSync(web.at(target()), { recursive: true });
    ends(code);
  }

  // Muere con una spec publicada y la otra no.
  assert.equal(tampered(web, 'fs.writeFileSync = (file, ...rest) => { real.writeFileSync(file, ...rest); if (ours(file)) process.exit(9); };').status, 9);
  const cut = archive(web);
  assert.equal(cut.status, 1, cut.out);
  assert.match(cut.out, /«ver» ya está archivado[^\n]*\n[^]*devuelve su carpeta a openspec\/changes, deja openspec\/specs como estaba antes y repite/);
  renameSync(web.at(target()), source);
  web.git('checkout', '-q', '--', 'openspec/specs');
  ends('specs a medias');
  for (const name of copies()) rmSync(path.join(temporary, name), { recursive: true });
});

test('si otra orden archiva mientras tanto, no se mezcla con lo suyo ni lo deshace', TIMEOUT, () => {
  const web = project();
  change(web);
  const [before, real] = [state(web), web.read('node_modules/@fission-ai/openspec/bin/openspec.js')];
  const target = "project + 'openspec/changes/archive/' + new Date().toISOString().slice(0, 10) + '-ver'";

  // Aparece una carpeta con ese nombre.
  beforeArchiving(web, `fs.mkdirSync(${target}, { recursive: true }); fs.writeFileSync(${target} + '/proposal.md', 'De otra orden.\\n');`);
  const mixed = archive(web);
  assert.equal(mixed.status, 1, mixed.out);
  assert.match(mixed.out, /No cambié nada: otra orden archivó algo con ese nombre mientras tanto\. Repite y te digo cómo quedó\.\n$/);
  const [folder] = archived(web);
  assert.deepEqual(files(web, `openspec/changes/archive/${folder}`), ['proposal.md']);
  assert.equal(web.read(`openspec/changes/archive/${folder}/proposal.md`), 'De otra orden.\n');
  rmSync(web.at(`openspec/changes/archive/${folder}`), { recursive: true });
  assert.deepEqual(state(web), before);

  // La otra se lleva el cambio: antes de mover, o justo al mover.
  web.write('node_modules/@fission-ai/openspec/bin/openspec.js', real);
  for (const [order, reason] of [
    [() => { beforeArchiving(web, `fs.mkdirSync(project + 'openspec/changes/archive', { recursive: true }); fs.renameSync(project + 'openspec/changes/ver', ${target});`); return archive(web); }, /No cambié nada: openspec\/changes\/ver cambió mientras archivaba\. Repite\.\n$/],
    [() => tampered(web, 'fs.renameSync = (...args) => { real.renameSync(...args); real.renameSync(...args); };'), /No cambié nada: otra orden archivó algo con ese nombre/],
  ]) {
    rmSync(web.at('openspec/changes/archive'), { force: true, recursive: true });
    const { out, status } = order();
    web.write('node_modules/@fission-ai/openspec/bin/openspec.js', real);
    assert.equal(status, 1, out);
    assert.match(out, reason);
    assert.equal(existsSync(web.at('openspec/changes/ver')), false);
    assert.match(archive(web).out, /«ver» ya está archivado/);
    renameSync(web.at(`openspec/changes/archive/${archived(web)[0]}`), web.at('openspec/changes/ver'));
    assert.deepEqual(state(web), before);
    assert.deepEqual(copies(), []);
  }
});
