import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runBootstrapOrSync } from '../src/commands.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-hooks-'));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name)));
const COMMIT = 'node .project-constructor/project-os.mjs gate --staged';
const INSTALLED = 'node_modules/create-project-engineering-os';
const seed = path.join(workspace, 'semilla');
let count = 0;

const git = (cwd, args) => {
  const result = spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', env });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
};

// Un proyecto recién creado, con su primer commit y sin instalar nada.
before(async () => {
  mkdirSync(seed);
  git(seed, ['init', '-q', '-b', 'main']);
  git(seed, ['config', 'core.autocrlf', 'false']);
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: seed });
  git(seed, ['add', '-A']);
  git(seed, ['commit', '-qm', 'peos']);
});

function project({ installed = true } = {}) {
  const root = path.join(workspace, `p${count += 1}`);
  cpSync(seed, root, { recursive: true });
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  if (installed) {
    mkdirSync(path.join(root, 'node_modules'));
    symlinkSync(packageRoot, path.join(root, INSTALLED), 'junction');
  }
  write('openspec/changes/carrito/proposal.md', '## Why\nx\n\n## Pedido\n- P1: «que recuerde el carrito»\n\n## Alcance\n- `src/cart/**`\n\n## What Changes\n- x\n');
  return {
    git: (...args) => git(root, args),
    hooks: (...args) => {
      const result = spawnSync(process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), 'hooks', '--target', root, ...args], { encoding: 'utf8', env });
      return { code: result.status, out: `${result.stdout}${result.stderr}` };
    },
    hooksPath: () => git(root, ['config', '--local', '--get', 'core.hooksPath']).out.trim(),
    json: (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8')),
    read: (file) => readFileSync(path.join(root, file), 'utf8'),
    root,
    write,
  };
}

// Corre el comando sembrado como lo haría el agente: el texto tal cual, en la consola del sistema.
function session(repo, { cwd = repo.root, input = { cwd, hook_event_name: 'SessionStart', source: 'compact' }, file = '.claude/settings.json' } = {}) {
  const settings = repo.json(file);
  const [entry] = file === '.agents/hooks.json' ? settings['project-os'].SessionStart : settings.hooks.SessionStart[0].hooks;
  assert.ok(entry.timeout <= 15);
  const result = spawnSync(entry.command, { cwd, encoding: 'utf8', env, input: JSON.stringify(input), shell: true });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(Buffer.byteLength(result.stdout) <= 2400, `${Buffer.byteLength(result.stdout)} bytes`);
  return result.stdout;
}

const code = (lines) => 'export const a = 1;\n'.repeat(lines);

test('el hook de Claude Code entrega el pedido desde una subcarpeta', () => {
  const repo = project();
  repo.write('src/cart/a.js', code(1));
  const text = session(repo, { cwd: path.join(repo.root, 'src', 'cart') });
  assert.match(text, /^Cambio en vuelo: carrito[\s\S]*«que recuerde el carrito»[\s\S]*src\/cart\/\*\*[\s\S]*Falta, según la compuerta/);
  assert.match(text, /\n\/goal .*\n$/);
  // Sin `matcher` corre en todos los inicios, también tras compactar.
  assert.equal('matcher' in repo.json('.claude/settings.json').hooks.SessionStart[0], false);
});

test('el hook lee el worktree en el que está el agente', () => {
  const repo = project();
  const other = path.join(workspace, 'otro');
  assert.equal(repo.git('worktree', 'add', '-q', other, '-b', 'otra').code, 0);
  mkdirSync(path.join(other, 'node_modules'));
  symlinkSync(packageRoot, path.join(other, INSTALLED), 'junction');
  assert.match(session(repo, { cwd: other }), /^No hay ningún cambio abierto/);
});

