import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { archive, archived, beforeArchiving, change, copies, files, former, LAUNCHER, ORDER, project, PURPOSE, TIMEOUT, upgrade } from './helpers.mjs';

test('siguiendo la guía, archivar cierra el cambio, publica su propósito y deja todo en verde', TIMEOUT, () => {
  const web = project();
  change(web);
  web.write('openspec/changes/ver/specs/notas.md', 'No es una spec.\n');
  web.commit();
  const { out, status } = archive(web);
  assert.equal(status, 0, out);
  assert.equal(web.read('corridas.log'), 'x', 'la suite corre una sola vez');
  assert.match(out, /PASS 8 · FAIL 0 · WARN 0/);
  const [folder] = archived(web);
  assert.equal(out.trim().split('\n').at(-1), `«ver» quedó cerrado y archivado en openspec/changes/archive/${folder}. Sus specs ya están en openspec/specs.`);
  assert.doesNotMatch(out, /Why|TBD|\{/);
  assert.equal(existsSync(web.at('openspec/changes/ver')), false);
  assert.ok(web.read('openspec/specs/ver/spec.md').includes(`## Purpose\n${PURPOSE}\n\n## Requirements\n`), web.read('openspec/specs/ver/spec.md'));

  // Lo que la guía pide después: comprobar openspec/ y revisar el commit.
  const check = web.npm('project-os:check');
  assert.equal(check.status, 0, check.out);
  assert.doesNotMatch(check.out, /(?:WARN|FAIL)(?: [1-9]|\])/);
  web.git('add', '-A');
  const gate = web.node(LAUNCHER, 'gate', '--staged');
  assert.equal(gate.status, 0, gate.out);
  assert.doesNotMatch(gate.out, /sigue abierto/);
  assert.deepEqual(copies(), []);
  web.commit();
  const ci = web.node(LAUNCHER, 'gate', '--base', 'HEAD~1', '--run');
  assert.equal(ci.status, 0, ci.out);

  // Un cambio posterior sobre la misma capability no toca su propósito.
  change(web, 'otra', { task: null });
  assert.equal(existsSync(web.at('openspec/changes/otra/tasks.md')), false);
  web.write('openspec/changes/otra/specs/ver/spec.md', web.read('openspec/changes/otra/specs/otra/spec.md').replace('Requirement: Ver', 'Requirement: Otra').replace('Solo lee', 'Otro texto'));
  web.commit();
  const nested = web.inside('src/otra', `../../${ORDER}`, 'archive', 'otra');
  assert.equal(nested.status, 0, nested.out);
  assert.match(nested.out, /«otra» quedó cerrado y archivado/);
  assert.ok(web.read('openspec/specs/ver/spec.md').includes(PURPOSE));
  web.commit();

  // Repetir la orden dice que ya está; no manda a renombrar una carpeta que no existe.
  const again = archive(web);
  assert.equal(again.status, 1);
  assert.match(again.out, /«ver» ya está archivado/);
  assert.doesNotMatch(again.out, /Cambia el nombre/);

  // Reabrir un cambio cerrado: la marca vieja no vale, se avisa, y al cerrarlo otra vez queda una sola.
  const [last] = archived(web).filter((name) => name.endsWith('-ver'));
  renameSync(web.at(`openspec/changes/archive/${last}`), web.at('openspec/changes/ver'));
  web.write('src/ver/index.js', 'export const ver = () => 1 + 1;\n');
  web.git('add', '-A');
  assert.match(web.node(LAUNCHER, 'gate', '--staged').out, /«ver» sigue abierto y dice «cierre: comprobado»[^]*\.openspec\.yaml/);
  web.commit();
  const reopened = web.node(ORDER, 'archive', 'ver', '--skip-specs');
  assert.equal(reopened.status, 0, reopened.out);
  assert.equal(web.read(`openspec/changes/archive/${archived(web).find((name) => name.endsWith('-ver'))}/.openspec.yaml`).match(/^cierre: comprobado$/gm).length, 1);
});

