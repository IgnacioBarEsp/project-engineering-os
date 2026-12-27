import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { undoOpsxAdapt } from '../src/opsx-adapt.mjs';
import { readOpsxJournal } from '../src/opsx-check.mjs';
import { assertNoSymlinkEscape, resolveInside } from '../src/paths.mjs';
import { findIncompleteTransaction } from '../src/transaction.mjs';

const CLI = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const TIMEOUT = { timeout: 300_000 };
const RECORDS = '.project-constructor/transactions';
const OPSX = '.project-constructor/opsx-transactions';
const HOOK = '.git/hooks/post-checkout';
const TEXT = 'hola\n';
const sha = (text) => createHash('sha256').update(text).digest('hex');

// Un proyecto y, al lado, una carpeta que no es suya. Los enlaces se quitan antes de borrar nada.
function project(t) {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'project-os records-')));
  const [root, outside, links] = [path.join(base, 'web'), path.join(base, 'fuera'), []];
  t.after(() => {
    links.filter((link) => existsSync(link)).forEach((link) => unlinkSync(link));
    rmSync(base, { force: true, maxRetries: 3, recursive: true });
  });
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text));
  };
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'ajeno.txt'), TEXT);
  write('package.json', '{ "name": "web" }\n');
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore', windowsHide: true });
  git('init', '-q');
  return {
    cli: (...args) => {
      const { status, stderr, stdout } = spawnSync(process.execPath, [CLI, ...args, '--target', root], { encoding: 'utf8', windowsHide: true });
      return { out: stdout + stderr, status };
    },
    git,
    link: (name, to) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      symlinkSync(to, path.join(root, name), 'junction');
      links.push(path.join(root, name));
    },
    outside,
    root,
    // Todo lo que un registro ajeno no puede tocar.
    protected: () => [path.join(root, '.git/hooks'), path.join(root, '.git/refs'), outside].map((folder) => readdirSync(folder, { recursive: true }).sort()),
    // Un registro cortado. Sin más, devolvería un archivo que la orden había borrado.
    record: (operation, extra = {}, id = 'tx-a') => {
      write(`${RECORDS}/${id}/backups/a.bak`, TEXT);
      write(`${RECORDS}/${id}/journal.json`, {
        command: 'bootstrap', createdDirectories: [], id, journalFormatVersion: 1, status: 'failed',
        operations: [{ afterHash: null, backup: `${RECORDS}/${id}/backups/a.bak`, beforeHash: sha(TEXT), operation: 'delete', status: 'applied', ...operation }],
        state: { afterHash: null, backup: null, beforeHash: null, status: 'not-required' }, ...extra,
      });
    },
    write,
  };
}