test('cada agente recibe el texto en su formato', () => {
  const repo = project();
  assert.match(session(repo, { file: '.codex/hooks.json' }), /^Cambio en vuelo: carrito/);
  const answer = (input, file) => JSON.parse(session(repo, { file, input }));
  assert.match(answer({ cursor_version: '3', hook_event_name: 'sessionStart' }).additional_context, /que recuerde el carrito/);
  assert.match(answer({ hook_event_name: 'SessionStart', source: 'new', timestamp: '2026-12-24T00:00:00Z' }).additionalContext, /que recuerde el carrito/);
  assert.match(
    answer({ conversationId: 'x', hookEventName: 'SessionStart', workspacePaths: [repo.root] }, '.agents/hooks.json').injectSteps[0].systemMessage.systemMessage,
    /que recuerde el carrito/,
  );
});

test('con PEOS ausente, roto o colgado el hook sale con 0 y copia el pedido', () => {
  const repo = project({ installed: false });
  const expected = (reason) => new RegExp(`^No pude calcular qué falta: ${reason}[\\s\\S]*## Pedido\\n- P1: «que recuerde el carrito»[\\s\\S]*src/cart`);
  assert.match(session(repo), expected('PEOS no está instalado.*npm install'));

  const binary = `${INSTALLED}/bin/project-os.mjs`;
  repo.write(binary, 'process.stderr.write("[FAIL] CLI_COMMAND_UNKNOWN: Comando desconocido: status.\\n"); process.exitCode = 2;\n');
  assert.match(session(repo), expected('\\[FAIL\\] CLI_COMMAND_UNKNOWN'));
  repo.write(binary, 'setInterval(() => {}, 1000);\n');
  const start = Date.now();
  assert.match(session(repo), expected('project-os status tardó más de 8 s'));
  assert.ok(Date.now() - start < 15_000);

  repo.write('openspec/changes/otro/proposal.md', `## Pedido\n- P1: «${'漢'.repeat(5000)}»\n`);
  rmSync(path.join(repo.root, 'node_modules'), { recursive: true });
  assert.ok(Buffer.byteLength(session(repo)) <= 2048);
});

test('con el pre-commit activo, 200 líneas que nadie pidió no entran', () => {
  const repo = project();
  assert.match(repo.hooks().out, /desde ahora cada commit pasa por la compuerta.*--unset core\.hooksPath/);
  assert.equal(repo.hooksPath(), '.githooks');
  const again = repo.hooks();
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /ya estaba activa/);
  if (process.platform !== 'win32') assert.ok(statSync(path.join(repo.root, '.githooks/pre-commit')).mode & 0o100);

  repo.write('src/inventado.js', code(200));
  repo.git('add', 'src/inventado.js');
  const rejected = repo.git('commit', '-qm', 'x');
  assert.notEqual(rejected.code, 0);
  assert.match(rejected.out, /200 líneas que ningún cambio cubre/);

  // Un commit parcial se revisa solo por lo que lleva.
  repo.write('src/ajuste.js', code(1));
  repo.git('add', '-N', 'src/ajuste.js');
  const partial = repo.git('commit', '-qm', 'ajuste', 'src/ajuste.js');
  assert.equal(partial.code, 0, partial.out);

  rmSync(path.join(repo.root, INSTALLED), { recursive: true });
  const missing = repo.git('commit', '-qm', 'x');
  assert.notEqual(missing.code, 0);
  assert.match(missing.out, /PEOS no está instalado en esta carpeta; ejecuta `npm install`/);
});

test('el pre-commit funciona en un clon de Windows con autocrlf', { skip: process.platform !== 'win32' }, () => {
  const repo = project();
  const clone = path.join(workspace, 'clon');
  assert.equal(git(workspace, ['-c', 'core.autocrlf=true', 'clone', '-q', repo.root, clone]).code, 0);
  git(clone, ['config', 'core.autocrlf', 'true']);
  mkdirSync(path.join(clone, 'node_modules'));
  symlinkSync(packageRoot, path.join(clone, INSTALLED), 'junction');
  git(clone, ['config', 'core.hooksPath', '.githooks']);
  mkdirSync(path.join(clone, 'src'));
  writeFileSync(path.join(clone, 'src/inventado.js'), code(200));
  git(clone, ['add', '-A']);
  assert.match(readFileSync(path.join(clone, '.githooks/pre-commit'), 'utf8'), /\r\n/);
  const rejected = git(clone, ['commit', '-qm', 'x']);
  assert.notEqual(rejected.code, 0);
  assert.match(rejected.out, /200 líneas que ningún cambio cubre/);
});