test('con algo sin terminar no archiva, no cambia ningún archivo y dice qué corregir', TIMEOUT, () => {
  const web = project();
  for (const [id, options, reason] of [
    ['rota', { result: 1 }, /\[FAIL\] gate\.GATE_RUN_FAILED: npm run test /],
    ['lenta', { minutes: 0.001 }, /\[FAIL\] gate\.GATE_RUN_TIMEOUT: npm run test no terminó en 0\.001 min y lo corté: no es una prueba rota/],
    ['pendiente', { task: ' ' }, /\[FAIL\] change\.tasks: Tareas sin terminar en tasks\.md: 1\./],
    ['muda', { purpose: '' }, /\[FAIL\] change\.purpose: openspec\/changes\/muda\/specs\/muda\/spec\.md/],
  ]) {
    const policy = JSON.parse(web.read('.project-os/gate.json'));
    web.write('.project-os/gate.json', JSON.stringify({ ...policy, minutos: options.minutes ?? 10 }));
    web.commit();
    change(web, id, options);
    const { out, status } = archive(web, id);
    assert.equal(status, 1, out);
    assert.match(out, reason);
    assert.match(out.trim().split('\n').at(-1), new RegExp(`^No archivé «${id}»\\. No cambié nada: haz lo que se indica arriba y repite\\.$`));
    assert.equal(web.git('status', '--porcelain'), '');
    // Lo que se deja a medias no estorba al siguiente.
    rmSync(web.at(`openspec/changes/${id}`), { recursive: true });
    rmSync(web.at(`test/${id}.test.js`));
    web.commit();
  }
  // Sin decir cuál, no abre el menú de OpenSpec: nadie lo contestaría.
  const unnamed = web.node('.project-constructor/openspec.mjs', 'archive');
  assert.equal(unnamed.status, 1);
  assert.match(unnamed.out, /^No archivé «<id>»\. Falta decir qué cambio: usa el nombre de su carpeta en openspec\/changes\.\n$/);
  assert.match(web.node('.project-constructor/openspec.mjs', 'archive', '--help').out, /--skip-specs/);
  assert.deepEqual(archived(web), []);
});