const RESTORES = { target: 'a.txt' };
const windows = process.platform === 'win32';
// En Windows, `C:.git` es «.git en la unidad C»: dicho así, una ruta rara acaba en la carpeta de siempre.
const byDrive = (root, file) => { const drive = path.parse(root).root.slice(0, 2); return `a/${drive}../${drive}${file}`; };
const UNSAFE = {
  '.git': (web) => web.record({ target: HOOK }),
  'la copia, en .git': (web) => web.record({ ...RESTORES, backup: '.git/HEAD' }),
  'la copia del registro, en .git': (web) => web.record(RESTORES, { state: { afterHash: null, backup: '.git/HEAD', beforeHash: null, status: 'not-required' } }),
  'una carpeta creada, en .git': (web) => web.record(RESTORES, { createdDirectories: ['.git/refs/tags'] }),
  'un enlace hacia .git': (web) => { web.link('mis-hooks', path.join(web.root, '.git/hooks')); web.record({ target: 'mis-hooks/post-checkout' }); },
  'un enlace hacia fuera': (web) => {
    web.link('docs', web.outside);
    web.record({ afterHash: sha(TEXT), backup: null, beforeHash: null, operation: 'create', target: 'docs/ajeno.txt' });
  },
  'un enlace roto': (web) => { web.link('docs', path.join(web.outside, 'no-existe')); web.record({ target: 'docs/nuevo.txt' }); },
  'una ruta que sube': (web) => web.record({ target: '../fuera/nuevo.txt' }),
  'las copias, en un enlace hacia fuera': (web) => {
    web.record({ ...RESTORES, backup: null, beforeHash: null });
    renameSync(path.join(web.root, RECORDS, 'tx-a/backups'), path.join(web.outside, 'copias'));
    web.link(`${RECORDS}/tx-a/backups`, path.join(web.outside, 'copias'));
  },
  ...windows && {
    'una unidad dentro de la ruta, hacia .git': (web) => web.record({ target: byDrive(web.root, HOOK) }),
    'una unidad dentro de la ruta, hacia un enlace': (web) => {
      web.link('docs', web.outside);
      web.record({ afterHash: sha(TEXT), backup: null, beforeHash: null, operation: 'create', target: byDrive(web.root, 'docs/ajeno.txt') });
    },
    'una unidad dentro de una carpeta creada': (web) => web.record({ ...RESTORES, backup: null, beforeHash: null }, { createdDirectories: [byDrive(web.root, '.git/refs/tags')] }),
  },
};
test('un registro que nombra algo de fuera del proyecto o de .git no se usa ni se aconseja', TIMEOUT, async (t) => {
  for (const [name, prepare] of Object.entries(UNSAFE)) await t.test(name, async (t) => {
    const web = project(t);
    prepare(web);
    const before = web.protected();
    for (const order of [['bootstrap', '--adopt', '--dry-run'], ['rollback', '--transaction', 'tx-a']]) {
      const { out, status } = web.cli(...order);
      assert.equal(status, 2, out);
      assert.match(out, /^\[FAIL\] TRANSACTION_JOURNAL_UNSAFE: /);
      assert.doesNotMatch(out, /rollback --/);
      assert.match(out, /Mueve \.project-constructor\/transactions\/tx-a fuera de \.project-constructor\/transactions y repite/);
    }
    assert.deepEqual(web.protected(), before);
    assert.equal(existsSync(path.join(web.root, 'a.txt')), false);
    // Lo que aconseja el mensaje basta para seguir.
    renameSync(path.join(web.root, RECORDS, 'tx-a'), path.join(web.root, 'tx-a'));
    assert.equal(await findIncompleteTransaction(web.root), null);
  });
});

test('un registro que solo nombra archivos del proyecto se revierte, también a través de un enlace interno', TIMEOUT, (t) => {
  const web = project(t);
  web.write('guias/nueva.md', TEXT);
  web.link('docs', path.join(web.root, 'guias'));
  web.record({ afterHash: sha(TEXT), backup: null, beforeHash: null, operation: 'create', target: 'docs/nueva.md' });
  assert.match(web.cli('bootstrap', '--adopt', '--dry-run').out, /rollback --target .* --transaction tx-a/);
  const { out, status } = web.cli('rollback', '--transaction', 'tx-a');
  assert.equal(status, 0, out);
  assert.equal(existsSync(path.join(web.root, 'guias/nueva.md')), false);
  web.record(RESTORES, {}, 'tx-b');
  assert.equal(web.cli('rollback', '--transaction', 'tx-b').status, 0);
  assert.equal(readFileSync(path.join(web.root, 'a.txt'), 'utf8'), TEXT);
});

test('un registro terminado no detiene nada aunque hoy pase por un enlace hacia fuera, y no se deshace a través de él', TIMEOUT, (t) => {
  const web = project(t);
  rmSync(path.join(web.root, 'package.json'));
  const ok = (...args) => { const { out, status } = web.cli(...args); assert.equal(status, 0, `${args.join(' ')}\n${out}`); };
  ok('bootstrap');
  // Como lo deja una versión anterior: con una skill que esta retira.
  const [state, skill] = ['.project-constructor/state.json', '.claude/skills/project-os/SKILL.md'];
  const read = () => JSON.parse(readFileSync(path.join(web.root, state), 'utf8'));
  const { files, ...rest } = read();
  web.write(skill, TEXT);
  web.write(state, { ...rest, files: { ...files, [skill]: { ...files['AGENTS.md'], hash: sha(TEXT), id: skill } } });
  ok('upgrade', '--apply');
  const finished = read().lastTransaction;
  assert.equal(existsSync(path.join(web.root, skill)), false);
  // La persona pone ahí sus skills de siempre.
  rmSync(path.join(web.root, '.claude/skills'), { force: true, recursive: true });
  web.link('.claude/skills', web.outside);
  for (const order of [['sync', '--check'], ['upgrade', '--check'], ['bootstrap', '--dry-run'], ['profile', 'enable', 'ui']]) ok(...order);
  const { out, status } = web.cli('rollback', '--transaction', finished);
  assert.equal(status, 2, out);
  assert.match(out, /^\[FAIL\] TRANSACTION_JOURNAL_UNSAFE: /);
  assert.deepEqual(readdirSync(web.outside), ['ajeno.txt']);
});

