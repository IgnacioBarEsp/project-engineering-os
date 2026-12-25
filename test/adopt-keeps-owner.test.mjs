import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rewriteBareOpenSpecCommands } from '../src/opsx-check.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OPENSPEC = path.join(packageRoot, 'node_modules/@fission-ai/openspec');
const { LEGACY_CONFIG_FILES, LEGACY_SLASH_COMMAND_PATHS } = await import(pathToFileURL(path.join(OPENSPEC, 'dist/core/legacy-cleanup.js')));
const TIMEOUT = { timeout: 180_000 };
const workspace = realpathSync(mkdtempSync(path.join(tmpdir(), 'peos dueño ')));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
// `openspec init` escribe en la carpeta personal de Codex: aquí, en una temporal.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name))),
  CODEX_HOME: path.join(workspace, 'codex'), OPENSPEC_TELEMETRY: '0', XDG_CONFIG_HOME: path.join(workspace, 'config'),
};
let count = 0;

// Con la entrada estándar cerrada, como la tiene un agente.
function launch(cwd, command, args, options = {}) {
  const { status, stderr, stdout } = spawnSync(command, args, { cwd, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...options });
  return { out: `${stdout}${stderr}`, status, stdout };
}

function project(files) {
  const root = path.join(workspace, `p${count += 1}`);
  mkdirSync(root);
  const repo = {
    commit: (message = 'x') => { repo.git('add', '-A'); repo.git('commit', '-qm', message); },
    git: (...args) => {
      const result = launch(root, 'git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args]);
      assert.equal(result.status, 0, result.out);
      return result.stdout.trim();
    },
    node: (...args) => launch(root, process.execPath, args),
    peos: (...args) => launch(root, process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), ...args, '--target', '.']),
    read: (file) => (existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), 'utf8') : null),
    root,
    write: (file, text) => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    },
  };
  Object.entries(files).forEach(([file, text]) => repo.write(file, text));
  repo.git('init', '-q', '-b', 'main');
  repo.git('config', 'core.autocrlf', 'false');
  repo.commit('mío');
  return repo;
}

function adopt(repo, ...args) {
  const { out, status, stdout } = repo.peos('bootstrap', '--adopt', ...args);
  assert.equal(status, 0, out);
  return stdout;
}

/** Lo que deja `npm install`: el lock y la OpenSpec fijada, que aquí es la de este repositorio. */
function install(repo) {
  const { version } = JSON.parse(readFileSync(path.join(OPENSPEC, 'package.json'), 'utf8'));
  const folder = 'node_modules/@fission-ai/openspec';
  repo.write('package-lock.json', JSON.stringify({ packages: { [folder]: { version } } }));
  repo.write(`${folder}/package.json`, JSON.stringify({ name: '@fission-ai/openspec', type: 'module', version }));
  repo.write(`${folder}/bin/openspec.js`, `import ${JSON.stringify(pathToFileURL(path.join(OPENSPEC, 'bin/openspec.js')))};\n`);
}

/** Los archivos que nombra el aviso, con su ruta completa. */
function announced(stdout) {
  const block = stdout.split('\n\n').find((text) => text.startsWith('Los pasos de abajo cambian archivos tuyos'));
  if (block === undefined) return [];
  return block.split('\n').flatMap((line) => {
    const [, folder, names] = line.match(/^ {2}(?:(\S+\/): )(.+)$/) ?? [];
    if (folder) return names.split(', ').map((name) => (name.startsWith('openspec-') && !name.includes('.') ? `${folder}${name}/SKILL.md` : `${folder}${name}`));
    return line.startsWith('- ') && !line.includes('git restore') ? [...line.matchAll(/(?<=[ ,])(?:[.\w]+\/)*[.\w-]+\.(?:md|json)(?=[ ,.;]|$)/g)].map(([name]) => name) : [];
  });
}