test('si OpenSpec no va a poder archivar, no publica nada a medias', TIMEOUT, () => {
  const web = project();
  change(web);
  // Hoy y mañana, por si la prueba corre a medianoche.
  for (const wait of [0, 864e5]) web.write(`openspec/changes/archive/${new Date(Date.now() + wait).toISOString().slice(0, 10)}-ver/.openspec.yaml`, 'cierre: comprobado\n');
  web.commit();
  const { out, status } = archive(web);
  assert.equal(status, 1, out);
  assert.match(out, /^No archivé «ver»\. No cambié nada: ya existe openspec\/changes\/archive\/[\d-]{10}-ver\. Cambia el nombre/);
  assert.equal(web.git('status', '--porcelain'), '');
  assert.equal(existsSync(web.at('corridas.log')), false, 'lo dice antes de correr nada');

  // Sin publicarlas, --skip-specs dejaría el cambio cerrado y su spec perdida.
  rmSync(web.at('openspec/changes/archive'), { recursive: true });
  web.commit();
  const lost = web.node(ORDER, 'archive', 'ver', '--skip-specs');
  assert.equal(lost.status, 1, lost.out);
  assert.match(lost.out, /No archivé «ver»\. No cambié nada: sus specs no están en openspec\/specs[^]*Repite sin --skip-specs\.\n$/);
  assert.equal(web.git('status', '--porcelain'), '');

  // Con las specs ya publicadas a mano, OpenSpec no puede aplicarlas otra vez. El cierre dice cómo seguir.
  const delta = web.read('openspec/changes/ver/specs/ver/spec.md');
  const published = delta.replaceAll('\r\n', '\n').replace('## ADDED Requirements', '## Requirements');
  web.write('openspec/specs/ver/spec.md', published);
  web.commit();
  const again = archive(web);
  assert.equal(again.status, 1, again.out);
  assert.match(again.out, /\[WARN\] change\.synced: [^]*archiva con --skip-specs[^]*\nNo archivé «ver»\. No cambié nada\. OpenSpec dice: .*already exists/);
  assert.equal(web.git('status', '--porcelain'), '');
  // Si a mano se publicó solo una parte, dice qué falta: se perdería.
  web.write('openspec/changes/ver/specs/ver/spec.md', delta + delta.slice(delta.indexOf('### Requirement: Ver')).replace('Requirement: Ver', 'Requirement: Otra'));
  web.commit();
  const partial = web.node(ORDER, 'archive', 'ver', '--skip-specs');
  assert.equal(partial.status, 1, partial.out);
  assert.match(partial.out, /No cambié nada: «Otra» no está en openspec\/specs\/ver\/spec\.md, y así se perdería\. Cópialo ahí desde el cambio y repite\.\n$/);
  assert.equal(web.git('status', '--porcelain'), '');
  // Un requisito que el cambio quita no está publicado, y no falta.
  web.write('openspec/changes/ver/specs/ver/spec.md', `${delta}\n## REMOVED Requirements\n\n### Requirement: Vieja\n**Reason**: ya no hace falta.\n**Migration**: ninguna.\n`);
  web.commit();
  beforeArchiving(web, "console.log('Note: OpenSpec collects { anonymous } usage stats.');");
  const synced = web.node(ORDER, '--no-color', 'archive', 'ver', '--skip-specs');
  assert.equal(synced.status, 0, synced.out);
  assert.match(synced.out, /\n«ver» quedó cerrado y archivado en openspec\/changes\/archive\/[\d-]{10}-ver\.\n$/);
  assert.equal(web.read('openspec/specs/ver/spec.md'), published);
});