test('un registro con datos vacíos se deshace o dice qué le falta', TIMEOUT, (t) => {
  const web = project(t);
  web.record(RESTORES, { createdDirectories: null });
  const { out, status } = web.cli('rollback', '--transaction', 'tx-a');
  assert.equal(status, 0, out);
  web.record({ target: 'b.txt' }, { state: null }, 'tx-b');
  for (const order of [['rollback', '--transaction', 'tx-b'], ['bootstrap', '--adopt', '--dry-run']]) {
    assert.match(web.cli(...order).out, /^\[FAIL\] TRANSACTION_JOURNAL_SCHEMA: [^]*mueve \.project-constructor\/transactions\/tx-b fuera/);
  }
});

test('lo que state.json nombra fuera del proyecto o en .git no se lee ni se toca, y sale del registro', TIMEOUT, (t) => {
  const web = project(t);
  web.git('add', '-A');
  web.git('commit', '-qm', 'x');
  assert.equal(web.cli('bootstrap', '--adopt').status, 0);
  const file = '.project-constructor/state.json';
  const read = () => JSON.parse(readFileSync(path.join(web.root, file), 'utf8'));
  const text = (target) => readFileSync(path.join(web.root, target), 'utf8');
  const state = read();
  const foreign = ['.git/config', '../fuera/ajeno.txt'];
  const before = foreign.map(text);
  // Con su huella de verdad: quien lo leyera lo daría por bueno.
  for (const target of foreign) state.files[target] = { ...state.files['AGENTS.md'], hash: sha(text(target)), id: target };
  if (windows) state.files['a.txt:x'] = { ...state.files['AGENTS.md'], id: 'a.txt:x' };
  const named = [...foreign, ...windows ? ['a.txt:x'] : []];
  state.files['../fuera/suyo.txt'] = { ...state.files['AGENTS.md'], id: 'suyo', owner: 'project' };
  web.write(file, state);
  const { results } = JSON.parse(web.cli('doctor', '--json').out);
  assert.deepEqual(results.find(({ id }) => id === 'harness.parity').evidence.mismatches, named.sort());
  const { out, status } = web.cli('sync');
  assert.equal(status, 0, out);
  assert.deepEqual(foreign.map(text), before);
  assert.deepEqual([...named, '../fuera/suyo.txt'].filter((target) => target in read().files), []);
  assert.equal(web.cli('sync', '--check').status, 0);
});

