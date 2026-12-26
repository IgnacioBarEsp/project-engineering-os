import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { applyManagedBlock } from '../../src/opsx-adapt.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const TIMEOUT = { timeout: 180_000 };
export const LONG = { timeout: 300_000 };
const workspace = realpathSync(mkdtempSync(path.join(tmpdir(), 'peos cierre ñ ')));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
export const temporary = path.join(workspace, 'tmp');
mkdirSync(temporary);
export const copies = () => readdirSync(temporary).filter((name) => name.startsWith('project-os-archivo-'));

// `openspec init` escribe en la carpeta personal de Codex: aquí, en una temporal.
export const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name))),
  CODEX_HOME: path.join(workspace, 'codex'), OPENSPEC_TELEMETRY: '0', TEMP: temporary, TMP: temporary, TMPDIR: temporary, XDG_CONFIG_HOME: path.join(workspace, 'config'),
};

export const LAUNCHER = '.project-constructor/project-os.mjs';
export const PURPOSE = 'Enseña a cada persona qué clases hay y cuánto cuestan ($& incluido).\nSolo lee; no reserva.';
let count = 0;

export function open(root) {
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
export function project() {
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
export function change(web, id = 'ver', { purpose = PURPOSE, result = 2, task = 'x' } = {}) {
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
export function archive(web, id = 'ver') {
  const guide = ['AGENTS.md', 'docs/engineering/SDD_WORKFLOW.md'].map((file) => web.read(file));
  const taught = guide.map((text) => [...new Set(text.match(/node \S*openspec\.mjs archive [^`\n]*/g))]);
  assert.deepEqual(taught, [['node .project-constructor/openspec.mjs archive <id>'], ['node .project-constructor/openspec.mjs archive <id>']]);
  return web.node(...taught[0][0].replace('<id>', id).split(' ').slice(1));
}

export const ORDER = '.project-constructor/openspec.mjs';
export const files = (web, folder) => readdirSync(web.at(folder), { recursive: true }).filter((name) => statSync(web.at(`${folder}/${name}`)).isFile()).sort();
export const state = (web) => files(web, 'openspec').map((name) => [name, web.read(`openspec/${name}`)]);

/** Código que corre antes que la OpenSpec real cuando le toca archivar, con `project` en la carpeta del proyecto. */
export function beforeArchiving(web, code) {
  const file = 'node_modules/@fission-ai/openspec/bin/openspec.js';
  const real = web.read(file).match(/from (".*")/)[1];
  web.write(file, `import fs from 'node:fs';\nconst project = ${JSON.stringify(`${web.at('.')}/`)};\nif (process.argv.includes('archive')) { ${code} }\nawait import(${real});\n`);
}

/** La orden de archivar, con `code` cambiando antes funciones de `fs`; las de verdad quedan en `real`. */
export function tampered(web, code, id = 'ver') {
  const file = web.at('node_modules/trampa.mjs');
  writeFileSync(file, `import fs from 'node:fs';\nimport { syncBuiltinESMExports } from 'node:module';\nconst real = { ...fs };\nconst project = ${JSON.stringify(web.at('openspec'))};\nconst ours = (file) => String(file).startsWith(project);\nconst boom = (code) => { throw Object.assign(new Error(\`\${code}: en uso\`), { code }); };\n${code}\nsyncBuiltinESMExports();\n`);
  return web.node('--import', pathToFileURL(file).href, ORDER, 'archive', id);
}

export const archived = (web) => (existsSync(web.at('openspec/changes/archive')) ? readdirSync(web.at('openspec/changes/archive')) : []).filter((name) => /^\d{4}/.test(name));
export const CONTRACT = '.project-os/openspec-ownership.json';
const REGISTRY = '.project-constructor/state.json';
export const COPIES = '.project-constructor/opsx-transactions';
export const peos = (web, ...args) => web.node(path.join(packageRoot, 'bin/project-os.mjs'), ...args, '--target', '.');
export const bytes = (web, list) => Object.fromEntries(list.map((file) => [file, existsSync(web.at(file)) ? readFileSync(web.at(file), 'latin1') : null]));
export const convert = (web, list, eol) => list.forEach((file) => web.write(file, web.read(file).replaceAll(/\r?\n/g, eol)));

/** Deja el contrato como si lo hubiera sembrado una versión anterior. */
export function seed(web, contract) {
  const registry = JSON.parse(web.read(REGISTRY));
  registry.files[CONTRACT].hash = registry.files[CONTRACT].sourceHash = createHash('sha256').update(contract).digest('hex');
  web.write(CONTRACT, contract);
  web.write(REGISTRY, JSON.stringify(registry));
}

/** El proyecto antes de actualizar: el contrato de la 1.0.0 y los archivos de OpenSpec como los dejaba, con los pasos oficiales para archivar. */
export function former(eol = '\n') {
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
export function upgrade(web) {
  const { out, status } = peos(web, 'upgrade', '--apply', '--json');
  assert.equal(status, 0, out);
  return ['rollback', '--transaction', JSON.parse(out).transaction.transactionId];
}

/** La orden, muerta de verdad la vez número `turn` que va a escribir un archivo de OpenSpec o su registro. */
export function cut(web, turn, ...args) {
  const code = `import fs from 'node:fs/promises'; import { syncBuiltinESMExports } from 'node:module'; const { rename } = fs; let turn = 0;
    fs.rename = (from, to) => (/opsx|openspec-/.test(String(to).replace(/.*ownership.*/, '')) && (turn += 1) === ${turn} ? process.kill(process.pid, 'SIGKILL') : rename(from, to)); syncBuiltinESMExports();`;
  return web.node('--import', `data:text/javascript,${encodeURIComponent(code)}`, path.join(packageRoot, 'bin/project-os.mjs'), ...args, '--target', '.');
}