test('ninguna skill ni comando de OpenSpec enseña a mover la carpeta a mano', TIMEOUT, () => {
  const web = project();
  const generated = web.git('ls-files').split('\n').filter((file) => /^\.\w+\/(?:commands|prompts|skills)\/(?:opsx|openspec-)/.test(file));
  assert.equal(generated.length, 54);
  const [archiving, others] = [true, false].map((wanted) => generated.filter((file) => /archive/.test(path.posix.basename(file) + file.split('/').at(-2)) === wanted));
  assert.equal(archiving.length, 9);
  for (const file of archiving) {
    assert.match(web.read(file), /^2\. .*\n\n[^#]*^ +node \.\/\.project-constructor\/openspec\.mjs archive "<name>"$/m, file);
    assert.doesNotMatch(web.read(file), /mkdir|\bmv "|openspec-sync-specs|Prompt user for confirmation/, file);
  }
  mkdirSync(web.at('.claude/commands/notas.md')); // Lo que no se puede leer no detiene el control.
  for (const file of others) assert.doesNotMatch(web.read(file), /\bmv "/, file);

  // Si vuelve la de OpenSpec, aunque ya use la CLI del proyecto, el control lo dice y la orden que da lo arregla.
  assert.equal(web.npm('openspec:init').status, 0);
  const skill = '.claude/skills/openspec-archive-change/SKILL.md';
  const former = web.read(skill).replaceAll(/\bopenspec (?=status|list|store)/g, 'node ./.project-constructor/openspec.mjs ');
  assert.match(former, /\bmv "/);
  assert.equal(web.npm('project-os:opsx:adapt').status, 0);
  web.write(skill, former);
  const check = web.npm('project-os:opsx:check');
  assert.equal(check.status, 1);
  assert.match(check.out, /\[FAIL\] opsx\.local-cli-references: /);
  assert.doesNotMatch(check.out, /archive-by-hand/, 'lo que adapt arregla no se pide a mano');
  assert.equal(web.npm('project-os:opsx:adapt').status, 0);
  assert.equal(web.git('status', '--porcelain'), '');

  // Lo que la persona escribió antes o después de los pasos se queda, en los nueve.
  assert.equal(web.npm('openspec:init').status, 0);
  const official = new Map(archiving.map((file) => [file, web.read(file)]));
  for (const [file, text] of official) web.write(file, `${text.replace(/^2\. /m, '   Nota antes.\n\n2. ')}\n## Reglas del equipo\n\n- Nota después.\n`);
  const adapted = web.npm('project-os:opsx:adapt');
  assert.equal(adapted.status, 0, adapted.out);
  assert.doesNotMatch(adapted.out, /mueven la carpeta/);
  for (const file of archiving) {
    assert.match(web.read(file), /\n {3}Nota antes\.\n\n2\. \*\*Cerrar y archivar\*\*[^]*a mano\.\n\n## Reglas del equipo\n\n- Nota después\.\n/, file);
    assert.doesNotMatch(web.read(file), /\bmv "/, file);
  }

  // Si los editó por dentro, no se tocan esos pasos: se dice cuáles son y qué poner.
  for (const [file, text] of official) web.write(file, text.replace('3. **Check task', '   Nota en medio.\n\n3. **Check task'));
  web.write('.claude/skills/openspec-bulk-archive-change/SKILL.md', '# En lote\n\n      mv "<changeRoot>" "<planningHome.changesDir>/archive/x"\n');
  const left = web.npm('project-os:opsx:adapt');
  assert.equal(left.status, 0, left.out);
  const warned = web.npm('project-os:opsx:check');
  assert.equal(warned.status, 0, warned.out);
  assert.match(warned.out, /\[WARN\] opsx\.archive-by-hand: /);
  for (const { out } of [left, warned]) {
    assert.match(out, /archive <id>/);
    for (const file of [...archiving, '.claude/skills/openspec-bulk-archive-change/SKILL.md']) assert.ok(out.includes(file), file);
  }
  for (const file of archiving) {
    assert.match(web.read(file), /Nota en medio\./, file);
    assert.match(web.read(file), /\bmv "/, file);
  }
});

test('mover la carpeta a mano no pasa el commit ni la CI', TIMEOUT, () => {
  const web = project();
  web.git('checkout', '-qb', 'trabajo');
  change(web, 'ver', { result: 1 });
  const target = 'openspec/changes/archive/2026-01-02-ver';
  mkdirSync(web.at('openspec/changes/archive'), { recursive: true });
  renameSync(web.at('openspec/changes/ver'), web.at(target));
  const expected = [
    /FALLA .*«ver» se archivó sin pasar el cierre\./,
    /openspec\/changes\/archive\/2026-01-02-ver.*openspec\/changes\/ver\b.*`node \.project-constructor\/openspec\.mjs archive ver`/,
  ];
  const fails = (...args) => {
    const { out, status } = web.node(LAUNCHER, 'gate', ...args);
    assert.equal(status, 1, out);
    for (const text of expected) assert.match(out, text);
  };
  fails();
  web.git('add', '-A');
  fails('--staged');
  assert.equal(existsSync(web.at('corridas.log')), false, 'lo sabe sin correr las pruebas');
  web.commit();
  fails('--base', 'main', '--run');

  // Lo archivado en un commit anterior no detiene los siguientes, aunque la rama siga sin poder unirse.
  web.write('README.md', 'x\n');
  web.git('add', '-A');
  assert.equal(web.node(LAUNCHER, 'gate', '--staged').status, 0);

  // Con sus specs ya publicadas, como las deja `openspec archive`, la orden que da es otra.
  web.write('openspec/specs/ver/spec.md', '# ver\n');
  assert.match(web.node(LAUNCHER, 'gate').out, /archive ver --skip-specs`[^]*openspec\/specs[^]*## Purpose/);
  rmSync(web.at('openspec/specs/ver'), { recursive: true });

  // Seguir lo que dice lleva al cierre de verdad.
  renameSync(web.at(target), web.at('openspec/changes/ver'));
  web.write('src/ver/index.js', 'export const ver = () => 2;\n');
  web.commit();
  const { out, status } = archive(web);
  assert.equal(status, 0, out);
  web.git('add', '-A');
  assert.equal(web.node(LAUNCHER, 'gate', '--staged').status, 0);
});

test('lo que se archivó con la orden de antes no bloquea al actualizar PEOS', TIMEOUT, () => {
  const web = project();
  const order = web.read(ORDER);
  web.write(ORDER, order.replace('cierre: comprobado', 'x'));
  web.commit();
  const upgrade = () => { web.write(ORDER, order); web.commit(); };
  const byHand = (id, done = web.commit) => {
    change(web, id);
    renameSync(web.at(`openspec/changes/${id}`), web.at(`openspec/changes/archive/2026-01-02-${id}`));
    done();
  };
  const passes = (...args) => {
    const { out, status } = web.node(LAUNCHER, 'gate', ...args);
    assert.equal(status, 0, out);
    assert.doesNotMatch(out, /sin pasar el cierre/);
  };
  mkdirSync(web.at('openspec/changes/archive'), { recursive: true });

  // Una rama abierta: también puede cerrar otro cambio.
  web.git('checkout', '-qb', 'abierta');
  byHand('uno');
  upgrade();
  web.write('openspec/changes/archive/2026-01-02-uno/proposal.md', `${web.read('openspec/changes/archive/2026-01-02-uno/proposal.md')}\nUna nota posterior.\n`);
  web.commit();
  passes();
  passes('--base', 'main');
  change(web, 'dos');
  const { out, status } = archive(web, 'dos');
  assert.equal(status, 0, out);
  web.commit();
  // Desde ahí, mover a mano ya no pasa.
  byHand('tres');
  assert.match(web.node(LAUNCHER, 'gate', '--base', 'main').out, /«tres» se archivó sin pasar el cierre/);

  // La principal con commits sin subir, con las dos cosas en el mismo.
  web.git('checkout', '-q', 'main');
  web.git('update-ref', 'refs/remotes/origin/main', 'main');
  byHand('uno', upgrade);
  passes();
  passes('--base', 'origin/main');

  // La principal se actualizó y se trae a una rama que ya había archivado.
  web.git('checkout', '-qb', 'vieja', 'origin/main');
  byHand('cuatro');
  web.git('checkout', '-qb', 'nueva', 'origin/main');
  upgrade();
  web.git('update-ref', 'refs/remotes/origin/main', 'nueva');
  web.git('checkout', '-q', 'vieja');
  web.git('merge', '-q', '--no-edit', 'nueva');
  passes();
  passes('--base', 'origin/main');

  // Con `rebase` sí falla, y la salida que da sirve: también para un cambio de la 1.0.0, sin pedidos ni pruebas.
  web.git('checkout', '-qb', 'antigua', 'main~1');
  web.write('openspec/changes/archive/2026-01-02-cinco/proposal.md', '## Why\n\nHace falta.\n\n## What Changes\n\n- Una página.\n');
  web.write('openspec/changes/archive/2026-01-02-cinco/tasks.md', '- [x] 1.1 Página\n');
  web.commit();
  web.git('rebase', '-q', 'nueva');
  const rebased = web.node(LAUNCHER, 'gate', '--base', 'origin/main');
  assert.equal(rebased.status, 1, rebased.out);
  assert.match(rebased.out, /«cinco» se archivó sin pasar el cierre[^]*Si se archivó antes de actualizar PEOS y esto sale por un `rebase` o un `--squash`, deshazlo y une con `git merge`\./);
  web.git('reset', '-q', '--hard', 'ORIG_HEAD');
  web.git('merge', '-q', '--no-edit', 'origin/main');
  passes('--base', 'origin/main');
});
