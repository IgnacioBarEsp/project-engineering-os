import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, watch } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { archive, archived, beforeArchiving, bytes, change, copies, open, project, state, tampered, TIMEOUT } from './helpers.mjs';

test('si el proyecto no deja escribir, dice dónde y cómo darle permiso, y respeta los permisos de cada archivo', TIMEOUT, () => {
  const web = project();
  change(web, 'base');
  assert.equal(archive(web, 'base').status, 0);
  change(web);
  web.write('openspec/changes/ver/specs/base/spec.md', web.read('openspec/changes/ver/specs/ver/spec.md').replace('Requirement: Ver', 'Requirement: Otra'));
  web.commit();
  const mode = (file) => statSync(web.at(file)).mode & 0o777;
  const [before, closed] = [state(web), archived(web)];
  // Windows no tiene carpetas de solo lectura, y macOS no se queja de la que se mueve.
  const folders = { win32: [], linux: ['openspec/changes', 'openspec/specs', 'openspec/changes/ver'] }[process.platform] ?? ['openspec/changes', 'openspec/specs'];
  for (const file of ['openspec/specs/base/spec.md', 'openspec/changes/ver/.openspec.yaml', ...folders]) {
    chmodSync(web.at(file), folders.includes(file) ? 0o555 : 0o444);
    const locked = mode(file);
    const { out, status } = archive(web);
    const after = mode(file);
    const [, named, order] = out.match(/No archivé «ver»\. No cambié nada: no tienes permiso para escribir en (\S+)\. Dátelo con `(.+?)` y repite\./) ?? [];
    // La orden que da lo arregla.
    const given = web.shell(order ?? 'exit 1');
    if (given.status !== 0) chmodSync(web.at(file), 0o755);
    assert.equal(status, 1, out);
    assert.equal(named, file, out);
    assert.equal(given.status, 0, given.out);
    assert.equal(order, process.platform === 'win32' ? `attrib -R "${file.replaceAll('/', '\\')}"` : 'chmod -R u+w openspec');
    assert.equal(mode(file) & 0o200, 0o200, order);
    assert.doesNotMatch(out, /project-os-archivo|ciérral/);
    assert.equal(after, locked, file);
    assert.deepEqual(state(web), before, file);
    assert.deepEqual(archived(web), closed, file);
    assert.deepEqual(copies(), [], file);
  }

  // Lo de solo lectura que no hay que escribir se archiva igual y sigue como estaba, aunque algo vigile la carpeta.
  // Un enlace roto tampoco lo impide. Va antes del commit: fuera de Windows, Git lo ve como trabajo sin guardar.
  symlinkSync(web.at('no-existe'), web.at('openspec/roto'), 'junction');
  change(web, 'dos');
  for (const [id, folder, order] of [
    ['ver', ['specs', 0o555], () => {
      const watchers = ['', 'specs'].map((name) => watch(web.at(`openspec/changes/ver/${name}`)).on('error', () => {}));
      try { return archive(web); } finally { watchers.forEach((watcher) => watcher.close()); }
    }],
    ['dos', ['.', 0o700], () => tampered(web, "fs.renameSync = () => boom('EPERM');", 'dos')],
  ]) {
    const kept = [['proposal.md', 0o444], ...(process.platform === 'win32' ? [] : [folder])];
    for (const [name, bits] of kept) chmodSync(web.at(`openspec/changes/${id}/${name}`), bits);
    const { out, status } = order();
    const target = [`openspec/changes/archive/${archived(web).find((name) => name.endsWith(`-${id}`))}`, `openspec/changes/${id}`].find((name) => existsSync(web.at(name)));
    const modes = kept.map(([name]) => [name, mode(`${target}/${name}`)]);
    for (const [name] of kept) chmodSync(web.at(`${target}/${name}`), 0o755);
    assert.equal(status, 0, out);
    assert.deepEqual(modes, kept);
    assert.equal(existsSync(web.at(`openspec/changes/${id}`)), false);
    assert.deepEqual(copies(), []);
    rmSync(web.at('openspec/roto'), { force: true });
    web.commit();
  }
});

