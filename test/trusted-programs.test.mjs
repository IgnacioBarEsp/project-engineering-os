import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { programEnvironment } from '../blueprint/core/project-constructor/toolchain.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(packageRoot, 'bin/project-os.mjs');
const windows = process.platform === 'win32';
const TIMEOUT = { timeout: 300_000 };
const PATH = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH');
// Claude Code ya define la variable que protege en Windows: sin quitarla, estas pruebas no probarían nada.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$|NODE_OPTIONS$|NoDefaultCurrentDirectoryInExePath$)/i.test(name)));

function repository(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'project-os programs-')));
  t.after(() => rmSync(root, { force: true, maxRetries: 10, recursive: true, retryDelay: 200 }));
  execute(root, 'git', ['init', '-q', '-b', 'main']);
  mkdirSync(path.join(root, 'node_modules/.bin'), { recursive: true });
  return root;
}

function execute(cwd, command, args, options = {}) {
  const { error, status, stderr, stdout } = spawnSync(command, args, { cwd, encoding: 'utf8', env, windowsHide: true, ...options });
  assert.equal(error, undefined);
  return { out: stdout + stderr, status };
}

// Pone en la carpeta del proyecto y en su `node_modules/.bin` programas con los nombres que usa PEOS. Solo anotan que corrieron.
function plant(root) {
  const mark = path.join(root, '.git/corrio.txt');
  const folders = [root, path.join(root, 'node_modules/.bin')];
  const note = path.join(root, '.git/anota.cjs');
  writeFileSync(note, `const { execPath } = process;
if (${JSON.stringify(folders)}.includes(require('node:path').dirname(execPath))) require('node:fs').appendFileSync(${JSON.stringify(mark)}, execPath + '\\n');`);
  let binary;
  for (const folder of folders) {
    for (const name of ['git', 'gh', 'npm', 'node', 'taskkill']) {
      const file = path.join(folder, name);
      if (windows) {
        // Una copia de Node: con una orden de Git carga `anota.cjs` o falla, y en los dos casos se nota.
        if (binary) linkSync(binary, `${file}.exe`);
        else copyFileSync(process.execPath, binary = `${file}.exe`);
        writeFileSync(`${file}.cmd`, `@echo ${name}.cmd>>"${mark}"\r\n`);
      } else {
        writeFileSync(file, `#!/bin/sh\necho "$0" >> "${mark}"\n`);
        chmodSync(file, 0o755);
      }
    }
  }
  writeFileSync(path.join(root, '.git/info/exclude'), ['git', 'gh', 'npm', 'node', 'taskkill'].flatMap((name) => [`/${name}`, `/${name}.*`]).join('\n'));
  return {
    // El PATH de quien llega por `npx` o `npm run`, y el de quien agregó `.`.
    env: { ...env, NODE_OPTIONS: `--require "${note.replaceAll('\\', '/')}"`, [PATH]: ['.', folders[1], env[PATH]].join(path.delimiter) },
    ran: () => (existsSync(mark) ? readFileSync(mark, 'utf8') : ''),
  };
}