/** Las órdenes que devuelven los archivos, por su nombre. */
const orders = (shown) => Object.fromEntries([...shown.matchAll(/^- (OpenSpec|Hooks): `(git restore [^`]+)`$/gm)].map(([, name, command]) => [name, command]));
function follow(repo, command) {
  const { out, status } = launch(repo.root, command, [], { shell: true });
  assert.equal(status, 0, out);
}
/** Los dos pasos de OpenSpec que imprime la adopción, con la OpenSpec fijada. */
function openspecSteps(repo) {
  install(repo);
  const [, ...init] = JSON.parse(repo.read('package.json')).scripts['openspec:init'].split(' ');
  for (const { out, status } of [repo.node(...init), repo.peos('opsx-adapt')]) assert.equal(status, 0, out);
}

const WORKFLOWS = { apply: 'apply-change', archive: 'archive-change', explore: 'explore', propose: 'propose', sync: 'sync-specs', update: 'update-change' };
/** Un archivo por cada ruta que toca la OpenSpec fijada, de esta versión y de las viejas. */
function everyOpenSpecFile() {
  const current = Object.entries(WORKFLOWS).flatMap(([id, skill]) => [
    `.claude/commands/opsx/${id}.md`, `.cursor/commands/opsx-${id}.md`, `.github/prompts/opsx-${id}.prompt.md`, `.opencode/commands/opsx-${id}.md`,
    ...['.claude', '.codex', '.cursor', '.github', '.opencode'].map((folder) => `${folder}/skills/openspec-${skill}/SKILL.md`),
  ]);
  const old = Object.values(LEGACY_SLASH_COMMAND_PATHS).flatMap(({ path: folder, pattern }) => (
    folder ? [`${folder}/proposal.md`, `${folder}/.notas.md`, `${folder}/sub/.oculta/y.md`] : [pattern].flat().map((item) => item.replace('*', 'viejo'))));
  return [...current, ...old, 'openspec/AGENTS.md'];
}

test('los pasos que imprime la adopción no cambian nada tuyo que no haya nombrado, y su orden lo devuelve', TIMEOUT, () => {
  const marked = '<!-- OPENSPEC:START -->\nviejo\n<!-- OPENSPEC:END -->\n\n# Mías\n';
  const mine = Object.fromEntries([
    ...everyOpenSpecFile().map((file) => [file, `mío: ${file}. Usa \`openspec list\`.\n`]),
    ...LEGACY_CONFIG_FILES.map((file) => [file, marked]),
    ...['.agents/hooks.json', '.claude/settings.json', '.codex/hooks.json'].map((file) => [file, '{"mio":true}\n']),
    ['.claude/commands/opsx/sub/mio.md', 'mío\n'], ['.github/workflows/openspec-revisar.md', 'mío\n'],
    // `opsx-adapt` solo cambia los demás si llaman a `openspec`.
    ['.claude/commands/opsx/new.md', 'Usa `openspec list`.\n'], ['.codex/skills/openspec-new-change/SKILL.md', 'Usa `openspec list`.\n'],
    ['.claude/commands/opsx/nota.md', 'mío\n'], ['.claude/skills/openspec-new-change/SKILL.md', 'Usa `openspec list`.\n'],
    ['.claude/skills/mia/SKILL.md', 'mía\n'], ['.cursor/commands/mio.md', 'mío\n'], ['openspec/project.md', 'mío\n'],
    ['package-lock.json', '{}\n'], ['package.json', '{"name":"web"}\n'],
  ]);
  const repo = project(mine);
  const preview = adopt(repo, '--dry-run');
  const shown = adopt(repo);
  const names = announced(shown);
  assert.deepEqual(announced(preview), names, 'el plan ya lo dice');
  assert.equal(new Set(names).size, names.length, 'cada archivo una vez');
  assert.match(shown, /\n {2}\.codex\/skills\/: openspec-apply-change, openspec-archive-change, /, 'el nombre corto de cada skill');
  assert.doesNotMatch(shown, /cópialos/);
  const adopted = Object.fromEntries(Object.keys(mine).map((file) => [file, repo.read(file)]));
  repo.commit('peos');
  const again = adopt(repo);
  assert.match(again, /PEOS ya estaba agregado/);
  assert.doesNotMatch(again, /Los pasos de abajo/, 'sin pasos que dar, no hay aviso');

  for (const script of ['openspec:init', 'project-os:opsx:adapt']) assert.ok(shown.includes(`npm run ${script}`));
  openspecSteps(repo);
  assert.equal(repo.peos('hooks').status, 0);

  const changed = Object.keys(mine).filter((file) => repo.read(file) !== adopted[file]);
  assert.ok(changed.length > 80, `${changed.length}`);
  assert.deepEqual(changed.filter((file) => !names.includes(file)), [], 'nada cambió sin avisar');
  assert.deepEqual(names.filter((file) => !changed.includes(file)), [], 'no nombra lo que queda igual');

  // Seguir las órdenes tal como salen, con todo guardado en un commit y trabajo posterior. El lock no entra: `npm ci` fallaría.
  const lock = repo.read('package-lock.json');
  const settings = repo.read('.claude/settings.json').replace('"mio": true', '"mio": "hoy"');
  repo.write('.claude/settings.json', settings);
  repo.write('.claude/commands/opsx/nota.md', 'cambiado\n');
  repo.write('.gitignore', `${repo.read('.gitignore')}node_modules/\n`);
  repo.commit('pasos');
  assert.match(shown, /\n- npm install actualiza package-lock\.json; si deshaces la adopción, repite `npm install`\.\n/);
  assert.match(shown, /\nSolo si quieres los tuyos de vuelta; descarta lo que hayas cambiado después en esos archivos:\n- OpenSpec: /);
  const { Hooks, OpenSpec } = orders(shown);
  follow(repo, OpenSpec);
  assert.equal(repo.read('.claude/settings.json'), settings, 'devolver los comandos no quita el trabajo ni el aviso de sesión');
  assert.match(settings, /"hoy"[\s\S]*session-start/);
  follow(repo, Hooks);
  assert.equal(repo.read('package-lock.json'), lock);
  for (const file of changed.filter((name) => !['package-lock.json', ...LEGACY_CONFIG_FILES].includes(name))) assert.equal(repo.read(file), mine[file], file);
  assert.equal(repo.read('.claude/commands/opsx/nota.md'), 'cambiado\n', 'no devuelve lo que no nombró');
  assert.match(repo.read('AGENTS.md'), /project-os:start/, 'no se lleva el bloque de PEOS');
  assert.ok(existsSync(path.join(repo.root, '.claude/skills/openspec-propose/SKILL.md')));
  // Lo que se quita de un archivo compartido se puede mirar.
  const [, look] = shown.match(/AGENTS\.md[^\n]*`git show (\w+):<archivo>`/);
  assert.equal(repo.git('show', `${look}:AGENTS.md`), marked.trim());
});