test('si una spec no se puede escribir o alguien la cambia mientras tanto, no se pierde nada', TIMEOUT, () => {
  const web = project();
  // Corre `code` y falla en esa escritura.
  const order = (code, { id = 'ver', nth = 2 } = {}) => {
    return tampered(web, `let times = 0;\nfs.writeFileSync = (file, ...rest) => {\n  if (ours(file) && (times += 1) === ${nth}) { ${code} boom('EBUSY'); }\n  return real.writeFileSync(file, ...rest);\n};`, id);
  };

  // Era la primera capability del proyecto, y mientras tanto alguien escribió otra: deshacer no se la lleva.
  change(web, 'base');
  const second = 'openspec/changes/base/specs/zeta/spec.md';
  web.write(second, web.read('openspec/changes/base/specs/base/spec.md').replace('Requirement: Ver', 'Requirement: Zeta'));
  rmSync(web.at('openspec/specs'), { force: true, recursive: true });
  web.commit();
  const first = order("fs.mkdirSync('openspec/specs/otra'); real.writeFileSync('openspec/specs/otra/spec.md', 'Mi texto.\\n');", { id: 'base' });
  assert.match(first.out, /No cambié nada: [^]*EBUSY/);
  assert.deepEqual(readdirSync(web.at('openspec/specs')), ['otra']);
  assert.equal(web.read('openspec/specs/otra/spec.md'), 'Mi texto.\n');
  rmSync(web.at('openspec/specs'), { recursive: true });
  rmSync(path.dirname(web.at(second)), { recursive: true });
  web.commit();
  assert.equal(archive(web, 'base').status, 0);
  // Guardada sin UTF-8, como la deja un editor viejo: deshacer devuelve los mismos bytes.
  appendFileSync(web.at('openspec/specs/base/spec.md'), Buffer.from('Este a\u00f1o.\n', 'latin1'));
  web.commit();
  // Un cambio que crea una capability y toca otra ya publicada.
  change(web);
  web.write('openspec/changes/ver/specs/base/spec.md', web.read('openspec/changes/ver/specs/ver/spec.md').replace('Requirement: Ver', 'Requirement: Otra'));
  web.commit();
  const [before, published] = [state(web), 'openspec/specs/base/spec.md'];
  const original = readFileSync(web.at(published));

  // Alguien la edita mientras OpenSpec trabaja: se queda su edición.
  const real = web.read('node_modules/@fission-ai/openspec/bin/openspec.js');
  beforeArchiving(web, `fs.appendFileSync(project + '${published}', 'Una nota.\\n');`);
  const edited = archive(web);
  assert.equal(edited.status, 1, edited.out);
  assert.match(edited.out, /No cambié nada: openspec\/specs\/base\/spec\.md cambió mientras archivaba\. Repite\.\n$/);
  assert.ok(web.read(published).endsWith('Una nota.\n'));
  web.git('checkout', '--', published);
  assert.deepEqual(state(web), before);
  web.write('node_modules/@fission-ai/openspec/bin/openspec.js', real);

  // Si algo borra la copia mientras tanto, lo dice sin enseñar una traza.
  beforeArchiving(web, "process.on('exit', () => fs.rmSync('openspec/changes/archive', { recursive: true }));");
  const swept = archive(web);
  assert.equal(swept.status, 1, swept.out);
  assert.match(swept.out, /\nNo archivé «ver»\. No cambié nada: algo falló al prepararlo\. [^\n]*repite\. \(ENOENT[^\n]*\)\n$/);
  assert.deepEqual(copies(), []);
  assert.deepEqual(state(web), before);
  web.write('node_modules/@fission-ai/openspec/bin/openspec.js', real);

  // Falla al escribir la primera o la segunda: deshace la carpeta y lo escrito.
  for (const nth of [1, 2]) {
    const halfway = order('', { nth });
    assert.equal(halfway.status, 1, halfway.out);
    assert.match(halfway.out, /No cambié nada: [^]*EBUSY/);
    assert.deepEqual(copies(), []);
    assert.deepEqual(state(web), before);
    assert.deepEqual(readFileSync(web.at(published)), original);
  }
  assert.deepEqual(readdirSync(web.at('openspec/specs')), ['base'], 'una carpeta vacía haría fallar project-os:check');

  // Si además alguien edita lo que ya estaba escrito, no lo pisa: dice que quedó a medias y dónde está lo de antes.
  const kept = order("real.writeFileSync(process.cwd() + '/openspec/specs/base/spec.md', 'Mi texto.\\n');");
  assert.equal(kept.status, 1, kept.out);
  const [, copy] = kept.out.match(/Quedó a medias[^]* está en (.+?)\. /);
  assert.equal(web.read(published), 'Mi texto.\n');
  assert.deepEqual(state(open(copy)).filter(([name]) => !name.startsWith('changes')), before.filter(([name]) => !name.startsWith('changes')));
  assert.ok(existsSync(path.join(copy, 'openspec/changes/ver/proposal.md')));
  rmSync(path.dirname(copy), { recursive: true });
});