test('ni opsx-adapt ni rollback usan un registro de OpenSpec que nombra algo de .git', TIMEOUT, async (t) => {
  const COPY = `${OPSX}/op-a/backups/a.bak`;
  for (const [file, backup, name = () => file] of [[HOOK, COPY], ['a.txt', '.git/HEAD'], ...windows ? [[HOOK, COPY, (root) => byDrive(root, HOOK)]] : []]) {
    const web = project(t);
    const save = (status) => web.write(`${OPSX}/op-a/journal.json`, {
      command: 'opsx-adapt', id: 'op-a', lastTransaction: 'tx-a', schemaVersion: '1.0.0', status,
      operations: [{ afterHash: sha('nuevo\n'), backup, beforeHash: sha(readFileSync(path.join(web.root, backup))), status: 'applied', target: name(web.root) }],
    });
    // Con otro contenido delante, que es lo que un corte deja escrito.
    web.write(file, 'nuevo\n');
    if (backup !== '.git/HEAD') web.write(backup, TEXT);
    // Lo que hace `rollback` con los archivos de OpenSpec de esa operación, terminada o no.
    for (const status of ['completed', 'failed']) {
      save(status);
      assert.equal(await undoOpsxAdapt(web.root, 'tx-a'), null);
    }
    const { out, status } = web.cli('opsx-adapt');
    assert.notEqual(status, 0);
    assert.match(out, /^\[FAIL\] OPSX_TRANSACTION_CORRUPT: El registro op-a nombra una ruta fuera del proyecto o dentro de \.git\. No se usó\.[^]*Mueva \.project-constructor\/opsx-transactions\/op-a fuera/);
    assert.equal(readFileSync(path.join(web.root, file), 'utf8'), 'nuevo\n');
    assert.equal(JSON.parse(readFileSync(path.join(web.root, OPSX, 'op-a/journal.json'), 'utf8')).status, 'failed');
  }
  // Tampoco si el propio registro está fuera, aunque todo lo que nombre sea del proyecto.
  const web = project(t);
  web.link(`${OPSX}/op-a`, web.outside);
  web.write(`${OPSX}/op-a/journal.json`, {
    command: 'opsx-adapt', id: 'op-a', operations: [{ backup: 'copia.bak', target: 'a.txt' }], schemaVersion: '1.0.0', status: 'failed',
  });
  await assert.rejects(readOpsxJournal(web.root, 'op-a'), { code: 'OPSX_TRANSACTION_CORRUPT' });
});

test('si la carpeta de registros es un enlace hacia fuera, ninguna orden escribe a través de él', TIMEOUT, (t) => {
  for (const folder of [RECORDS, OPSX]) {
    const web = project(t);
    web.git('add', '-A');
    web.git('commit', '-qm', 'x');
    web.link(folder, web.outside);
    for (const order of [['bootstrap', '--adopt'], ['opsx-adapt']]) {
      const { out, status } = web.cli(...order);
      assert.equal(status, 2, out);
      assert.match(out, new RegExp(`^\\[FAIL\\] SYMLINK_ESCAPE: ${folder.replace('.', '\\.')} `));
    }
    assert.deepEqual(readdirSync(web.outside), ['ajeno.txt']);
  }
});

test('se reconoce .git con cualquiera de los nombres que admite el sistema, y nada más', async (t) => {
  const { root } = project(t);
  for (const name of ['.git', '.GIT', '.git.', '.git ', '.git. .', 'git~1', 'GIT~2', '.g\u200cit', ...windows ? [] : ['.git::$INDEX_ALLOCATION']]) {
    await assert.rejects(assertNoSymlinkEscape(root, `${name}/hooks/x`), { code: 'PATH_IN_GIT' }, JSON.stringify(name));
    await assert.rejects(assertNoSymlinkEscape(root, 'a', `sub/${name}`), { code: 'PATH_IN_GIT' }, JSON.stringify(name));
  }
  // En Windows ningún nombre lleva `:`: ahí separa la unidad o una parte oculta del archivo.
  for (const name of windows ? ['.git::$INDEX_ALLOCATION/x', byDrive(root, HOOK), 'a/C:b', 'a.txt:x'] : []) {
    await assert.rejects(assertNoSymlinkEscape(root, name), { code: 'PATH_INVALID' }, name);
    assert.throws(() => resolveInside(root, name), { code: 'PATH_INVALID' }, name);
  }
  await assertNoSymlinkEscape(root, '.github/x', '.gitignore', '.gitattributes', '.git-blame-ignore-revs', 'web.git/x', 'digit~1', 'git~/x', 'package.json/x');
});