test('si ya hay husky, lefthook u otros hooks no los toca y dice qué línea agregar', () => {
  const cases = {
    '.husky/pre-commit': ['.husky/pre-commit', `  ${COMMIT}\n`],
    '.pre-commit-config.yaml': ['.pre-commit-config.yaml, en repos', `entry: ${COMMIT}`],
    'lefthook.yml': ['lefthook.yml, en los comandos de pre-commit', `project-os: { run: ${COMMIT} }`],
    // Git LFS instala un pre-push: core.hooksPath dejaría de correrlo.
    '.git/hooks/pre-push': ['.git/hooks/pre-commit', `[ ! -f .project-constructor/project-os.mjs ] || ${COMMIT}`],
  };
  for (const [file, [where, line]] of Object.entries(cases)) {
    const repo = project();
    repo.write(file, '# mío\n');
    const { code: exit, out } = repo.hooks();
    assert.equal(exit, 1, `${file}: falta un paso de la persona`);
    assert.ok(out.includes(`Agrega esta línea a ${where}:`) && out.includes(line), `${file}: ${out}`);
    assert.equal(repo.hooksPath(), '');
    assert.equal(repo.read(file), '# mío\n');
  }

  const theirs = project();
  theirs.write('.githooks/pre-commit', '#!/bin/sh\nnpm run lint\n');
  assert.match(theirs.hooks().out, /agrega esta línea a \.githooks\/pre-commit y repite:\n {2}node /);
  assert.equal(theirs.hooksPath(), '');

  const own = project();
  own.git('config', 'core.hooksPath', 'mis-hooks');
  assert.match(own.hooks().out, /Agrega esta línea a mis-hooks\/pre-commit:\n {2}node /);
  assert.equal(own.hooksPath(), 'mis-hooks');
  own.write('mis-hooks/pre-commit', `#!/bin/sh\n${COMMIT}\n`);
  const added = own.hooks();
  assert.equal(added.code, 0, added.out);
  assert.match(added.out, /mis-hooks\/pre-commit ya llama a la compuerta/);
});

test('hooks suma el inicio de sesión a un archivo propio sin perder nada', () => {
  const repo = project();
  const mine = { hooks: { SessionStart: [{ hooks: [{ command: 'echo hola', type: 'command' }] }], Stop: [] }, permissions: { allow: ['Bash(ls)'] } };
  repo.write('.claude/settings.json', JSON.stringify(mine));
  repo.write('.codex/hooks.json', '{"hooks": []}');
  repo.write('.agents/hooks.json', 'esto no es JSON');
  const { code: exit, out } = repo.hooks();
  const settings = repo.json('.claude/settings.json');
  assert.deepEqual(settings.permissions, mine.permissions);
  assert.deepEqual(settings.hooks.Stop, []);
  assert.deepEqual(settings.hooks.SessionStart[0], mine.hooks.SessionStart[0]);
  assert.match(settings.hooks.SessionStart[1].hooks[0].command, /project-os\.mjs session-start/);
  assert.equal(exit, 1);
  assert.match(out, /agrega esto a \.codex\/hooks\.json:\n {2}\{/);
  assert.match(out, /agrega esto a \.agents\/hooks\.json:/);
  assert.equal(repo.read('.codex/hooks.json'), '{"hooks": []}');
  assert.equal(repo.read('.agents/hooks.json'), 'esto no es JSON');

  const text = repo.read('.claude/settings.json');
  repo.hooks();
  assert.equal(repo.read('.claude/settings.json'), text, 'repetirlo no lo agrega dos veces');
});

test('un archivo gestionado e intacto se completa con sync, no a mano', () => {
  const repo = project();
  repo.write('.claude/settings.json', '{}\n');
  const state = repo.json('.project-constructor/state.json');
  state.files['.claude/settings.json'].hash = 'ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356';
  repo.write('.project-constructor/state.json', JSON.stringify(state));
  assert.match(repo.hooks().out, /falta el hook en \.claude\/settings\.json; ejecuta `npm run project-os:sync`/);
  assert.equal(repo.read('.claude/settings.json'), '{}\n');
});

test('sin PEOS en el proyecto, hooks no toca nada', () => {
  const root = path.join(workspace, 'vacio');
  mkdirSync(root);
  git(root, ['init', '-q']);
  const result = spawnSync(process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), 'hooks', '--target', root], { encoding: 'utf8', env });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /HOOKS_RUNNER_MISSING/);
  assert.equal(existsSync(path.join(root, '.claude')), false);
});