test('si Git no guarda uno de esos archivos, pide copiarlo antes', TIMEOUT, () => {
  const repo = project({
    '.gitignore': '.claude/commands/\npackage-lock.json\n.codex/hooks.json\n', '.claude/commands/opsx/apply.md': 'mío\n', '.codex/hooks.json': '{}\n',
    '.cursor/commands/openspec-$(x)\u200B.md': 'mío\n', '.cursor/commands/opsx-apply.md': 'mío\n', 'package-lock.json': '{}\n', 'package.json': '{"name":"web"}\n',
  });
  const shown = adopt(repo);
  assert.match(shown, /\nGit no te devolverá \.codex\/hooks\.json, \.claude\/commands\/opsx\/apply\.md, \.cursor\/commands\/openspec-\$\(x\)\.md: cópialos antes de seguir\.\n/);
  assert.doesNotMatch(shown, /\u200B/, 'un nombre no esconde letras');
  assert.deepEqual(Object.keys(orders(shown)), ['OpenSpec']);
  assert.match(orders(shown).OpenSpec, /^git restore --source=\w+ -- \.cursor\/commands\/opsx-apply\.md$/);
  repo.write('.cursor/commands/opsx-apply.md', 'otro\n');
  follow(repo, orders(shown).OpenSpec);
  assert.equal(repo.read('.cursor/commands/opsx-apply.md'), 'mío\n');

  const marks = '<!-- OPENSPEC:START -->\n<!-- OPENSPEC:END -->\n';
  const none = adopt(project({ '.gitignore': '.claude/commands/\nAGENTS.md\n', '.claude/commands/opsx/apply.md': 'mío\n', 'AGENTS.md': marks, 'package.json': '{"name":"web"}\n' }));
  assert.match(none, /\nGit no te devolverá AGENTS\.md, \.claude\/commands\/opsx\/apply\.md: cópialos antes de seguir\.\n\nRevisa /);

  // Un bloque de OpenSpec se quita, pero ninguna orden lo devuelve: se llevaría también el de PEOS.
  const block = adopt(project({ 'AGENTS.md': marks, 'CLAUDE.md': '<!-- OPENSPEC:START -->\n', 'QWEN.md': '<!-- OPENSPEC:END -->\n', 'package.json': '{"name":"web"}\n' }));
  assert.match(block, /\n\nLos pasos de abajo [^\n]+\n- openspec:init quita el bloque OPENSPEC de AGENTS\.md\. Queda en `git show \w{7,12}:<archivo>`\.\n\nRevisa /);
  const hook = adopt(project({ '.codex/hooks.json': '{}\n', 'package.json': '{"name":"web"}\n' }));
  assert.match(hook, /\n\nLos pasos de abajo [^\n]+\n- hooks suma el aviso de sesión a \.codex\/hooks\.json\.\nSolo si [^\n]+\n- Hooks: [^\n]+\n\nRevisa /);
  const lock = adopt(project({ 'package-lock.json': '{}\n', 'package.json': '{"name":"web"}\n' }));
  assert.match(lock, /\n\nLos pasos de abajo [^\n]+\n- npm install [^\n]+\n\nRevisa /);

  // Sin ningún commit no hay de dónde devolver nada.
  const unborn = project({ '.claude/commands/opsx/apply.md': 'mío\n', 'AGENTS.md': marks, 'package.json': '{"name":"web"}\n' });
  unborn.git('update-ref', '-d', 'HEAD');
  const early = adopt(unborn, '--dry-run');
  assert.match(early, /\nGit no te devolverá AGENTS\.md, \.claude\/commands\/opsx\/apply\.md: /);
  assert.doesNotMatch(early, /git restore|git show/);
});