// Las rutas que sembró alguna versión publicada, desde la 0.1.0, y que esta ya no trae. Salen de los manifiestos de esas versiones.
const RETIRED = `
  .claude/rules/project-os.md .codex/skills/project-os/SKILL.md .cursor/rules/project-os.mdc .opencode/project-os.md
  .opencode/skills/project-os/SKILL.md OPENCODE.md .github/instructions/project-os.instructions.md
  .github/workflows/project-constructor.yml .github/PULL_REQUEST_TEMPLATE.md .github/ISSUE_TEMPLATE/config.yml
  .github/ISSUE_TEMPLATE/discovery.yml .github/ISSUE_TEMPLATE/epic.yml .project-constructor/generated/harness-capabilities.json
  .project-constructor/manifest.json .project-constructor/schema/config.schema.json
  .project-constructor/schema/doctor-result.schema.json .project-constructor/schema/harness-capabilities.schema.json
  .project-constructor/schema/manifest.schema.json .project-constructor/schema/pre-propose-readiness.schema.json
  .project-constructor/schema/profiles.schema.json .project-constructor/schema/readiness-policy.schema.json
  .project-constructor/schema/readiness.schema.json .project-constructor/schema/state.schema.json
  .project-constructor/schema/transaction.schema.json .project-os/debt/schema/assessment.schema.json
  .project-os/debt/schema/config.schema.json .project-os/debt/schema/registry.schema.json
  docs/engineering/COMPATIBILITY_MATRIX.md docs/engineering/CONTEXT_ENGINEERING.md docs/engineering/EVIDENCE_PROFILES.md
  docs/engineering/GUIA_MANUAL_USUARIO.md docs/engineering/MANAGED_FILES_NOTICE.md docs/engineering/PROMPT_ROUTER_INICIO.md
  docs/engineering/READINESS_GATES.md docs/engineering/README.md docs/engineering/ROLLBACK.md
  docs/engineering/RUNBOOK_BOOTSTRAP.md docs/engineering/SOURCES_OF_TRUTH.md docs/engineering/TOOLS_POLICY.md
  docs/engineering/templates/pre-propose-readiness.example.json docs/engineering/templates/readiness.example.json
`.trim().split(/\s+/);
// Las reglas por ruta llevan el nombre que les puso la persona.
const RULES = ['.claude/rules/project-os-mi-api.md', '.cursor/rules/project-os-mi-api.mdc', '.github/instructions/project-os-mi-api.instructions.md'];
test('sync borra lo que PEOS sembró y retiró, y conserva cualquier otro archivo que diga el registro', TIMEOUT, (t) => {
  const web = project(t);
  web.git('add', '-A');
  web.git('commit', '-qm', 'x');
  assert.equal(web.cli('bootstrap', '--adopt').status, 0);
  const file = '.project-constructor/state.json';
  const read = () => JSON.parse(readFileSync(path.join(web.root, file), 'utf8'));
  const state = read();
  // Los que más se parecen a una regla por ruta, por el principio, por el final o por el nombre.
  const own = ['src/app.ts', 'src/editado.ts', 'OPENCODE.md.txt', 'docs/OPENCODE.md', '.claude/rules/mia.md', '.claude/rules/project-os-Otra.md',
    '.claude/rules/project-os-mia.md/nota.md', '.claude/rules/project-os-sin-final', 'docs/guias/como-instalar-en-windows.md'];
  // Más lo que esta versión trae solo a algunos proyectos.
  const manifest = JSON.parse(readFileSync(new URL('../blueprint/manifest.json', import.meta.url), 'utf8'));
  const seeded = [...RETIRED, ...RULES, ...manifest.files.filter(({ owner, target }) => owner === 'constructor' && !state.files[target]).map(({ target }) => target)];
  for (const target of [...own, ...seeded]) {
    web.write(target, TEXT);
    state.files[target] = { ...state.files['AGENTS.md'], hash: sha(target === 'src/editado.ts' ? 'antes\n' : TEXT), id: target };
  }
  web.write(file, state);
  const exist = (targets) => targets.filter((target) => existsSync(path.join(web.root, target)));
  const { out, status } = web.cli('sync');
  assert.equal(status, 0, out);
  assert.deepEqual(exist(own), own);
  assert.deepEqual(exist(seeded), []);
  assert.match(out, /\nConserva, por ser de tu proyecto [^]*\n {2}src\/: app\.ts, editado\.ts\n/);
  // Y dejan de figurar como de PEOS.
  assert.deepEqual([...own, ...seeded].filter((target) => target in read().files), []);
  assert.equal(web.cli('sync', '--check').status, 0);
});
