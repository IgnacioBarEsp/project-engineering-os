import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rewriteBareOpenSpecCommands } from '../src/opsx-check.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT = { timeout: 180_000 };
const workspace = realpathSync(mkdtempSync(path.join(tmpdir(), 'peos cierre ')));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
// `openspec init` escribe en la carpeta personal de Codex: aquí, en una temporal.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name))),
  CODEX_HOME: path.join(workspace, 'codex'), OPENSPEC_TELEMETRY: '0', XDG_CONFIG_HOME: path.join(workspace, 'config'),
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
    npm: (script) => launch(`npm run --silent ${script}`, [], { shell: true }),
    read: (file) => readFileSync(at(file), 'utf8'),
    write: (file, text) => {
      mkdirSync(path.dirname(at(file)), { recursive: true });
      writeFileSync(at(file), text);
    },
  };
  return web;
}

/** Un proyecto sembrado y con sus pasos hechos, con el PEOS de aquí y la OpenSpec fijada. Se prepara una vez y se copia. */
function project() {
  const base = path.join(workspace, 'base');
  if (existsSync(base)) {
    const root = path.join(workspace, `p${count += 1}`);
    cpSync(base, root, { recursive: true });
    return open(root);
  }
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
  // Con los fines de línea de Windows, como la deja un editor allí.
  web.write(`${folder}/specs/${id}/spec.md`, `${purpose && `## Purpose\n\n${purpose}\n\n`}## ADDED Requirements\n\n### Requirement: Ver\nLa web SHALL mostrar las clases.\n\n#### Scenario: Hay clases (P1)\n- **WHEN** entra\n- **THEN** las ve\n- **PRUEBA** \`test/${id}.test.js\` :: muestra las clases\n`.replaceAll('\n', '\r\n'));
  web.write(`${folder}/tasks.md`, `- [x] 1.1 Mostrar\n- [${task}] 1.2 Probar\n`);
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
  web.commit();
  const ci = web.node(LAUNCHER, 'gate', '--base', 'HEAD~1', '--run');
  assert.equal(ci.status, 0, ci.out);

  // Un cambio posterior sobre la misma capability no toca su propósito.
  change(web, 'otra');
  web.write('openspec/changes/otra/specs/ver/spec.md', web.read('openspec/changes/otra/specs/otra/spec.md').replace('Requirement: Ver', 'Requirement: Otra').replace('Solo lee', 'Otro texto'));
  web.commit();
  assert.equal(archive(web, 'otra').status, 0);
  assert.ok(web.read('openspec/specs/ver/spec.md').includes(PURPOSE));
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
  for (const wait of [0, 864e5]) web.write(`openspec/changes/archive/${new Date(Date.now() + wait).toISOString().slice(0, 10)}-ver/proposal.md`, 'uno de antes\n');
  web.commit();
  const { out, status } = archive(web);
  assert.equal(status, 1, out);
  assert.match(out, /^No archivé «ver»\. No cambié nada: ya existe openspec\/changes\/archive\/[\d-]{10}-ver\. Cambia el nombre/);
  assert.equal(web.git('status', '--porcelain'), '');
  assert.equal(existsSync(web.at('corridas.log')), false, 'lo dice antes de correr nada');

  // Con las specs ya publicadas a mano, OpenSpec no puede aplicarlas otra vez. El cierre dice cómo seguir.
  rmSync(web.at('openspec/changes/archive'), { recursive: true });
  const published = web.read('openspec/changes/ver/specs/ver/spec.md').replaceAll('\r\n', '\n').replace('## ADDED Requirements', '## Requirements');
  web.write('openspec/specs/ver/spec.md', published);
  web.commit();
  const again = archive(web);
  assert.equal(again.status, 1, again.out);
  assert.match(again.out, /\[WARN\] change\.synced: [^]*archiva con --skip-specs[^]*\nNo archivé «ver»\. Mira con «git status» si algo quedó a medias\. OpenSpec dice: .*already exists/);
  assert.equal(web.git('status', '--porcelain'), '');
  const synced = web.node('.project-constructor/openspec.mjs', '--no-color', 'archive', 'ver', '--skip-specs');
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
  assert.equal(web.npm('project-os:opsx:adapt').status, 0);
  assert.equal(web.git('status', '--porcelain'), '');

  // Lo que la persona escribió después del bloque de PEOS se queda.
  const block = '<!-- PROJECT_OS_MANAGED:ARCHIVE:START -->\nx\n<!-- PROJECT_OS_MANAGED:ARCHIVE:END -->\nmío\n';
  assert.ok(rewriteBareOpenSpecCommands(`${former}\n${block}`).endsWith(`a mano.\n\n${block}`));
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

  // Un proyecto con la orden de antes, que no deja la marca, no tiene nada que corregir.
  const [order, script] = ['.project-constructor/openspec.mjs', web.read('.project-constructor/openspec.mjs')];
  web.write(order, script.replace('cierre: comprobado', ''));
  web.git('commit', '-qam', 'x');
  assert.doesNotMatch(web.node(LAUNCHER, 'gate', '--base', 'main').out, /sin pasar el cierre/);
  web.git('reset', '-q', '--soft', 'HEAD~1');
  web.write(order, script);

  // Lo archivado en un commit anterior no detiene los siguientes, aunque la rama siga sin poder unirse.
  web.write('README.md', 'x\n');
  web.git('add', '-A');
  assert.equal(web.node(LAUNCHER, 'gate', '--staged').status, 0);

  // Seguir lo que dice lleva al cierre de verdad.
  renameSync(web.at(target), web.at('openspec/changes/ver'));
  web.write('src/ver/index.js', 'export const ver = () => 2;\n');
  web.commit();
  const { out, status } = archive(web);
  assert.equal(status, 0, out);
  web.git('add', '-A');
  assert.equal(web.node(LAUNCHER, 'gate', '--staged').status, 0);
});
