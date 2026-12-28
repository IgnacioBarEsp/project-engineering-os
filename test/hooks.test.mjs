import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
let created;

const git = (cwd, args) => {
  const result = spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', env });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
};

const peos = (root, ...args) => {
  const result = spawnSync(process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), ...args, '--target', root], { encoding: 'utf8', env });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
};

// Un proyecto recién creado, con su primer commit y sin instalar nada.
before(() => {
  mkdirSync(seed);
  git(seed, ['init', '-q', '-b', 'main']);
  git(seed, ['config', 'core.autocrlf', 'false']);
  created = peos(seed, 'bootstrap');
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
    hooks: () => peos(root, 'hooks'),
    hooksPath: () => git(root, ['config', '--local', '--get', 'core.hooksPath']).out.trim(),
    json: (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8')),
    read: (file) => readFileSync(path.join(root, file), 'utf8'),
    root,
    write,
  };
}

function sessionEntry(repo, file = '.claude/settings.json') {
  const settings = repo.json(file);
  const [entry] = file === '.agents/hooks.json' ? settings['project-os'].SessionStart : settings.hooks.SessionStart[0].hooks;
  assert.ok(entry.timeout <= 15);
  return entry;
}

// Corre el comando sembrado como lo haría el agente: el texto tal cual, en la consola del sistema.
// Con el tope de tiempo, un hook colgado falla en vez de detener la suite.
function session(repo, { cwd = repo.root, input = { cwd, hook_event_name: 'SessionStart', source: 'compact' }, file = '.claude/settings.json' } = {}) {
  const result = spawnSync(sessionEntry(repo, file).command, { cwd, encoding: 'utf8', env, input: JSON.stringify(input), shell: true, timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.ok(Buffer.byteLength(result.stdout) <= 2400, `${Buffer.byteLength(result.stdout)} bytes`);
  return result.stdout;
}

const code = (lines) => 'export const a = 1;\n'.repeat(lines);

test('el hook de Claude Code entrega el pedido desde una subcarpeta', () => {
  const repo = project();
  repo.write('src/cart/a.js', code(1));
  const text = session(repo, { cwd: path.join(repo.root, 'src', 'cart') });
  assert.match(text, /^Cambio en vuelo: carrito[\s\S]*«que recuerde el carrito»[\s\S]*src\/cart\/\*\*[\s\S]*Falta:\n/);
  // Lo que solo puede pegar la persona no se le dice al agente.
  assert.doesNotMatch(text, /\/goal/);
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

test('fuera de un proyecto con PEOS el hook no dice nada y sale con 0', () => {
  const repo = project();
  const plain = path.join(workspace, 'sin-peos');
  mkdirSync(plain);
  for (const file of ['.claude/settings.json', '.agents/hooks.json']) {
    assert.equal(session(repo, { cwd: workspace, file }), '', 'sin repositorio');
    git(plain, ['init', '-q']);
    assert.equal(session(repo, { cwd: plain, file }), '', 'un repositorio sin PEOS');
  }
});

test('contesta aunque el agente no cierre la entrada', { timeout: 60_000 }, async () => {
  const repo = project();
  const child = spawn(process.execPath, ['.project-constructor/project-os.mjs', 'session-start'], { cwd: repo.root, env, stdio: ['pipe', 'pipe', 'ignore'] });
  const guard = setTimeout(() => child.kill(), 20_000);
  let text = '';
  child.stdout.on('data', (chunk) => { text += chunk; });
  const [status] = await once(child, 'close');
  clearTimeout(guard);
  assert.equal(status, 0, 'se quedó esperando');
  assert.match(text, /que recuerde el carrito/);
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
  const expected = (reason) => new RegExp(`^No pude calcular qué falta: ${reason}[\\s\\S]*con sus palabras:\\n- P1: «que recuerde el carrito»[\\s\\S]*src/cart`);
  assert.match(session(repo), expected('PEOS no está instalado.*npm ci'));

  const binary = `${INSTALLED}/bin/project-os.mjs`;
  repo.write(binary, 'process.stderr.write("[FAIL] CLI_COMMAND_UNKNOWN: Comando desconocido: status.\\n"); process.exitCode = 2;\n');
  assert.match(session(repo), expected('\\[FAIL\\] CLI_COMMAND_UNKNOWN'));
  repo.write(binary, 'setInterval(() => {}, 1000);\n');
  assert.match(session(repo), expected('project-os status tardó más de 8 s'));

  rmSync(path.join(repo.root, 'node_modules'), { recursive: true });
  repo.write('openspec/changes/otro/proposal.md', `## Pedido\n- P1: «\u001b[31mra\u202Ero ${'漢'.repeat(5000)} y NO más»\n\n\`\`\`\n# ejemplo\n\`\`\`\n`);
  mkdirSync(path.join(repo.root, 'openspec/changes/roto/proposal.md'), { recursive: true });
  const text = session(repo);
  assert.ok(Buffer.byteLength(text) <= 2048);
  assert.match(text, /- P1: «que recuerde el carrito»[\s\S]*src\/cart/);
  assert.match(text, /otro:\n- P1: « \[31mraro 漢+…漢+ y NO más»\n```\n# ejemplo\n```\n/);
  assert.match(text, /Hay texto cortado: lee el proposal\.md de cada cambio en openspec\/changes\/ completo antes de seguir\./);
  assert.match(text, /No puedo leer openspec\/changes\/roto\/proposal\.md/);
});

test('si status tarda demasiado, el hook no repite la lectura de un archivo enorme: dice cuál leer', () => {
  const repo = project({ installed: false });
  const long = `## Pedido\n- P1: «que recuerde el carrito»\n\n## Qué no ${'e\u0301'.repeat(16_000)}\n${'- a\n'.repeat(12_000)}`;
  repo.write('openspec/changes/carrito/proposal.md', long);
  repo.write('openspec/changes/archive/2026-01-25-x/proposal.md', long);
  repo.write('DECISIONES.md', `## Vigentes\n- De usted.\n${'- a\n'.repeat(12_000)}`);
  // Sin PEOS hay tiempo de sobra: lo copia.
  assert.match(session(repo), /- P1: «que recuerde el carrito»[\s\S]*Lo que decidió la persona/);
  repo.write(`${INSTALLED}/bin/project-os.mjs`, 'setInterval(() => {}, 1000);\n');
  const start = performance.now();
  const text = session(repo);
  assert.ok(performance.now() - start < 14_000, `${Math.round(performance.now() - start)} ms`);
  assert.match(text, /^No pude calcular qué falta: project-os status tardó más de 8 s\./);
  for (const file of ['openspec/changes/carrito/proposal.md', 'DECISIONES.md']) assert.ok(text.includes(`${file} es enorme: léelo completo antes de seguir.`), text);
  assert.doesNotMatch(text, /créalo|vacío|Lo último terminado/);
});

test('una sesión nueva recibe las reglas de la persona sin cambio abierto y sin PEOS instalado', () => {
  for (const installed of [true, false]) {
    const repo = project({ installed });
    rmSync(path.join(repo.root, 'openspec/changes/carrito'), { recursive: true });
    const seeded = repo.read('DECISIONES.md');
    assert.doesNotMatch(session(repo), /Stripe|Firebase/, 'los ejemplos comentados no son reglas');
    repo.write('DECISIONES.md', seeded.replace('## Vigentes\n', '## Vigentes\n\n- Los textos, siempre de usted.\n').replace('## Rechazadas\n', '## Rechazadas\n\n- Redis.\n'));
    assert.match(session(repo), /## Rechazadas\n- Redis\.\n## Vigentes\n- Los textos, siempre de usted\.\n/);
    // Las dos vías muestran lo mismo: sublistas, subtítulos y límites incluidos.
    const nested = '- Antes: sin telemetría.\n## Vigentes\n- No tocar nunca:\n  - `src/pagos`\n### Textos\n1. De usted.\n';
    repo.write('DECISIONES.md', `# Decisiones\n\n${nested}`);
    assert.ok(session(repo).includes(`lo rechazado:\n${nested}`), session(repo));
  }
  const repo = project({ installed: false });
  repo.write('openspec/changes/carrito/proposal.md', `## Pedido\n- P1: «${'largo '.repeat(900)}»\n`);
  repo.write('DECISIONES.md', `## Vigentes\n${Array.from({ length: 90 }, (_, index) => `- Regla ${index + 1} de la persona.\n`).join('')}\n## Rechazadas\n- Redis.\n`);
  const text = session(repo);
  assert.match(text, /- Regla 90 de la persona\.\n## Rechazadas\n- Redis\.\n- y \d+ más: lee DECISIONES\.md completo antes de seguir\./, 'si no caben, quedan las nuevas');
  assert.match(text, /P1: «largo/);
});

test('AGENTS.md pide anotar en el momento las reglas dichas de pasada', () => {
  const guide = readFileSync(path.join(seed, 'AGENTS.md'), 'utf8');
  assert.match(guide, /Lo que decida o rechace, y toda regla.*siga valiendo.*de pasada, va en el momento a `DECISIONES\.md`.*una línea por regla, con sus palabras/);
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
  for (const file of ['package.json', 'package-lock.json']) repo.write(`${tools}/${file}`, repo.read(file));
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

  // Lo que la persona agregue debajo no tapa el rechazo.
  repo.write('.githooks/pre-commit', `${repo.read('.githooks/pre-commit')}echo mis controles\n`);
  repo.git('add', 'src/inventado.js');
  const tail = repo.git('commit', '-qm', 'x');
  assert.notEqual(tail.code, 0, tail.out);
  assert.doesNotMatch(tail.out, /mis controles/);
});

test('un commit que la compuerta no puede evaluar pasa y dice qué arreglar', () => {
  const repo = project();
  repo.hooks();
  // Sin remoto y con dos ramas, la compuerta no sabe cuál es la principal.
  repo.git('branch', '-m', 'main', 'desarrollo');
  repo.git('branch', 'otra');
  repo.write('src/cart/a.js', code(1));
  repo.git('add', 'src');
  const unsure = repo.git('commit', '-qm', 'uno');
  assert.equal(unsure.code, 0, unsure.out);
  assert.match(unsure.out, /^AVISO Este commit no se revisó; lo hará la CI\. .*rama principal.*\.project-os\/gate\.json: "rama": "desarrollo"\.\n$/);
  assert.doesNotMatch(unsure.out, /--base/, 'esa opción no sirve al hacer commit');

  // Una versión anterior de PEOS no conoce `--staged`: contesta esto y sale con 2.
  rmSync(path.join(repo.root, 'node_modules'), { recursive: true });
  repo.write(`${INSTALLED}/package.json`, '{"version":"0.5.0"}');
  repo.write(`${INSTALLED}/bin/project-os.mjs`, 'process.stderr.write("[FAIL] CLI_OPTION_UNKNOWN: Opción desconocida: --staged.\\n"); process.exitCode = 2;\n');
  repo.write('src/cart/a.js', code(2));
  const old = repo.git('commit', '-qam', 'dos');
  assert.equal(old.code, 0, old.out);
  assert.match(old.out, /^AVISO Este commit no se revisó; lo hará la CI\. PEOS 0\.5\.0 está instalado y este proyecto usa \S+; ejecuta `npm ci`\.\n$/);

  // Con la versión que toca, lo que diga la herramienta.
  repo.write(`${INSTALLED}/package.json`, JSON.stringify({ version: repo.json('.project-constructor/state.json').packageVersion }));
  repo.write('src/cart/a.js', code(1));
  assert.match(repo.git('commit', '-qam', 'tres').out, /^AVISO Este commit no se revisó; lo hará la CI\. \[FAIL\] CLI_OPTION_UNKNOWN: Opción desconocida: --staged\.\n$/);

  // Lo que sí evalúa sigue deteniendo: 1 lo arregla el agente y 3 pide a la persona.
  for (const status of [1, 3]) {
    repo.write(`${INSTALLED}/bin/project-os.mjs`, `console.log('FALLA algo'); process.exitCode = ${status};\n`);
    repo.write('src/cart/a.js', code(3));
    const stopped = repo.git('commit', '-qam', 'tres');
    assert.notEqual(stopped.code, 0);
    assert.match(stopped.out, /FALLA algo/);
  }
});

test('dentro del entorno cerrado de Codex el proyecto contesta igual que fuera', () => {
  const temporary = path.join(workspace, 'temporal');
  mkdirSync(temporary);
  // Con NODE_OPTIONS lo heredan también los programas que PEOS lanza.
  const closed = {
    NODE_OPTIONS: `--import=${pathToFileURL(path.join(packageRoot, 'test', 'helpers', 'codex-sandbox.mjs')).href}`,
    TEMP: temporary, TMP: temporary, TMPDIR: temporary,
  };
  const repo = project();
  const both = (...args) => {
    const [outside, inside] = [{}, closed].map((extra) => {
      const { status, stderr, stdout } = spawnSync(process.execPath, ['.project-constructor/project-os.mjs', ...args], {
        cwd: repo.root, encoding: 'utf8', env: { ...env, ...extra }, input: '{}',
      });
      return { status, stderr, stdout };
    });
    assert.deepEqual(inside, outside, args.join(' '));
    return `${outside.status} ${outside.stdout}${outside.stderr}`;
  };
  assert.match(both('status'), /^0 [^]*que recuerde el carrito[^]*\/goal/);
  assert.match(both('session-start'), /^0 [^]*que recuerde el carrito[^]*Falta:\n/);
  repo.write('src/inventado.js', code(200));
  repo.git('add', 'src/inventado.js');
  assert.match(both('gate', '--staged'), /^1 FALLA .*200 líneas/);
  // Sin remoto y con dos ramas no se sabe cuál es la principal: no lo revisa y lo dice.
  repo.git('branch', '-m', 'main', 'desarrollo');
  repo.git('branch', 'otra');
  assert.match(both('gate', '--staged'), /^0 AVISO Este commit no se revisó.*rama principal/);
  repo.git('config', 'project-os.sesion', 'false');
  assert.equal(both('session-start'), '0 ');

  // Codex no deja escribir en `.git`: activar los hooks se hace fuera, y el mensaje lo pide.
  const hooks = spawnSync(process.execPath, ['.project-constructor/project-os.mjs', 'hooks'], { cwd: repo.root, encoding: 'utf8', env: { ...env, ...closed } });
  assert.equal(hooks.status, 2);
  assert.match(hooks.stdout + hooks.stderr, /could not lock config file[^]*pide permiso para correr este mismo comando fuera y repite\. Si no, corrige lo que indica Git/);
  assert.equal(repo.hooksPath(), '');
  assert.deepEqual(readdirSync(temporary), []);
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

  // Una rama de antes de PEOS no tiene qué correr.
  rmSync(path.join(repo.root, '.project-constructor'), { recursive: true });
  const before = spawnSync(SHELL, ['.githooks/pre-commit'], { cwd: repo.root, encoding: 'utf8', env });
  assert.deepEqual([before.status, before.stderr], [0, '']);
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
  const line = `:\n  test ! -f .project-constructor/project-os.mjs || ${COMMIT} || exit 1\n`;
  const manifest = (extra) => JSON.stringify({ ...JSON.parse(readFileSync(path.join(seed, 'package.json'), 'utf8')), ...extra });
  const cases = {
    '.config/lefthook.yml': '# mío\n',
    // Git LFS instala un pre-push: core.hooksPath dejaría de correrlo.
    '.git/hooks/pre-push': '# mío\n',
    '.husky/pre-commit': '# mío\n',
    '.huskyrc.json': '{}\n',
    '.pre-commit-config.yaml': 'repos: []\n',
    '.simple-git-hooks.json': '{}\n',
    'lefthook.yml': '# mío\n',
    'package.json': manifest({ 'simple-git-hooks': { 'pre-commit': 'npm test' } }),
  };
  for (const [file, text] of [...Object.entries(cases), ['package.json', manifest({ husky: { hooks: { 'pre-commit': 'npm test' } } })]]) {
    const repo = project();
    repo.write(file, text);
    const { code: exit, out } = repo.hooks();
    assert.equal(exit, 1, `${file}: falta un paso de la persona`);
    assert.ok(out.includes(`ya usas otros hooks y no los toqué. Agrega esta línea a ${file.startsWith('.git/') ? '.git/hooks/pre-commit' : 'tu pre-commit'}${line}`), `${file}: ${out}`);
    assert.equal(repo.hooksPath(), '');
    assert.equal(repo.read(file), text);
  }

  // Donde la persona la agregue, se reconoce; comentada no cuenta.
  for (const [file, text] of [
    ['.husky/pre-commit', (command) => `${command}\n`],
    ['lefthook.yml', (command) => `pre-commit:\n  commands:\n    peos:\n      run: ${command}\n`],
    ['package.json', (command) => manifest({ 'simple-git-hooks': { 'pre-commit': command } })],
  ]) {
    const repo = project();
    repo.write(file, text(`test ! -f x || ${COMMIT} || exit 1`));
    const { code: exit, out } = repo.hooks();
    assert.equal(exit, 0, out);
    assert.match(out, /tus hooks ya llaman a la compuerta/);
    if (file === 'package.json') continue;
    repo.write(file, text(COMMIT).replace(/^(.*node )/m, '# $1'));
    assert.equal(repo.hooks().code, 1, `${file} comentado`);
  }

  const nested = project();
  nested.git('config', 'core.hooksPath', 'apps/web/.husky/_');
  assert.match(nested.hooks().out, /Agrega esta línea a tu pre-commit:/);
  nested.write('apps/web/.husky/pre-commit', `${COMMIT}\n`);
  assert.equal(nested.hooks().code, 0);

  const theirs = project();
  theirs.write('.githooks/pre-commit', '#!/bin/sh\nnpm run lint\n');
  assert.match(theirs.hooks().out, /agrega esta línea a \.githooks\/pre-commit y repite:\n {2}node /);
  assert.equal(theirs.hooksPath(), '');

  const own = project();
  own.git('config', 'core.hooksPath', 'mis-hooks');
  assert.ok(own.hooks().out.includes(`Agrega esta línea a mis-hooks/pre-commit${line}`));
  assert.equal(own.hooksPath(), 'mis-hooks');
  own.write('mis-hooks/pre-commit', `#!/bin/sh\n${COMMIT}\n`);
  const added = own.hooks();
  assert.equal(added.code, 0, added.out);
  assert.match(added.out, /tus hooks ya llaman a la compuerta/);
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

  // Si la persona borró un archivo que ya era suyo, pedir `hooks` lo vuelve a crear, también sin su carpeta.
  const state = repo.json('.project-constructor/state.json');
  state.files['.codex/hooks.json'] = { ...state.files['.codex/hooks.json'], owner: 'project' };
  repo.write('.project-constructor/state.json', JSON.stringify(state));
  rmSync(path.join(repo.root, '.codex'), { recursive: true });
  rmSync(path.join(repo.root, '.githooks'), { recursive: true });
  assert.match(repo.hooks().out, /la compuerta ya estaba activa[\s\S]*agregué el hook a \.codex\/hooks\.json/);
  assert.match(repo.read('.codex/hooks.json'), /project-os\.mjs session-start/);
  assert.match(repo.read('.githooks/pre-commit'), /gate --staged \|\| exit 1/);
});

test('hooks no escribe a través de un enlace hacia fuera del proyecto', () => {
  for (const folder of ['.claude', '.githooks']) {
    const repo = project();
    const outside = path.join(workspace, `ajena${folder}`);
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'settings.json'), '{"theme":"dark"}');
    rmSync(path.join(repo.root, folder), { recursive: true });
    symlinkSync(outside, path.join(repo.root, folder), 'junction');
    const { code: exit, out } = repo.hooks();
    assert.notEqual(exit, 0);
    assert.match(out, folder === '.claude' ? /agrega esto a \.claude\/settings\.json:\n/ : /SYMLINK_ESCAPE: \.githooks /);
    assert.deepEqual(readdirSync(outside), ['settings.json']);
    assert.equal(readFileSync(path.join(outside, 'settings.json'), 'utf8'), '{"theme":"dark"}');
    unlinkSync(path.join(repo.root, folder));
  }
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
  assert.match(repo.hooks().out, /falta el hook en \.claude\/settings\.json; ejecuta `npx --yes create-project-engineering-os@\S+ sync --target [^`]+`/);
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
  const notice = /\nAVISO El commit no se revisa.*(?:node \.project-constructor\/project-os\.mjs hooks|npx --yes create-project-engineering-os@\S+ hooks --target .+)\n/;
  assert.match(peos(repo.root, 'status').out, notice);
  assert.match(session(repo), notice);
  repo.hooks();
  assert.doesNotMatch(session(repo), notice);
  // Comentar la línea lo apaga.
  repo.write('.githooks/pre-commit', `#!/bin/sh\n # ${COMMIT} || exit 1\n`);
  assert.match(session(repo), notice);
  assert.match(repo.hooks().out, /agrega esta línea a \.githooks\/pre-commit y repite/);
  // Quien borró el archivo ya decidió.
  rmSync(path.join(repo.root, '.githooks/pre-commit'));
  assert.doesNotMatch(session(repo), notice);
});

test('crear un proyecto dice que falta activar los hooks, y su README también', () => {
  assert.equal(created.code, 0, created.out);
  assert.match(created.out, /\nEn la carpeta del proyecto: falta 1\) npm ci .* 5\) node \.project-constructor\/project-os\.mjs hooks, una vez por clon.* 6\) guarda todo con un commit\.\n$/);
  assert.match(readFileSync(path.join(seed, 'README.md'), 'utf8'), /\nnode \.project-constructor\/project-os\.mjs hooks\n```\n\nLa última orden se ejecuta una vez en cada copia/);
  assert.doesNotMatch(peos(seed, 'sync').out, /falta 1\)/i, 'solo al crearlo');
});

test('upgrade conserva los hooks propios del proyecto y dice cómo sumarles lo que falta', () => {
  const repo = project();
  const mine = '{ "hooks": { "Stop": [] } }\n';
  const files = ['.agents/hooks.json', '.codex/hooks.json'];
  // Como lo dejó una versión anterior: PEOS aún no traía estos archivos y el proyecto ya tenía los suyos.
  const state = repo.json('.project-constructor/state.json');
  for (const file of files) {
    delete state.files[file];
    repo.write(file, mine);
  }
  repo.write('.project-constructor/state.json', stableStringify(state));
  assert.match(peos(repo.root, 'upgrade', '--check').out, /adopt=2, .*conflict=0/);
  const applied = peos(repo.root, 'upgrade', '--apply');
  assert.equal(applied.code, 0, applied.out);
  assert.match(applied.out, /Se conserva lo tuyo, sin cambios: \.agents\/hooks\.json, \.codex\/hooks\.json\.\n[\s\S]*Falta un paso: .* es de hooks, `npx --yes create-project-engineering-os@\S+ hooks --target [^`]+` /);
  for (const file of files) assert.equal(repo.read(file), mine);
  assert.equal(peos(repo.root, 'sync', '--check').code, 0);
  assert.equal(repo.hooks().code, 0);
  assert.deepEqual(repo.json('.codex/hooks.json').hooks.Stop, []);
  for (const file of files) assert.match(repo.read(file), /session-start/);
  assert.equal(peos(repo.root, 'sync', '--check').code, 0, 'son del proyecto: editarlos no es deriva');
});

test('deshacer la instalación devuelve los hooks de Git', () => {
  const root = path.join(workspace, 'deshecho');
  mkdirSync(root);
  git(root, ['init', '-q', '-b', 'main']);
  const { out } = peos(root, 'bootstrap');
  assert.equal(peos(root, 'hooks').code, 0);
  const undo = peos(root, 'rollback', '--transaction', out.match(/Transacción: (\S+)/)[1]);
  assert.equal(undo.code, 0, undo.out);
  assert.match(undo.out, /Git vuelve a usar \.git\/hooks/);
  assert.equal(git(root, ['config', '--local', '--get', 'core.hooksPath']).out, '');

  // Con otra carpeta, o con hooks propios ahí, no se toca.
  const { out: again } = peos(root, 'bootstrap');
  assert.equal(peos(root, 'hooks').code, 0);
  writeFileSync(path.join(root, '.githooks/commit-msg'), '#!/bin/sh\n');
  assert.equal(peos(root, 'rollback', '--transaction', again.match(/Transacción: (\S+)/)[1]).code, 0);
  assert.equal(git(root, ['config', '--local', '--get', 'core.hooksPath']).out.trim(), '.githooks');
  const repo = project();
  repo.git('config', 'core.hooksPath', 'mis-hooks');
  assert.doesNotMatch(peos(repo.root, 'rollback', '--transaction', repo.json('.project-constructor/state.json').lastTransaction).out, /Git vuelve/);
  assert.equal(repo.hooksPath(), 'mis-hooks');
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
  assert.deepEqual(Object.keys(steps(workflow)), ['Instalar', 'Revisar', 'Revisar PEOS']);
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
  // Unos gestores que solo cuentan con qué y dónde los llamaron, y leen lo que les llegue, como haría uno de verdad.
  const fake = ['npm', 'corepack', 'pnpm', 'yarn'].map((name) => `${name}() { cat > /dev/null; echo "${name} $*$(git rev-parse --show-prefix | sed 's/^./ en &/')"; [ ! -f roto ]; }\n`).join('');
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
  // Las subcarpetas con su propio lock versionado también, cada una con su gestor. Ni ejemplos de prueba ni las herramientas.
  for (const file of ['.project-os/toolchain/package-lock.json', 'mi sitio/package-lock.json', 'niño/api/pnpm-lock.yaml', 'web/yarn.lock', 'web/test/fixtures/a/package-lock.json', 'web/node_modules/a/yarn.lock']) repo.write(file, '{}\n');
  repo.git('add', '-f', '.project-os', 'mi sitio', 'niño', 'web');
  repo.write('nueva/package-lock.json', '{}\n');
  assert.deepEqual(install().trim().split('\n').sort(), [
    'corepack enable en niño/api/', 'corepack enable en web/', 'npm ci --ignore-scripts --prefix .project-os/toolchain',
    'npm ci en mi sitio/', 'pnpm install --frozen-lockfile en niño/api/', 'yarn install en web/',
  ]);
  // Si una no se puede instalar, el paso falla.
  repo.write('mi sitio/roto', '');
  assert.throws(install);
});