test('status recuerda que el commit no se revisa hasta que se activa', () => {
  const repo = project();
  const status = () => spawnSync(process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), 'status', '--target', repo.root], { encoding: 'utf8', env }).stdout;
  assert.match(status(), /AVISO El commit no se revisa.*project-os hooks/);
  repo.hooks();
  assert.doesNotMatch(status(), /El commit no se revisa/);
});

test('el workflow sembrado corre en todo PR y pide cierre salvo en borradores', () => {
  const workflow = readFileSync(path.join(seed, '.github/workflows/project-os-gate.yml'), 'utf8');
  assert.match(workflow, /pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]\n/);
  assert.doesNotMatch(workflow, /^\s*paths(?:-ignore)?:/m);
  assert.match(workflow, /push:\n {4}branches: \[main, master\]/);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/m);
  assert.match(workflow, /fetch-depth: 0\n {10}persist-credentials: false/);
  // `draft && '' || '--cierre'` daría siempre `--cierre`: una cadena vacía cuenta como falso.
  assert.ok(workflow.includes("CIERRE: ${{ !github.event.pull_request.draft && '--cierre' || '' }}"));
  assert.ok(workflow.includes("BASE: ${{ github.event_name == 'pull_request' && format('origin/{0}', github.base_ref) || github.event.before }}"));
  const runs = [...workflow.matchAll(/^\s*- run: (.*)$/gm)].map((match) => match[1]);
  assert.deepEqual(runs, ['npm ci', 'node .project-constructor/project-os.mjs gate --base "$BASE" $CIERRE --run']);
  for (const [, reference] of workflow.matchAll(/uses: \S+@(\S+)/g)) assert.match(reference, /^[0-9a-f]{40}$/);
});

test('el paso de la CI frena un PR a medias y deja pasar su borrador', { skip: process.platform === 'win32' && !existsSync('C:/Program Files/Git/bin/bash.exe') }, () => {
  const repo = project();
  repo.write('package.json', JSON.stringify({ ...repo.json('package.json'), scripts: { test: 'node -e 0' } }));
  repo.git('add', 'package.json');
  repo.git('commit', '-qm', 'pruebas');
  repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  repo.git('checkout', '-qb', 'carrito');
  repo.write('src/cart/a.js', code(120));
  repo.git('add', 'src', 'openspec');
  repo.git('commit', '-qm', 'a medias');
  const command = repo.read('.github/workflows/project-os-gate.yml').match(/^\s*- run: (node .*)$/m)[1];
  const shell = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
  const step = (closure) => spawnSync(shell, ['-e', '-c', command], { cwd: repo.root, encoding: 'utf8', env: { ...env, BASE: 'origin/main', CIERRE: closure } });
  const draft = step('');
  assert.equal(draft.status, 0, draft.stdout + draft.stderr);
  const ready = step('--cierre');
  assert.equal(ready.status, 1);
  assert.match(ready.stdout, /P1 no tiene ningún escenario/);
});