test('un comando tuyo enorme no frena la adopción', () => {
  const text = 'openspec list '.repeat(60_000);
  const started = performance.now();
  assert.equal(rewriteBareOpenSpecCommands(text, 'local'), 'local list '.repeat(60_000));
  assert.ok(performance.now() - started < 5_000);
  assert.equal(rewriteBareOpenSpecCommands('npm exec --yes=false -- openspec list'), 'npm exec --yes=false -- openspec list');
});

test('una carpeta enlazada se nombra y no estropea la orden que devuelve tus archivos', TIMEOUT, (t) => {
  const linked = (link, target) => {
    const repo = project({ '.agents/skills/openspec-explore/SKILL.md': 'mío\n', '.cursor/commands/opsx-apply.md': 'mío\n', 'package.json': '{"name":"web"}\n' });
    mkdirSync(path.dirname(path.join(repo.root, link)), { recursive: true });
    symlinkSync(target, path.join(repo.root, link), 'dir');
    repo.git('config', 'core.symlinks', 'true');
    repo.commit('enlace');
    return repo;
  };
  const asked = /\nGit no te devolverá \.claude\/skills\/openspec-explore\/SKILL\.md: cópialos antes de seguir\.\n/;
  let repo;
  try {
    repo = linked('.claude/skills/openspec-explore', '../../.agents/skills/openspec-explore');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Windows no deja crear enlaces a esta cuenta');
    throw error;
  }
  const shown = adopt(repo);
  assert.match(shown, asked);
  openspecSteps(repo);
  assert.notEqual(repo.read('.agents/skills/openspec-explore/SKILL.md'), 'mío\n', 'cambia a través del enlace: por eso se nombra');
  follow(repo, orders(shown).OpenSpec);
  assert.equal(repo.read('.cursor/commands/opsx-apply.md'), 'mío\n');
  assert.match(adopt(linked('.claude/skills', '../.agents/skills'), '--dry-run'), asked);
});

