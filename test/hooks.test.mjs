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
import { stableStringify } from '../src/json.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-hooks-'));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name)));
const COMMIT = 'node .project-constructor/project-os.mjs gate --staged';
const INSTALLED = 'node_modules/create-project-engineering-os';
const seed = path.join(workspace, 'semilla');
const SHELL = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/sh';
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
// Con el tope de tiempo, un hook colgado falla en vez de detener la suite.
function session(repo, { cwd = repo.root, input = { cwd, hook_event_name: 'SessionStart', source: 'compact' }, file = '.claude/settings.json' } = {}) {
  const settings = repo.json(file);
  const [entry] = file === '.agents/hooks.json' ? settings['project-os'].SessionStart : settings.hooks.SessionStart[0].hooks;
  assert.ok(entry.timeout <= 15);
  const result = spawnSync(entry.command, { cwd, encoding: 'utf8', env, input: JSON.stringify(input), shell: true, timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.ok(Buffer.byteLength(result.stdout) <= 2400, `${Buffer.byteLength(result.stdout)} bytes`);
  return result.stdout;
}

const code = (lines) => 'export const a = 1;\n'.repeat(lines);

test('el hook de Claude Code entrega el pedido desde una subcarpeta', () => {
  const repo = project();
  repo.write('src/cart/a.js', code(1));
  const text = session(repo, { cwd: path.join(repo.root, 'src', 'cart') });
  assert.match(text, /^Cambio en vuelo: carrito[\s\S]*«que recuerde el carrito»[\s\S]*src\/cart\/\*\*[\s\S]*Falta, según la compuerta/);
  // Lo que solo puede hacer la persona no se le dice al agente.
  assert.doesNotMatch(text, /\/goal|El commit no se revisa/);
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
  assert.match(session(repo, { file: '.codex/hooks.json' }), /^Cambio abierto: carrito/);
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
  assert.match(session(repo), expected('project-os status tardó más de 8 s'));

  rmSync(path.join(repo.root, 'node_modules'), { recursive: true });
  repo.write('openspec/changes/otro/proposal.md', `## Pedido\n- P1: «\u001b[31mra\u202Ero ${'漢'.repeat(5000)}»\n`);
  mkdirSync(path.join(repo.root, 'openspec/changes/roto/proposal.md'), { recursive: true });
  const text = session(repo);
  assert.ok(Buffer.byteLength(text) <= 2048);
  assert.match(text, /- P1: «que recuerde el carrito»[\s\S]*src\/cart/);
  assert.match(text, /- P1: « \[31mraro 漢+…\nTexto cortado: lee openspec\/changes\/otro\/proposal\.md completo antes de seguir\./);
  assert.match(text, /No puedo leer openspec\/changes\/roto\/proposal\.md/);
  for (let index = 0; index < 5; index += 1) repo.write(`openspec/changes/z${index}/proposal.md`, '## Pedido\n- P1: «x»\n');
  assert.match(session(repo), /hay 2 más en openspec\/changes\//);
});

test('una sesión nueva recibe las reglas de la persona sin cambio abierto y sin PEOS instalado', () => {
  for (const installed of [true, false]) {
    const repo = project({ installed });
    rmSync(path.join(repo.root, 'openspec/changes/carrito'), { recursive: true });
    const seeded = repo.read('DECISIONES.md');
    assert.doesNotMatch(session(repo), /Stripe|Firebase/, 'los ejemplos comentados no son reglas');
    repo.write('DECISIONES.md', seeded.replace('## Vigentes\n', '## Vigentes\n\n- Los textos, siempre de usted.\n').replace('## Rechazadas\n', '## Rechazadas\n\n- Redis.\n'));
    assert.match(session(repo), /- Los textos, siempre de usted\.\n[\s\S]*- Redis\.\n/);
  }
  const repo = project({ installed: false });
  repo.write('openspec/changes/carrito/proposal.md', `## Pedido\n- P1: «${'largo '.repeat(900)}»\n`);
  repo.write('DECISIONES.md', `## Vigentes\n${Array.from({ length: 60 }, (_, index) => `- Regla ${index + 1} de la persona.\n`).join('')}\n## Rechazadas\n- Redis.\n`);
  const text = session(repo);
  assert.match(text, /- Regla 60 de la persona\.\n[\s\S]*- Redis\./, 'si no caben, quedan las nuevas');
  assert.match(text, /lee DECISIONES\.md completo antes de seguir/);
  assert.match(text, /P1: «largo/);
});

test('AGENTS.md pide anotar en el momento las reglas dichas de pasada', () => {
  const guide = readFileSync(path.join(seed, 'AGENTS.md'), 'utf8');
  assert.match(guide, /Lo que decida o rechace va en `DECISIONES\.md`.*siga valiendo.*de pasada.*en el momento.*una línea por regla, con sus palabras/);
  assert.ok(Buffer.byteLength(guide) < 5120);
});

test('el aviso de sesión se apaga en este clon sin tocar archivos', () => {
  const repo = project();
  repo.git('config', 'project-os.sesion', 'false');
  assert.equal(session(repo), '');
  repo.git('config', 'project-os.sesion', 'true');
  assert.match(session(repo), /que recuerde el carrito/);
});

test('con las herramientas en su propia carpeta, nombra esa carpeta y su comando', () => {
  const repo = project({ installed: false });
  const tools = '.project-os/toolchain';
  repo.write('.project-constructor/config.json', JSON.stringify({ ...repo.json('.project-constructor/config.json'), toolchainRoot: tools }));
  const command = `npm ci --ignore-scripts --prefix "${tools}"`;
  assert.ok(session(repo).includes(`PEOS no está instalado en ${tools}; ejecuta \`${command}\``), session(repo));
  mkdirSync(path.join(repo.root, tools, 'node_modules'), { recursive: true });
  symlinkSync(packageRoot, path.join(repo.root, tools, INSTALLED), 'junction');
  assert.match(session(repo), /^Cambio abierto: carrito/);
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
  assert.match(rejected.out, /200 líneas/);

  // Un commit parcial se revisa solo por lo que lleva.
  repo.write('src/ajuste.js', code(1));
  repo.git('add', '-N', 'src/ajuste.js');
  const partial = repo.git('commit', '-qm', 'ajuste', 'src/ajuste.js');
  assert.equal(partial.code, 0, partial.out);

});

test('sin node o sin PEOS instalado el commit pasa con un aviso, y la CI no', () => {
  const repo = project({ installed: false });
  // Activarlo con `hooks` lo hace ejecutable; en macOS y Linux, Git ignora el que no lo es.
  assert.equal(repo.hooks().code, 0);
  repo.write('README.md', '# dos\n');
  const commit = repo.git('commit', '-qam', 'doc');
  assert.equal(commit.code, 0, commit.out);
  assert.match(commit.out, /^AVISO Este commit no se revisó; lo hará la CI\. PEOS no está instalado.*\n$/);
  const ci = spawnSync(process.execPath, ['.project-constructor/project-os.mjs', 'gate', '--base', 'HEAD'], { cwd: repo.root, encoding: 'utf8', env });
  assert.equal(ci.status, 1);
  assert.match(ci.stderr, /^FALLA PEOS no está instalado/);

  const bare = spawnSync(SHELL, ['.githooks/pre-commit'], { cwd: repo.root, encoding: 'utf8', env: { PATH: '/nada' } });
  assert.equal(bare.status, 0, bare.stderr);
  assert.match(bare.stderr, /^AVISO No encuentro node: este commit no se revisó; lo hará la CI\.\n$/);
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
  assert.match(rejected.out, /200 líneas/);
});

test('si ya hay husky, lefthook u otros hooks no los toca y dice qué línea agregar', () => {
  const cases = {
    '.config/lefthook.yml': ['.config/lefthook.yml, en los comandos de pre-commit', `project-os: { run: ${COMMIT} }`],
    '.husky/pre-commit': ['.husky/pre-commit', `  ${COMMIT}\n`],
    '.huskyrc.json': ['.huskyrc.json, en pre-commit', COMMIT],
    '.simple-git-hooks.json': ['.simple-git-hooks.json, en pre-commit', COMMIT],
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

  for (const [key, declared] of Object.entries({
    'husky.hooks': { husky: { hooks: { 'pre-commit': 'npm test' } } },
    'simple-git-hooks': { 'simple-git-hooks': { 'pre-commit': 'npm test' } },
  })) {
    const repo = project();
    repo.write('package.json', JSON.stringify({ ...repo.json('package.json'), ...declared }));
    // Lo que estas herramientas generan aquí se pierde en la siguiente instalación.
    repo.write('.git/hooks/pre-commit', '#!/bin/sh\n# generado\n');
    const { code: exit, out } = repo.hooks();
    assert.equal(exit, 1);
    assert.ok(out.includes(`Agrega esta línea a package.json, en ${key} → pre-commit`), out);
    assert.doesNotMatch(out, /\.git\/hooks/);
    assert.equal(repo.hooksPath(), '');
  }

  const nested = project();
  nested.git('config', 'core.hooksPath', 'apps/web/.husky/_');
  assert.match(nested.hooks().out, /Agrega esta línea a apps\/web\/\.husky\/pre-commit:\n {2}node /);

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

test('los hooks se siembran y se escriben en el orden de claves con que PEOS reconoce lo suyo', () => {
  const repo = project();
  for (const [file, source] of [['.claude/settings.json', 'claude/settings.json'], ['.codex/hooks.json', 'claude/settings.json'], ['.agents/hooks.json', 'antigravity/hooks.json']]) {
    const text = readFileSync(path.join(packageRoot, 'blueprint/core/harness', source), 'utf8');
    assert.equal(text, stableStringify(JSON.parse(text)), source);
    repo.write(file, '{}\n');
    repo.hooks();
    assert.equal(repo.read(file), text, file);
  }
});

test('un archivo gestionado e intacto se completa con sync, no a mano', () => {
  const repo = project();
  repo.write('.claude/settings.json', '{}\n');
  const state = repo.json('.project-constructor/state.json');
  state.files['.claude/settings.json'].hash = 'ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356';
  repo.write('.project-constructor/state.json', JSON.stringify(state));
  assert.match(repo.hooks().out, /falta el hook en \.claude\/settings\.json; ejecuta `node \.project-constructor\/project-os\.mjs sync --target \.`/);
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
  assert.match(status(), /AVISO El commit no se revisa.*node \.project-constructor\/project-os\.mjs hooks/);
  repo.hooks();
  assert.doesNotMatch(status(), /El commit no se revisa/);
});

const WORKFLOW = '.github/workflows/project-os-gate.yml';
// Los pasos con `run:` del workflow, tal como los recibe la consola del runner.
const steps = (workflow) => Object.fromEntries([...workflow.matchAll(/^ {6}- name: (.+)\n {8}run: \|\n((?: {10}.*\n)+)/gm)]
  .map(([, name, body]) => [name, body.replace(/^ {10}/gm, '')]));

test('el workflow sembrado corre en todo PR y solo pide cierre a un PR listo', () => {
  const workflow = readFileSync(path.join(seed, WORKFLOW), 'utf8');
  assert.match(workflow, /pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]\n/);
  assert.doesNotMatch(workflow, /^\s*paths(?:-ignore)?:/m);
  assert.match(workflow, /push:\n {4}branches: \[main, master\]/);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/m);
  assert.match(workflow, /fetch-depth: 0\n {10}persist-credentials: false/);
  assert.ok(workflow.includes('if: ${{ !github.event.created }}'));
  assert.match(workflow, /timeout-minutes: \d+\n/);
  // El sha separa cada push a la rama principal: ninguno cancela a otro.
  assert.match(workflow, /concurrency:\n {2}group: compuerta-\$\{\{ github\.event\.pull_request\.number \|\| github\.sha \}\}\n {2}cancel-in-progress: true\n/);
  // `draft && '' || '--cierre'` daría siempre `--cierre`: una cadena vacía cuenta como falso.
  assert.ok(workflow.includes("CIERRE: ${{ github.event_name == 'pull_request' && !github.event.pull_request.draft && '--cierre' || '' }}"));
  assert.ok(workflow.includes("BASE: ${{ github.event_name == 'pull_request' && format('origin/{0}', github.base_ref) || github.event.before }}"));
  assert.ok(workflow.includes('FORZADO: ${{ github.event.forced }}'));
  // Un valor de GitHub dentro de una orden se podría usar para inyectar otra.
  assert.deepEqual(Object.keys(steps(workflow)), ['Instalar', 'Revisar']);
  assert.doesNotMatch(Object.values(steps(workflow)).join(''), /\$\{\{/);
  assert.doesNotMatch(workflow, /cache: npm/, 'falla en una raíz sin package-lock.json');
  for (const [, reference] of workflow.matchAll(/uses: \S+@(\S+)/g)) assert.match(reference, /^[0-9a-f]{40}$/);
});

const runStep = (repo, name, extra = {}) => spawnSync(SHELL, ['-e', '-c', steps(repo.read(WORKFLOW))[name]], { cwd: repo.root, encoding: 'utf8', env: { ...env, ...extra } });

test('el paso de la CI frena un PR a medias y deja pasar su borrador', () => {
  const repo = project();
  repo.write('package.json', JSON.stringify({ ...repo.json('package.json'), scripts: { test: 'node -e 0' } }));
  repo.git('add', 'package.json');
  repo.git('commit', '-qm', 'pruebas');
  repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  repo.git('checkout', '-qb', 'carrito');
  repo.write('src/cart/a.js', code(120));
  repo.write('openspec/changes/carrito/specs/cart/spec.md', '## ADDED Requirements\n\n### Requirement: Carrito\nThe system SHALL remember.\n\n#### Scenario: Recuerda (P1)\n- **WHEN** vuelve\n- **THEN** está\n- **PRUEBA** `test/cart.test.js` :: recuerda\n');
  repo.git('add', 'src', 'openspec');
  repo.git('commit', '-qm', 'a medias');
  const step = (closure) => runStep(repo, 'Revisar', { BASE: 'origin/main', CIERRE: closure, FORZADO: '' });
  const draft = step('');
  assert.equal(draft.status, 0, draft.stdout + draft.stderr);
  const ready = step('--cierre');
  assert.equal(ready.status, 1);
  assert.match(ready.stdout, /test\/cart\.test\.js/);

  const forced = runStep(repo, 'Revisar', { BASE: '0123456789012345678901234567890123456789', CIERRE: '', FORZADO: 'true' });
  assert.equal(forced.status, 0, forced.stderr);
  assert.match(forced.stdout, /^::warning title=Compuerta::.*no se revisó/);
});

test('la CI instala con el gestor que diga el lock y además donde estén las herramientas', () => {
  const repo = project({ installed: false });
  // Unos gestores que solo cuentan con qué los llamaron.
  const fake = ['npm', 'corepack', 'pnpm', 'yarn'].map((name) => `${name}() { echo "${name} $*"; }\n`).join('');
  const install = () => {
    const result = spawnSync(SHELL, ['-e', '-c', fake + steps(repo.read(WORKFLOW)).Instalar], { cwd: repo.root, encoding: 'utf8', env });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  rmSync(path.join(repo.root, 'package-lock.json'), { force: true });
  assert.equal(install(), '');
  repo.write('yarn.lock', '');
  assert.equal(install(), 'corepack enable\nyarn install\n');
  repo.write('pnpm-lock.yaml', '');
  assert.equal(install(), 'corepack enable\npnpm install --frozen-lockfile\n');
  repo.write('package-lock.json', '{}\n');
  assert.equal(install(), 'npm ci\n');
  repo.write('.project-constructor/config.json', JSON.stringify({ ...repo.json('.project-constructor/config.json'), toolchainRoot: '.project-os/toolchain' }));
  for (const lock of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']) rmSync(path.join(repo.root, lock));
  assert.equal(install(), 'npm ci --ignore-scripts --prefix .project-os/toolchain\n');
});