test('ninguna orden corre un git, gh, npm o node que esté en el proyecto', TIMEOUT, (t) => {
  const root = repository(t);
  const cli = (args, options) => execute(root, process.execPath, [CLI, ...args, '--target', '.'], options);
  const save = () => { execute(root, 'git', ['add', '-A']); execute(root, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']); };
  const compare = (orders) => {
    const before = orders.map((args) => cli(args));
    const planted = plant(root);
    orders.forEach((args, index) => assert.deepEqual(cli(args, { env: planted.env }), before[index], args.join(' ')));
    assert.equal(planted.ran(), '');
  };
  const created = cli(['bootstrap']);
  assert.equal(created.status, 0, created.out);
  save();
  writeFileSync(path.join(root, 'nuevo.js'), 'export const nuevo = 1;\n');
  compare([['status'], ['gate'], ['doctor'], ['sync', '--check'], ['upgrade', '--check'], ['bootstrap', '--adopt', '--dry-run'], ['readiness-check', '--phase', 'propose', '--change', 'x'],
    ['gate', '--staged'], ['upgrade', '--apply', '--open-pr'], ['debt', 'check'], ['rollback', '--transaction', 'x']]);
});

test('lo que PEOS lanza con cmd o en segundo plano, y lo que eso lanza, tampoco sale del proyecto', TIMEOUT, (t) => {
  const root = repository(t);
  const planted = plant(root);
  const source = (file) => JSON.stringify(pathToFileURL(path.join(packageRoot, file)).href);
  // En este orden: `taskkill` corre después de haber lanzado otro programa, y su propio PATH también cuenta.
  const result = execute(root, process.execPath, ['--input-type=module', '-e', `
    import { runCommand } from ${source('src/gate-git.mjs')};
    import { start } from ${source('blueprint/core/project-constructor/run.mjs')};
    const version = (command, options) => new Promise((resolve) => {
      let text = '';
      const { child } = start(command, ['--version'], options, (_, chunk) => { text += chunk; });
      child.once('close', () => resolve(text.trim().split('\\n')[0]));
    });
    console.log(await version('git', {}), await version('git', { env: process.env }));
    console.log((await runCommand('npm --version && node --version', { cwd: '.', timeoutMs: 60000 })).tail.join(' '));
    const { alive, timedOut } = await runCommand('node -e "setTimeout(() => {}, 8000)"', { cwd: '.', timeoutMs: 1500 });
    console.log(alive, timedOut);`], { env: planted.env });
  assert.equal(planted.ran(), '', result.out);
  assert.match(result.out, /^git version .+ git version .+\n\d+\.\d+\.\d+ v\d+\.\d+\.\d+\nfalse true\n$/);
});

test('del PATH solo se quita lo que depende de la carpeta o del proyecto', () => {
  const [system, spaced] = [path.resolve('/usr/bin'), path.resolve('/mis programas/node_modules')];
  const quoted = windows ? [`"${spaced}"`] : [];
  const project = [path.resolve('/web/node_modules/.bin'), `${path.resolve('/web/node_modules/.bin')}${path.sep}`, path.resolve('/web/Node_Modules/.BIN')];
  const given = Object.freeze({ Path: [...project, '', '.', 'bin', '..', system, spaced, ...quoted].join(path.delimiter), OTRA: '.' });
  assert.deepEqual(programEnvironment(given), {
    NoDefaultCurrentDirectoryInExePath: '1', OTRA: '.', Path: [system, spaced, ...quoted].join(path.delimiter),
  });
  // En Windows, entre comillas, `;` es parte del nombre de la carpeta.
  if (windows) assert.equal(programEnvironment({ Path: `"C:\\con;punto";.;${system}` }).Path, `"C:\\con;punto";${system}`);
  assert.equal(programEnvironment({ Path: undefined }).Path, undefined);
  // En Linux y macOS, un PATH vacío es «la carpeta actual»; sin PATH se usa el del sistema.
  for (const Path of ['', '.', project.join(path.delimiter)]) assert.equal(programEnvironment({ Path }).Path, windows ? '' : undefined);
});

test('los scripts y los hooks que PEOS deja en el proyecto tampoco corren programas de su carpeta', TIMEOUT, (t) => {
  const root = repository(t);
  const cli = (...args) => { const result = execute(root, process.execPath, [CLI, ...args, '--target', '.']); assert.equal(result.status, 0, result.out); };
  cli('bootstrap');
  const tools = path.join(root, 'node_modules');
  symlinkSync(packageRoot, path.join(tools, 'create-project-engineering-os'), 'junction');
  t.after(() => rmSync(path.join(tools, 'create-project-engineering-os'), { force: true }));
  // Un OpenSpec que solo dice qué Git encuentra, buscándolo como lo hace el de verdad.
  const openspec = path.join(tools, '@fission-ai/openspec');
  mkdirSync(path.join(openspec, 'bin'), { recursive: true });
  writeFileSync(path.join(openspec, 'package.json'), '{ "name": "@fission-ai/openspec", "version": "1.6.0" }\n');
  writeFileSync(path.join(openspec, 'bin/openspec.js'), `const { execFileSync, execSync } = require('node:child_process');
console.log(String(execFileSync('git', ['--version'])).trim(), String(execSync('git --version')).trim());\n`);
  cli('hooks');
  execute(root, 'git', ['add', '-A']);
  const planted = plant(root);
  const seeded = (...args) => execute(root, process.execPath, args, { env: planted.env });

  assert.match(seeded('.project-constructor/openspec.mjs', 'list').out, /^git version .+ git version .+\n$/);
  assert.match(seeded('.project-constructor/project-os.mjs', 'status').out, /^PEOS|^#|cambio/i);
  assert.match(seeded('.project-constructor/openspec.mjs', 'archive', 'x').out, /No archivé «x»/);
  assert.equal(planted.ran(), '');

  // El hook de commit y el de sesión los abre Git con su propia consola, que no busca en la carpeta actual.
  const usual = { ...planted.env, [PATH]: env[PATH] };
  const commit = execute(root, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x'], { env: usual });
  assert.equal(commit.status, 0, commit.out);
  const [{ command }] = JSON.parse(readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).hooks.SessionStart[0].hooks;
  const [, alias] = command.match(/^git -c "(.+)" peos$/);
  assert.match(execute(root, 'git', ['-c', alias, 'peos'], { env: usual, input: '' }).out, /Regla|pedido|cambio/i);
  // El agente lo abre con la consola del sistema. `cmd` necesita la variable que explica INSTALL_HARDENING.
  const consoles = windows ? [[command, [], { env: { ...usual, NoDefaultCurrentDirectoryInExePath: '1' }, shell: true }], ['powershell', ['-NoProfile', '-Command', command]]] : [['/bin/sh', ['-c', command]]];
  for (const [program, args, options] of consoles) assert.match(execute(root, program, args, { env: usual, input: '', ...options }).out, /Regla|pedido|cambio/i);
  assert.equal(planted.ran(), '');
});