test('con comandos de otra OpenSpec los pasos terminan y conservan los que sobran', TIMEOUT, () => {
  // Lo que deja una OpenSpec anterior: otros flujos, sin `propose`, y solo skills en un agente.
  const files = { '.claude/commands/opsx/apply.md': 'viejo\n', '.claude/commands/opsx/new.md': 'viejo\n', '.cursor/skills/openspec-new-change/SKILL.md': 'viejo\n' };
  for (const kept of [files, { '.cursor/skills/openspec-new-change/SKILL.md': 'viejo\n' }]) {
    const repo = project({ ...kept, 'package.json': '{"name":"web"}\n' });
    adopt(repo);
    openspecSteps(repo);
    assert.match(repo.read('.claude/commands/opsx/propose.md'), /project-constructor\/openspec\.mjs/);
    assert.equal(repo.read('.cursor/skills/openspec-new-change/SKILL.md'), 'viejo\n');
    // `update` borra los flujos que no estén en el perfil: ahí decide OpenSpec, que respeta los que encuentra.
    const skill = '.claude/skills/openspec-propose/SKILL.md';
    repo.write(skill, repo.read(skill).replace(/generatedBy: .*/, 'generatedBy: "1.1.1"'));
    const update = repo.node('.project-constructor/openspec.mjs', 'update');
    assert.equal(update.status, 0, update.out);
    assert.match(repo.read(skill), /generatedBy: "1\.6\.0"/);
    if (kept === files) assert.ok(existsSync(path.join(repo.root, '.claude/commands/opsx/new.md')));
  }
});

test('deshacer después de los pasos funciona como dice la guía', TIMEOUT, () => {
  const marked = '<!-- OPENSPEC:START -->\nviejo\n<!-- OPENSPEC:END -->\n\n# Mías\n';
  const mine = { 'AGENTS.md': marked, 'CLAUDE.md': marked, 'package.json': '{"name":"web"}\n' };
  const repo = project(mine);
  const shown = adopt(repo);
  openspecSteps(repo);
  const [, transaction] = shown.match(/--transaction (\S+)/);
  assert.notEqual(repo.peos('rollback', '--transaction', transaction).status, 0, 'por eso la guía da una salida');
  const [command] = readFileSync(path.join(packageRoot, 'docs/EXISTING_PROJECTS.md'), 'utf8').match(/^git restore --source=<commit> .+$/m);
  const [, commit] = shown.match(/`git show (\w+):<archivo>`/);
  follow(repo, command.replace('<commit>', commit));
  const { out, status } = repo.peos('rollback', '--transaction', transaction);
  assert.equal(status, 0, out);
  for (const [file, text] of Object.entries(mine)) assert.equal(repo.read(file), text, file);
});

test('sin archivos tuyos en juego no dice nada de más', TIMEOUT, () => {
  const session = readFileSync(path.join(packageRoot, 'blueprint/core/harness/claude/settings.json'), 'utf8');
  const shown = adopt(project({
    '.claude/commands/mio.md': 'mío\n', '.claude/settings.json': session, 'AGENTS.md': '# Mías\n\n- Habla siempre de usted.\n', 'CLAUDE.md': '# Mías\n\n- Usa el modo plan.\n',
    'package.json': '{"name":"web","packageManager":"pnpm@10.0.0"}\n', 'package-lock.json': '{}\n',
  }));
  assert.doesNotMatch(shown, /archivos tuyos|Para devolverlos|cópialos|repite|\n\n\n/);
});

test('si CLAUDE.md repite AGENTS.md, lo dice y no quita nada', TIMEOUT, () => {
  const rules = '# Reglas del proyecto\n\n- Habla siempre de usted.\n- No toques la carpeta legado.\n\n<!-- un comentario cualquiera -->\n```bash\n---------------------\n';
  // OpenSpec pone el mismo bloque en los dos y su `init` lo quita: no es texto repetido.
  const block = '<!-- OPENSPEC:START -->\nEstas instrucciones son de OpenSpec.\n<!-- OPENSPEC:END -->\n';
  const own = `${block}${rules.replaceAll('\n', '\r\n')}- Usa el modo plan.\r\n`;
  const repo = project({ 'AGENTS.md': `${block}${rules}`, 'CLAUDE.md': own, 'package.json': '{"name":"web"}\n' });
  const shown = adopt(repo);
  assert.match(shown, /\n- CLAUDE\.md repite texto de AGENTS\.md \(líneas: 2\) y ahora lo importa: Claude lo lee dos veces\. Deja en AGENTS\.md lo que sirve a cualquier agente y en CLAUDE\.md solo lo de Claude\. No quité nada\.\n/);
  assert.ok(repo.read('AGENTS.md').startsWith(`${block}${rules}`));
  assert.ok(repo.read('CLAUDE.md').startsWith(own));

  // El bloque de PEOS no cuenta como texto repetido.
  repo.write('AGENTS.md', repo.read('AGENTS.md').replace(rules, '# Reglas\n'));
  const { scripts, ...rest } = JSON.parse(repo.read('package.json'));
  delete scripts['debt:sync'];
  repo.write('package.json', JSON.stringify({ ...rest, scripts }));
  repo.commit();
  assert.doesNotMatch(adopt(repo), /repite texto/);
});

