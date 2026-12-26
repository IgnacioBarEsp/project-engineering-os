import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, watch, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { applyManagedBlock } from '../src/opsx-adapt.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT = { timeout: 180_000 };
const LONG = { timeout: 300_000 };
const workspace = realpathSync(mkdtempSync(path.join(tmpdir(), 'peos cierre ñ ')));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
const temporary = path.join(workspace, 'tmp');
mkdirSync(temporary);
const copies = () => readdirSync(temporary).filter((name) => name.startsWith('project-os-archivo-'));
// `openspec init` escribe en la carpeta personal de Codex: aquí, en una temporal.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name))),
  CODEX_HOME: path.join(workspace, 'codex'), OPENSPEC_TELEMETRY: '0', TEMP: temporary, TMP: temporary, TMPDIR: temporary, XDG_CONFIG_HOME: path.join(workspace, 'config'),
};
const LAUNCHER = '.project-constructor/project-os.mjs';
const PURPOSE = 'Enseña a cada persona qué clases hay y cuánto cuestan ($& incluido).\nSolo lee; no reserva.';
let count = 0;

function open(root) {
  // Con la entrada estándar cerrada, como la tiene un agente.
  const launch = (command, args, options = {}) => {
    const { status, stderr, stdout } = spawnSync(command, args, { cwd: root, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...options });
    return { out: `${stdout}${stderr}`, status };
  };
  const at = (file) => path.join(root, file);
  const web = {
    at,
    commit: () => { web.git('add', '-A'); web.git('commit', '--allow-empty', '-qm', 'x'); },
    git: (...args) => {
      const { out, status } = launch('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args]);
      assert.equal(status, 0, out);
      return out.trim();
    },
    node: (...args) => launch(process.execPath, args),
    inside: (folder, ...args) => launch(process.execPath, args, { cwd: at(folder) }),
    npm: (script) => web.shell(`npm run --silent ${script}`),
    shell: (order) => launch(order, [], { shell: true }),
    read: (file) => readFileSync(at(file), 'utf8'),
    write: (file, text) => {
      mkdirSync(path.dirname(at(file)), { recursive: true });
      writeFileSync(at(file), text);
    },
  };
  return web;
}

function duplicate(base) {
  const root = path.join(workspace, `p${count += 1}`);
  cpSync(base, root, { filter: () => true, recursive: true }); // Sin `filter`, la ñ tumba Node 22 en Windows.
  return open(root);
}

/** Un proyecto sembrado y con sus pasos hechos, con el PEOS de aquí y la OpenSpec fijada. Se prepara una vez y se copia. */
function project() {
  const base = path.join(workspace, 'base');
  if (existsSync(base)) return duplicate(base);
  mkdirSync(base);
  const web = open(base);
  web.write('package.json', '{"name":"web","version":"1.0.0","type":"module","scripts":{"test":"node --test"}}\n');
  web.write('.gitignore', 'node_modules/\ncorridas.log\n');
  web.git('init', '-q', '-b', 'main');
  web.git('config', 'core.autocrlf', 'false');
  web.commit();
  assert.equal(web.node(path.join(packageRoot, 'bin/project-os.mjs'), 'bootstrap', '--adopt', '--target', '.').status, 0);
  // Lo que deja `npm install`.
  const packages = {};
  for (const [name, folder, files] of [
    ['@fission-ai/openspec', path.join(packageRoot, 'node_modules/@fission-ai/openspec'), ['bin/openspec.js', 'dist/core/specs-apply.js']],
    ['create-project-engineering-os', packageRoot, ['src/cli.mjs']],
  ]) {
    const { version } = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'));
    packages[`node_modules/${name}`] = { version };
    web.write(`node_modules/${name}/package.json`, JSON.stringify({ name, type: 'module', version }));
    for (const file of files) web.write(`node_modules/${name}/${file}`, `export * from ${JSON.stringify(pathToFileURL(path.join(folder, file)).href)};\n`);
  }
  web.write('package-lock.json', JSON.stringify({ packages }));
  web.write('node_modules/create-project-engineering-os/bin/project-os.mjs', "import { runCli } from '../src/cli.mjs';\n\nprocess.exitCode = await runCli(process.argv.slice(2));\n");
  web.write('node_modules/.bin/project-os.cmd', '@node "%~dp0/../create-project-engineering-os/bin/project-os.mjs" %*\r\n');
  web.write('node_modules/.bin/project-os', '#!/bin/sh\nexec node "$(dirname "$0")/../create-project-engineering-os/bin/project-os.mjs" "$@"\n');
  chmodSync(web.at('node_modules/.bin/project-os'), 0o755);
  for (const step of ['openspec:init', 'project-os:opsx:adapt']) {
    const { out, status } = web.npm(step);
    assert.equal(status, 0, out);
  }
  web.commit();
  return project();
}

/** Un cambio terminado, como lo pide la guía: sin `## Why`, que nadie pide. */
function change(web, id = 'ver', { purpose = PURPOSE, result = 2, task = 'x' } = {}) {
  const folder = `openspec/changes/${id}`;
  assert.equal(web.node('.project-constructor/openspec.mjs', 'new', 'change', id).status, 0);
  web.write(`${folder}/proposal.md`, `## Pedido\n\n- P1: «quiero ver las clases»\n\n## Alcance\n\n- \`src/${id}/**\`\n- \`test/${id}.test.js\`\n\n## Criterios\n\n- Se ven.\n\n## Qué no\n\n- Pagos.\n`);
  // Con los fines de línea y la marca invisible que deja un editor en Windows.
  web.write(`${folder}/specs/${id}/spec.md`, `${purpose && `\uFEFF## Purpose\n\n${purpose}\n\n`}## ADDED Requirements\n\n### Requirement: Ver\nLa web SHALL mostrar las clases.\n\n#### Scenario: Hay clases (P1)\n- **WHEN** entra\n- **THEN** las ve\n- **PRUEBA** \`test/${id}.test.js\` :: muestra las clases\n`.replaceAll('\n', '\r\n'));
  if (task) web.write(`${folder}/tasks.md`, `- [x] 1.1 Mostrar\n- [${task}] 1.2 Probar\n`);
  web.write(`src/${id}/index.js`, `export const ver = () => ${result};\n`);
  web.write(`test/${id}.test.js`, `import assert from 'node:assert/strict';\nimport { appendFileSync } from 'node:fs';\nimport test from 'node:test';\nimport { ver } from '../src/${id}/index.js';\n\ntest('muestra las clases', () => {\n  appendFileSync('corridas.log', 'x');\n  assert.equal(ver(), 2);\n});\n`);
  web.commit();
}

/** La orden de archivar que enseña la guía sembrada, y nada más. */
function archive(web, id = 'ver') {
  const guide = ['AGENTS.md', 'docs/engineering/SDD_WORKFLOW.md'].map((file) => web.read(file));
  const taught = guide.map((text) => [...new Set(text.match(/node \S*openspec\.mjs archive [^`\n]*/g))]);
  assert.deepEqual(taught, [['node .project-constructor/openspec.mjs archive <id>'], ['node .project-constructor/openspec.mjs archive <id>']]);
  return web.node(...taught[0][0].replace('<id>', id).split(' ').slice(1));
}

const ORDER = '.project-constructor/openspec.mjs';
const files = (web, folder) => readdirSync(web.at(folder), { recursive: true }).filter((name) => statSync(web.at(`${folder}/${name}`)).isFile()).sort();
const state = (web) => files(web, 'openspec').map((name) => [name, web.read(`openspec/${name}`)]);

/** Código que corre antes que la OpenSpec real cuando le toca archivar, con `project` en la carpeta del proyecto. */
function beforeArchiving(web, code) {
  const file = 'node_modules/@fission-ai/openspec/bin/openspec.js';
  const real = web.read(file).match(/from (".*")/)[1];
  web.write(file, `import fs from 'node:fs';\nconst project = ${JSON.stringify(`${web.at('.')}/`)};\nif (process.argv.includes('archive')) { ${code} }\nawait import(${real});\n`);
}

/** La orden de archivar, con `code` cambiando antes funciones de `fs`; las de verdad quedan en `real`. */
function tampered(web, code, id = 'ver') {
  const file = web.at('node_modules/trampa.mjs');
  writeFileSync(file, `import fs from 'node:fs';\nimport { syncBuiltinESMExports } from 'node:module';\nconst real = { ...fs };\nconst project = ${JSON.stringify(web.at('openspec'))};\nconst ours = (file) => String(file).startsWith(project);\nconst boom = (code) => { throw Object.assign(new Error(\`\${code}: en uso\`), { code }); };\n${code}\nsyncBuiltinESMExports();\n`);
  return web.node('--import', pathToFileURL(file).href, ORDER, 'archive', id);
}

const archived = (web) => (existsSync(web.at('openspec/changes/archive')) ? readdirSync(web.at('openspec/changes/archive')) : []).filter((name) => /^\d{4}/.test(name));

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
  assert.doesNotMatch(check.out, /WARN|FAIL\]/);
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

const CONTRACT = '.project-os/openspec-ownership.json';
const REGISTRY = '.project-constructor/state.json';
const COPIES = '.project-constructor/opsx-transactions';
const CONFIG = '.project-constructor/config.json';
const peos = (web, ...args) => web.node(path.join(packageRoot, 'bin/project-os.mjs'), ...args, '--target', '.');
const bytes = (web, list) => Object.fromEntries(list.map((file) => [file, existsSync(web.at(file)) ? readFileSync(web.at(file), 'latin1') : null]));
/** Los archivos que no están como antes. */
const different = (web, before) => Object.entries(bytes(web, Object.keys(before))).filter(([file, text]) => text !== before[file]).map(([file]) => file);
const convert = (web, list, eol) => list.forEach((file) => web.write(file, web.read(file).replaceAll(/\r?\n/g, eol)));

/** Deja el contrato como si lo hubiera sembrado una versión anterior. */
function seed(web, contract) {
  const registry = JSON.parse(web.read(REGISTRY));
  registry.files[CONTRACT].hash = registry.files[CONTRACT].sourceHash = createHash('sha256').update(contract).digest('hex');
  web.write(CONTRACT, contract);
  web.write(REGISTRY, JSON.stringify(registry));
}
/** El proyecto antes de actualizar: el contrato de la 1.0.0 y los archivos de OpenSpec como los dejaba, con los pasos oficiales para archivar. */
function former(eol = '\n') {
  const base = path.join(workspace, 'former');
  if (!existsSync(base)) {
    const web = project();
    assert.equal(web.npm('openspec:init').status, 0);
    seed(web, readFileSync(path.join(packageRoot, 'test/fixtures/seeds-1.0.0/openspec-ownership.json'), 'utf8').replaceAll('\r\n', '\n'));
    const lock = JSON.parse(web.read('package-lock.json'));
    web.write('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...lock.packages } }));
    rmSync(web.at(COPIES), { force: true, recursive: true });
    renameSync(web.at('.'), base);
  }
  const web = duplicate(base);
  const list = web.git('ls-files').split('\n');
  const generated = list.filter((file) => /^\.\w+\/(?:commands|prompts|skills)\/(?:opsx|openspec-)/.test(file));
  // La 1.0.0 cambiaba las llamadas a OpenSpec, menos en las skills de los demás agentes, y añadía sus tres bloques.
  for (const file of generated.filter((name) => !name.includes('/skills/') || name.startsWith('.codex/'))) {
    const text = web.read(file).replaceAll(/\bopenspec(?=:\*| +(?:archive|context|doctor|init|instructions|list|new|show|status|store|update|validate)\b)/g, 'node ./.project-constructor/openspec.mjs');
    const block = JSON.parse(web.read(CONTRACT)).managedBlocks.find(({ targets }) => targets.includes(file));
    web.write(file, block ? applyManagedBlock(text, block) : text);
  }
  convert(web, generated, eol);
  web.commit();
  return { before: bytes(web, list), generated, web };
}
/** Actualiza y devuelve cómo deshacerlo. */
function upgrade(web) {
  const { out, status } = peos(web, 'upgrade', '--apply', '--json');
  assert.equal(status, 0, out);
  return ['rollback', '--transaction', JSON.parse(out).transaction.transactionId];
}
/** La orden, muerta de verdad la vez número `turn` que va a escribir un archivo de OpenSpec o su registro. */
function cut(web, turn, ...args) {
  const code = `import fs from 'node:fs/promises'; import { syncBuiltinESMExports } from 'node:module'; const { rename } = fs; let turn = 0;
    fs.rename = (from, to) => (/opsx|openspec-/.test(String(to).replace(/.*ownership.*/, '')) && (turn += 1) === ${turn} ? process.kill(process.pid, 'SIGKILL') : rename(from, to)); syncBuiltinESMExports();`;
  return web.node('--import', `data:text/javascript,${encodeURIComponent(code)}`, path.join(packageRoot, 'bin/project-os.mjs'), ...args, '--target', '.');
}
const undo = (web, order) => { const run = peos(web, ...order); assert.equal(run.status, 0, run.out); return run.out; };

test('rollback devuelve byte a byte los archivos de OpenSpec, con LF y con CRLF', LONG, () => {
  for (const eol of ['\n', '\r\n']) {
    const { before, generated, web } = former(eol);
    const order = upgrade(web);
    assert.equal(generated.filter((file) => web.read(file).includes('**Cerrar y archivar**')).length, 9);
    // Git cambia los fines de línea sin que nadie edite, y repetir la adaptación no cambia qué había antes.
    if (eol === '\r\n') convert(web, generated, eol);
    else for (const step of ['openspec:init', 'project-os:opsx:adapt']) assert.equal(web.npm(step).status, 0);
    assert.doesNotMatch(undo(web, order), /Falta un paso/);
    assert.deepEqual(different(web, before), []);
    assert.match(undo(web, order), /ALREADY_ROLLED_BACK(?!.*Falta un paso)/s);
    assert.deepEqual(different(web, before), [], 'repetirlo no cambia nada');
  }
});

test('rollback devuelve los archivos de OpenSpec aunque se adaptaran después, a medias o nunca', LONG, () => {
  for (const later of ['después', 'a medias', 'nunca']) {
    const { before, generated, web } = former('\r\n');
    const tools = ['node_modules/@fission-ai', 'node_modules/aparte'].map(web.at);
    renameSync(...tools);
    const order = upgrade(web);
    renameSync(...tools.reverse());
    assert.deepEqual(different(web, before).filter((file) => generated.includes(file)), []);
    web.write('.otro/skills/openspec-propia/SKILL.md', 'Usa `node ./.project-constructor/openspec.mjs list`.\n');
    if (later === 'después') assert.equal(web.npm('project-os:opsx:adapt').status, 0);
    if (later === 'a medias') assert.equal(cut(web, 80, 'opsx-adapt').out, '');
    assert.equal(different(web, before).some((file) => generated.includes(file)), later !== 'nunca');
    assert.doesNotMatch(undo(web, order), /Falta un paso/, later);
    assert.deepEqual(different(web, before), [], later);
  }
});

test('rollback conserva y nombra lo que alguien cambió después, y no toca lo que no es de esa orden', LONG, () => {
  const { before, generated, web } = former();
  const order = upgrade(web);
  const [edited, erased, added] = ['.claude/commands/opsx/archive.md', '.cursor/skills/openspec-explore/SKILL.md', '.otro/skills/openspec-propia/SKILL.md'];
  appendFileSync(web.at(edited), '\nMi nota.\n');
  rmSync(web.at(erased));
  web.write(added, 'Usa `openspec status`.\n');
  assert.equal(web.npm('project-os:opsx:adapt').status, 0);
  const mine = bytes(web, [edited, added]);
  assert.match(mine[added], /openspec\.mjs status/);
  const out = undo(web, order);
  assert.match(out, new RegExp(`\nFalta un paso: [^\n]*: ${edited}, ${erased}\\. [^\n]*opsx-adapt`.replaceAll('/', '\\/')));
  assert.deepEqual(bytes(web, [edited, added]), mine);
  assert.deepEqual(different(web, before), [edited, erased]);
  // Repetirlo tampoco los toca, ni los vuelve a nombrar.
  assert.doesNotMatch(undo(web, order), /Falta un paso/);
  assert.deepEqual(bytes(web, [edited, added]), mine);
  // Si después otra actualización escribió encima, el rollback de la primera no la deshace.
  const second = upgrade(web);
  const updated = bytes(web, Object.keys(before));
  undo(web, order);
  assert.deepEqual(different(web, updated), []);
  assert.doesNotMatch(undo(web, second), /Falta un paso/);
  assert.deepEqual(different(web, before), [edited, erased]);
  // La adopción creó el contrato: lo que se adaptó a mano después tampoco es suyo.
  const fresh = project();
  const own = bytes(fresh, generated);
  const [adoption] = readdirSync(fresh.at('.project-constructor/transactions')).filter((name) => name.startsWith('tx-'));
  assert.doesNotMatch(undo(fresh, ['rollback', '--transaction', adoption]), /OpenSpec/);
  assert.equal(existsSync(fresh.at(CONTRACT)), false);
  assert.deepEqual(different(fresh, own), []);
});

test('sin las copias, rollback termina, deja en orden los archivos de OpenSpec y nombra los que no pudo devolver', LONG, () => {
  for (const missing of ['todo', 'las copias', 'una', 'el registro', 'todo, con un contrato 0.1']) {
    const { before, generated, web } = former();
    // Ese contrato ya no se puede leer: el rollback tiene que terminar igual.
    if (missing.endsWith('0.1')) {
      const direct = 'npm exec --yes=false -- openspec';
      seed(web, web.read(CONTRACT).replaceAll('node ./.project-constructor/openspec.mjs', direct)
        .replace('npm run openspec:init', `${direct} init --tools codex,claude,cursor,github-copilot,opencode`).replace('npm run openspec:update', `${direct} update`));
      Object.assign(before, bytes(web, [CONTRACT]));
    }
    const order = upgrade(web);
    const [id] = readdirSync(web.at(COPIES)).filter((name) => /^\d/.test(name));
    const { operations } = JSON.parse(web.read(`${COPIES}/${id}/journal.json`));
    const [lost] = operations;
    // Ni un registro ilegible ni una configuración rota lo dejan a medias.
    if (missing === 'una') for (const file of [`${COPIES}/0-rota/journal.json`, CONFIG]) web.write(file, '{');
    rmSync(web.at({ 'las copias': `${COPIES}/${id}/backups`, una: lost.backup }[missing] ?? COPIES), { recursive: true });
    if (missing === 'el registro') web.write(COPIES, 'no es una carpeta');
    web.write('.claude/skills/propia/SKILL.md', 'Usa `node ./.project-constructor/openspec.mjs list`.\n');
    const out = undo(web, order);
    assert.ok(!out.includes('skills/propia'), 'solo nombra lo que genera OpenSpec');
    const named = generated.filter((file) => out.includes(file));
    const changed = different(web, before).filter((file) => file !== CONFIG);
    if (missing === 'todo') assert.equal(changed.length, 29); // Los demás se adaptan otra vez al contrato que volvió.
    if (missing === 'el registro' || missing.endsWith('0.1')) assert.match(out, /siguen como antes: .*opsx-adapt/); // Ahí tampoco se puede adaptar.
    else assert.deepEqual(named, missing === 'las copias' ? operations.map(({ target }) => target).sort() : changed, missing);
    if (missing === 'todo' || missing === 'las copias') assert.equal(web.npm('project-os:opsx:check').status, 0, missing);
    assert.ok(!different(web, before).includes(CONTRACT));
  }
});

test('un rollback cortado mientras devuelve los archivos de OpenSpec se termina repitiéndolo', LONG, () => {
  const health = (web) => {
    const [sync, doctor, opsx] = [['sync', '--check'], ['doctor'], ['opsx-check']].map((order) => JSON.parse(peos(web, ...order, '--json').out));
    return [sync.status, ...[...doctor.results, ...opsx.checks].map(({ id, status }) => `${id} ${status}`)];
  };
  const { before, web } = former();
  const healthy = health(web);
  for (const moment of ['antes de empezar', 'con un archivo a medio escribir', 'al anotar que terminó']) {
    const order = upgrade(web);
    // Primero anota que empieza; después, cada archivo y su nota.
    const { length } = JSON.parse(web.read(`${COPIES}/${readdirSync(web.at(COPIES)).sort().at(-1)}/journal.json`)).operations;
    const turn = { 'antes de empezar': 1, 'con un archivo a medio escribir': length + (length % 2), 'al anotar que terminó': 2 * length + 2 }[moment];
    assert.equal(cut(web, turn, ...order).out, '');
    const half = bytes(web, Object.keys(before));
    for (const other of [['sync'], ['upgrade', '--apply']]) assert.match(peos(web, ...other).out, new RegExp(`ROLLBACK_INCOMPLETE[^]*rollback .*${order.at(-1)}\\n`));
    assert.deepEqual(different(web, half), []);
    undo(web, order);
    assert.deepEqual(different(web, before), [], moment);
    assert.deepEqual(web.git('status', '--porcelain'), '', moment);
    assert.deepEqual(health(web), healthy, moment);
  }
});

test('con el contrato editado, una actualización cortada y repetida se deshace igual que sin el corte', LONG, () => {
  const { before, web } = former();
  web.write(CONTRACT, web.read(CONTRACT).replace('{\n', '{\n  "nota": "mía",\n'));
  const failed = peos(web, 'upgrade', '--apply', '--inject-failure-after', '1');
  assert.match(failed.out, /INJECTED_FAILURE/);
  undo(web, upgrade(web));
  assert.deepEqual(different(web, before), [CONTRACT]);
});