const spec = (purpose) => `# x\n\n${purpose}## Requirements\n\n### Requirement: Cobrar\nEl sistema SHALL cobrar.\n`;
const SEEDED = '## Purpose\nTBD - created by archiving change x. Update Purpose after archive.\n\n';

test('las specs de antes de PEOS sin Purpose son un solo aviso; las nuevas siguen fallando', TIMEOUT, () => {
  const old = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`openspec/specs/vieja-${index + 1}/spec.md`, spec(index % 2 ? '' : SEEDED)]));
  const repo = project({ ...old, 'openspec/specs/señal/spec.md': spec(''), 'openspec/specs/vieja-0/spec.md': spec('## Purpose\nCobrar.\n\n'), 'package.json': '{"name":"web"}\n' });
  const purposes = (where = repo) => where.peos('opsx-check').stdout.split('\n').filter((line) => /spec-purpose|Purpose/.test(line) && !line.startsWith('[PASS]'));
  adopt(repo);
  const warned = purposes();
  assert.equal(warned.length, 1, warned.join('\n'));
  assert.match(warned[0], /^\[WARN\] opsx\.spec-purpose: Specs de antes de PEOS sin su `## Purpose` escrito: 10 \(señal, vieja-1, vieja-2, vieja-3, vieja-4 y 5 más\)\. No bloquea: escríbelo cuando cambies cada una\.$/);
  // PEOS aún sin commit: ni una nueva ni una que pierde ahora su Purpose son de antes.
  const healthy = repo.read('openspec/specs/vieja-0/spec.md');
  for (const name of ['nueva', 'vieja-0']) repo.write(`openspec/specs/${name}/spec.md`, spec(''));
  assert.deepEqual(purposes().filter((line) => line.startsWith('[FAIL]')).map((line) => line.split(':')[0]), ['[FAIL] opsx.spec-purpose.nueva', '[FAIL] opsx.spec-purpose.vieja-0']);
  rmSync(path.join(repo.root, 'openspec/specs/nueva'), { recursive: true });
  repo.write('openspec/specs/vieja-0/spec.md', healthy);
  repo.commit('peos');
  assert.deepEqual(purposes(), warned, 'también después del commit');

  // Una spec que nace después falla, con commit o sin él, y las viejas siguen en su línea.
  repo.write('openspec/specs/nueva/spec.md', spec(SEEDED));
  const mixed = purposes();
  assert.equal(mixed.length, 3);
  assert.equal(mixed[0], warned[0]);
  assert.match(mixed[1], /^\[FAIL\] opsx\.spec-purpose\.nueva:/);
  repo.commit('nueva');
  assert.deepEqual(purposes(), mixed);
  // Una vieja que sí tenía su Purpose y lo pierde después no es deuda de antes.
  repo.write('openspec/specs/vieja-0/spec.md', spec(''));
  assert.match(purposes().join('\n'), /\[FAIL\] opsx\.spec-purpose\.vieja-0:/);
  repo.write('openspec/specs/vieja-0/spec.md', healthy);
  repo.write('.project-constructor/state.json', `${repo.read('.project-constructor/state.json')}\n`);
  repo.commit('como un upgrade');
  assert.deepEqual(purposes(), mixed, 'actualizar PEOS no convierte en viejas las de después');
  const { checks } = JSON.parse(repo.peos('opsx-check', '--json').stdout);
  const { evidence } = checks.find(({ status }) => status === 'WARN');
  assert.equal(evidence.paths.length, 10);
  assert.ok(evidence.paths.includes('openspec/specs/señal/spec.md'));

  // Una carpeta vieja sin su spec no es un Purpose pendiente.
  repo.write('openspec/specs/vieja-1/nota.md', 'x\n');
  rmSync(path.join(repo.root, 'openspec/specs/vieja-1/spec.md'));
  assert.match(purposes().join('\n'), /\[FAIL\] opsx\.spec-purpose\.vieja-1:/);
  repo.git('checkout', '-q', '--', '.');

  const one = project({ 'openspec/specs/cobros/spec.md': spec(''), 'package.json': '{"name":"web"}\n' });
  adopt(one);
  assert.match(purposes(one)[0], /escrito: 1 \(cobros\)\. No bloquea/);

  // Sin la historia no se sabe cuáles son viejas: falla y dice cómo traerla.
  const shallow = { ...repo, root: path.join(workspace, 'superficial') };
  repo.git('clone', '-q', '--depth', '1', String(pathToFileURL(repo.root)), shallow.root);
  shallow.peos = (...args) => launch(shallow.root, process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), ...args, '--target', '.']);
  const unknown = purposes(shallow);
  assert.equal(unknown.filter((line) => line.startsWith('[FAIL]')).length, 11);
  assert.match(unknown[1], /fetch-depth: 0/);
  assert.doesNotMatch(mixed.join('\n'), /fetch-depth/);
  assert.match(repo.read('.github/workflows/project-os-gate.yml'), /actions\/checkout@.*\n\s+with:\n\s+fetch-depth: 0\b/);
});

test('el workflow sembrado no nace en rojo por specs de antes y sigue revisando los cambios', TIMEOUT, () => {
  const repo = project({ 'openspec/specs/vieja/spec.md': spec(''), 'package.json': '{"name":"web"}\n' });
  adopt(repo);
  openspecSteps(repo);
  const steps = [...repo.read('.github/workflows/project-os-gate.yml').matchAll(/then (node .*openspec\.mjs .*); fi$/gm)].map(([, step]) => step);
  assert.deepEqual(steps, ['node .project-constructor/openspec.mjs validate --changes --strict --no-interactive']);
  const validate = () => repo.node(...steps[0].split(' ').slice(1));
  assert.equal(validate().status, 0, validate().out);
  repo.write('openspec/changes/mal/proposal.md', '## Why\nx\n\n## What Changes\n- x\n');
  repo.write('openspec/changes/mal/specs/avisos/spec.md', '## ADDED Requirements\n\n### Requirement: Avisar\nSin verbo.\n');
  assert.notEqual(validate().status, 0);
});

test('en un proyecto que nació con PEOS ninguna spec cuenta como vieja', TIMEOUT, () => {
  const root = path.join(workspace, `p${count += 1}`);
  mkdirSync(root);
  const git = (...args) => launch(root, 'git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args]);
  const check = () => launch(root, process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), 'opsx-check', '--target', '.']).stdout;
  git('init', '-q', '-b', 'main');
  assert.equal(launch(root, process.execPath, [path.join(packageRoot, 'bin/project-os.mjs'), 'bootstrap', '--target', '.']).status, 0);
  mkdirSync(path.join(root, 'openspec/specs/nueva'), { recursive: true });
  writeFileSync(path.join(root, 'openspec/specs/nueva/spec.md'), spec(''));
  assert.match(check(), /\[FAIL\] opsx\.spec-purpose\.nueva:/);
  git('add', '-A');
  git('commit', '-qm', 'todo junto');
  assert.match(check(), /\[FAIL\] opsx\.spec-purpose\.nueva:/);
});

test('una regla agregada al final de DECISIONES.md llega como vigente', TIMEOUT, () => {
  const repo = project({ 'package.json': '{"name":"web"}\n' });
  adopt(repo);
  const file = path.join(repo.root, 'DECISIONES.md');
  const seeded = repo.read('DECISIONES.md');
  const ask = () => [repo.peos('status').stdout, repo.node('.project-constructor/project-os.mjs', 'session-start').stdout];
  for (const text of ask()) assert.doesNotMatch(text, /Vigentes|Rechazadas/, 'los ejemplos comentados no son decisiones');
  // Un rechazo escrito a medias («Firebase») se leería al revés bajo «Vigentes».
  assert.match(seeded, /Un\srechazo se escribe entero[\s\S]*## Rechazadas\n\n<!-- - No usar Firebase: /);

  appendFileSync(file, '- La carpeta legado no se toca.\n');
  for (const text of ask()) assert.match(text, /lo rechazado:\n## Vigentes\n- La carpeta legado no se toca\.\n/);
  repo.write('DECISIONES.md', `${seeded.replace('## Rechazadas\n', '## Rechazadas\n\n- Firebase.\n')}- La carpeta legado no se toca.\n`);
  for (const text of ask()) assert.match(text, /\n## Rechazadas\n- Firebase\.\n## Vigentes\n- La carpeta legado no se toca\.\n/);
  // El orden con el que se sembró antes sigue valiendo.
  repo.write('DECISIONES.md', '# Decisiones\n\n## Vigentes\n\n- La carpeta legado no se toca.\n\n## Rechazadas\n\n- Firebase.\n');
  for (const text of ask()) assert.match(text, /\n## Vigentes\n- La carpeta legado no se toca\.\n## Rechazadas\n- Firebase\.\n/);
});

test('la orden sembrada para archivar termina sin terminal y anuncia el Purpose', TIMEOUT, () => {
  const repo = project({ 'package.json': '{"name":"web"}\n' });
  adopt(repo);
  install(repo);
  const taught = readdirSync(path.join(packageRoot, 'blueprint/core'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .flatMap((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'utf8').match(/node \S*openspec\.mjs archive .*/g) ?? []);
  assert.deepEqual([...new Set(taught)], ['node .project-constructor/openspec.mjs archive <id> --yes']);
  const [, after_] = repo.read('docs/engineering/SDD_WORKFLOW.md').split(taught[0]);
  assert.match(after_, /`openspec\/specs\/<capability>\/spec\.md`/);
  assert.match(after_, /## Purpose/);

  const change = (id, capability) => {
    repo.write(`openspec/changes/${id}/proposal.md`, '## Why\nHace falta avisar a la persona cuando algo falla, y hoy nadie lo hace.\n\n## What Changes\n- Avisa.\n');
    repo.write(`openspec/changes/${id}/tasks.md`, '- [x] 1.1 Avisar\n');
    repo.write(`openspec/changes/${id}/specs/${capability}/spec.md`, '## ADDED Requirements\n\n### Requirement: Avisar\nEl sistema SHALL avisar.\n\n#### Scenario: Falla\n- **WHEN** falla\n- **THEN** avisa\n');
    return repo.node(...taught[0].replace('<id>', id).split(' ').slice(1));
  };
  const { out, status } = change('avisar', 'avisos');
  assert.equal(status, 0, out);
  assert.equal(existsSync(path.join(repo.root, 'openspec/changes/avisar')), false);
  assert.match(repo.read('openspec/specs/avisos/spec.md'), /TBD - created by archiving/, 'por eso hay que anunciarlo');

  // Sobre una spec de antes sin Purpose, OpenSpec no archiva: la guía pide escribirlo primero.
  repo.write('openspec/specs/vieja/spec.md', spec('').replace('cobrar.\n', 'cobrar.\n\n#### Scenario: Cobra\n- **WHEN** cobra\n- **THEN** cobra\n'));
  change('tocar', 'vieja');
  assert.ok(existsSync(path.join(repo.root, 'openspec/changes/tocar')), 'no se archivó');
  assert.match(repo.read('docs/engineering/SDD_WORKFLOW.md').split(taught[0])[0], /has no `## Purpose`, write it before archiving/);
  repo.write('openspec/specs/vieja/spec.md', repo.read('openspec/specs/vieja/spec.md').replace('## Requirements', '## Purpose\nDefine qué se cobra y cuándo.\n\n## Requirements'));
  assert.equal(change('tocar', 'vieja').status, 0);
  assert.equal(existsSync(path.join(repo.root, 'openspec/changes/tocar')), false);
});
