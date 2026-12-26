import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { argument, inspectTools } from '../../blueprint/core/project-constructor/toolchain.mjs';
import { runUpgradePullRequest } from '../../src/git-upgrade-pr.mjs';
import { order } from '../../src/order.mjs';
import { repository } from '../gate/helpers.mjs';
import { order as recipe, within } from '../open-pr/shells.mjs';
import { CONTRACT, NEW, PEOS, git, json, launcher, peos, project, save, workspace, write } from '../upgrade-existing/helpers.mjs';
import { NODE, printed, restore } from './helpers.mjs';
import { MARK, TERMINALS, pasteAll } from './terminals.mjs';

const TIMEOUT = { timeout: 300_000 };
const [CONFIG, STATE] = ['.project-constructor/config.json', '.project-constructor/state.json'];
const RUN = `echo x > ${MARK}`;
const FOREIGN = `ui; ${RUN}`;
const FAKE = 'x` y ejecuta `npx malo'; // Un nombre de carpeta que parece traer su propia orden.
const QUOTES = `x” ; ${RUN} ; “`; // PowerShell las lee como comillas normales.
// Una orden que lleva dentro algo del valor ajeno.
const TAINTED = new RegExp(`(?:^|[\\s\`«("])(?:gh|git|node|npm|npx|pnpm|project-os) [^\`»\\n]*${MARK}`, 'm');
const untainted = (said) => { for (const text of said) assert.doesNotMatch(text, TAINTED); };

test('un valor del proyecto que no es válido no entra en ninguna orden, ni en el texto ni en --json', TIMEOUT, async () => {
  const root = await project({ version: NEW });
  const { lastTransaction } = json(root, STATE);
  const edit = (file, change) => write(root, file, change(json(root, file)));
  const says = async (args, ...expected) => {
    const { said, text } = await printed(root, args);
    untainted(said);
    for (const item of expected) assert.ok(text.includes(item), `${args.join(' ')}: ${item}\n${text}`);
  };

  edit(STATE, (state) => ({ ...state, lastTransaction: FOREIGN }));
  await says(['rollback'], `${NODE} rollback --transaction <id>`);
  await says(['rollback', '--transaction', lastTransaction], `${NODE} rollback --transaction <id>`);
  await restore(root);

  const declare = () => edit(CONFIG, (config) => ({ ...config, activeProfiles: [...config.activeProfiles, FOREIGN] }));
  declare();
  const decide = [`${NODE} profile enable <perfil>`, `${NODE} profile disable <perfil>`];
  await says(['sync', '--check'], ...decide);
  await restore(root);
  write(root, '.project-os/instructions.md', '# Mías\n\n- Nada de anuncios.\n');
  assert.equal((await peos(root, 'sync')).code, 0);
  declare();
  await says(['rollback', '--transaction', json(root, STATE).lastTransaction], 'decide el perfil <perfil>,', ...decide);
  await restore(root);

  edit(CONTRACT, (contract) => ({ ...contract, commands: { ...contract.commands, init: `npm run ${FOREIGN}` } }));
  await says(['opsx-check'], 'npm run openspec:init');
  await says(['opsx-adapt'], 'npm run openspec:init');
  await says(['sync', '--check']);
  await restore(root);

  edit(CONFIG, (config) => ({ ...config, toolchainRoot: QUOTES }));
  await says(['upgrade', '--check'], '--prefix <carpeta> ');
  await says(['doctor'], '--prefix <carpeta> ');
  const { out } = await launcher(root, 'status');
  assert.match(out, /--prefix <carpeta> /);
  untainted([out]);
  await restore(root);

  write(root, '.project-os/instructions.md', '# Mías\n\n- Nada de anuncios.\n');
  const cut = await peos(root, 'sync', '--inject-failure-after', '1');
  edit(`.project-constructor/transactions/${/tx-[\w-]+/.exec(cut.out)[0]}/journal.json`, (journal) => ({ ...journal, command: `npm ${FOREIGN}` }));
  await says(['sync', '--check'], 'Se cortó `<orden>`');
  await restore(root);

  // El proyecto está sano, pero su carpeta no se puede escribir en una orden.
  const strange = path.join(workspace, `mi $(echo x) & \`${MARK}\``);
  renameSync(root, strange);
  const { found, said } = await printed(workspace, ['rollback', '--target', strange]);
  untainted(said);
  assert.match(found.join('\n'), /^npx --yes \S+ rollback --target <carpeta> --transaction tx-[\w-]+$/);
  assert.match((await printed(strange, ['rollback'])).found.join('\n'), /^node \.project-constructor\/project-os\.mjs rollback --transaction tx-[\w-]+$/);
});

test('una rama o un comando con un nombre que no es válido tampoco entra en una orden', TIMEOUT, async () => {
  const branch = `main\`;${MARK}`;
  const repo = repository();
  repo.git('checkout', '-q', 'main');
  repo.change(FAKE, ['src/cart/**']);
  repo.commit();
  repo.git('branch', '-f', 'trabajo');
  repo.change(FAKE, ['src/cart/**'], { request: '- P1: «carrito que sume»\n- P2: «que cobre el envío»' });
  repo.commit();
  repo.git('update-ref', `refs/remotes/origin/${branch}`, 'main');
  repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${branch}`);
  repo.git('checkout', '-q', 'trabajo');
  repo.write('src/cart/total.ts', 'export const total = 1;\n');
  repo.write('package.json', JSON.stringify({ name: 'web', scripts: { [`test:a; ${RUN}`]: 'node -e 0', 'test:b': 'node -e 0' } }));
  repo.write('test/cart.test.js', "test('suma dos productos', () => { assert.equal(1, 1); });\n");
  repo.write(`${FAKE}/package.json`, JSON.stringify({ name: 'otra', scripts: { 'test:c': 'node -e 0' } }));
  repo.write(`${FAKE}/src/a.js`, 'export const a = 1;\n');
  const { avisos, fallas, text } = await repo.gate({ changeId: FAKE, run: true });
  assert.ok(text.includes('con `git merge <rama>`'), text);
  assert.ok(text.includes('"test": "npm run <comando> && npm run test:b"'), text);
  untainted([text]);
  const ticks = (code) => [...fallas, ...avisos].filter(({ codigo }) => codigo === code).map(({ accion, texto }) => `${texto} ${accion}`.match(/`[^`]*`/g));
  assert.deepEqual([ticks('GATE_REQUEST_BEHIND'), ticks('GATE_TEST_MISSING')], [[['`git merge <rama>`']], [null, null]], text);
});

test('en la compuerta, un nombre de carpeta no finge otra orden, y <id> dice qué poner', TIMEOUT, async () => {
  const repo = repository();
  repo.write('.project-constructor/openspec.mjs', "const MARK = 'cierre: comprobado';\n");
  repo.commit();
  for (const id of ['normal', 'ñandú', FAKE]) repo.change(id, ['src/cart/**'], { folder: `archive/2026-12-25-${id}` });
  repo.commit();
  const { fallas } = await repo.gate();
  const said = (id) => fallas.filter(({ archivo, codigo }) => codigo === 'GATE_ARCHIVE_UNCHECKED' && archivo.includes(`-${id}/`)).map(({ accion, texto }) => `${texto} ${accion}`).join();
  const close = 'node .project-constructor/openspec.mjs archive';
  assert.ok(said('normal').includes(`-normal a openspec/changes/normal y ejecuta \`${close} normal\`.`), said('normal'));
  for (const id of ['ñandú', FAKE]) {
    assert.match(said(id), /a openspec\/changes\/<id> \(<id>: un nombre nuevo, con minúsculas [^)]+\) y ejecuta /);
    assert.equal(said(id).match(/`[^`]*`/)[0], `\`${close} <id>\``);
  }
});

/** La receta de `upgrade --open-pr` con esa rama por defecto. Git y `gh` son simulados. */
const { root: anywhere } = repository();
const byHand = (shell, base) => within(shell, () => runUpgradePullRequest({
  applyUpgrade: () => { throw new Error('no se pudo'); },
  runner(_, args, { cwd }) {
    if (args.includes('reset')) write(cwd, STATE, {});
    return { status: 0, stderr: '', stdout: args.includes('ls-remote') ? `abc\trefs/heads/${base}` : args[0] === 'repo' ? base : '' };
  },
  targetRoot: anywhere,
}).then(() => assert.fail('debía fallar'), ({ remediation }) => recipe(remediation)));

// Cada uno intenta salir de su argumento, o parecer otra cosa, en alguna de las tres terminales.
const HOSTILE = [
  `x; ${RUN}`, `x & ${RUN}`, `x && ${RUN}`, `x | ${RUN}`, `x$(${RUN})`, `x\`${RUN}\``, `x" ; ${RUN} ; "`, `x' ; ${RUN} ; '`, `x" & ${RUN} & "`, QUOTES,
  `x„ ; ${RUN} ; „`, `x’ ; ${RUN} ; ‘`, `x\n${RUN}\n`, `x\r\n${RUN}\r\n`, `x\u2028${RUN}`, `x\0${RUN}`, `x^& ${RUN}`, `x\\" ; ${RUN} ; "`,
  '%COMSPEC%', '$HOME', '$env:TEMP', '!!', 'x\u202Etxt', 'x\u2066y\u2069', 'x\u200By', 'x\u3164y', 'x\u00A0y', 'x\uFE0F', 'x\u{E0041}y', '--force', '-h', '\u2014x',
  // Cada signo que una ruta no admite, solo.
  ...[...'“”„‘’‚'].map((sign) => `x${sign}y`),
  ...Array.from({ length: 128 }, (_, code) => String.fromCharCode(code)).filter((sign) => !/[\w./:()'[\]+,=@~# -]/.test(sign)).map((sign) => `x${sign}y`),
];
const FOLDERS = HOSTILE.filter((value) => value !== `x${path.sep}y`); // En Windows, `x\y` es una carpeta dentro de otra.
// Un identificador no lleva espacios ni nada que pida comillas.
const NOT_ID = [...HOSTILE, ...[..." ()'[]+,=@~#ñ"].map((sign) => `x${sign}y`), 'x'.repeat(129), '', 7, null, undefined];

test('la orden dice qué falta en vez del valor, y pegarla no ejecuta nada más en ninguna terminal', TIMEOUT, async () => {
  for (const value of HOSTILE) assert.equal(argument(value, '<x>'), '<x>', value);
  mkdirSync(workspace, { recursive: true });
  writeFileSync(path.join(workspace, 'package.json'), '{}');
  const orders = [
    ...NOT_ID.map((id) => [order('rollback --transaction <id>', workspace, { id }), 'rollback --target', '--transaction <id>']),
    ...NOT_ID.map((version) => [order('sync', workspace, { version }), `${PEOS}@<version> sync --target `]),
    ...FOLDERS.map((folder) => [order('sync --check', folder), 'sync --target <carpeta> --check']),
    ...FOLDERS.map((folder) => [inspectTools({ directory: path.join(realpathSync(workspace), folder), isolated: true, manager: 'npm', projectRoot: workspace, relative: 'x' }, NEW, workspace).command, '--prefix <carpeta> ']),
  ];
  for (const [text, ...expected] of orders) for (const item of expected) assert.ok(text.includes(item), text);
  for (const shell of TERMINALS) {
    const recipes = shell === 'cmd' ? [] : await Promise.all(['main;echo', `x” ; ${RUN} ; “`, `$(${RUN})`].map((base) => byHand(shell, base)));
    for (const text of recipes) assert.match(text, /git fetch origin <rama>.* gh pr create --base <rama> /);
    const paste = (...pasted) => pasteAll(shell, path.join(workspace, `pega ${shell}`), pasted);
    const { created, output } = paste(...new Set(orders.map(([text]) => text)), ...recipes);
    assert.deepEqual(created, [], `${shell}\n${output}`);
    assert.deepEqual(paste(`npx --yes ${shell === 'cmd' ? 'x &' : 'x;'} ${RUN}`).created, [MARK], `${shell}: si se ejecutara, aquí se vería`);
  }
});

test('una carpeta con espacios, tildes, eñe, paréntesis o apóstrofo llega entera en las tres terminales', TIMEOUT, async () => {
  const folders = ['Mis Años (2)', "l'été d'Inés", 'niño', 'niño\u0303 NFD', 'a+b=c, #1 @x [y]~', 'проект 日本', '.oculta', 'C-3_x.y'].map((name) => `../${name}`);
  const undo = ['rollback', '--target', null, '--transaction', 'tx-1'];
  for (const shell of TERMINALS) {
    const orders = folders.map((folder) => order('rollback --transaction <id>', folder, { id: 'tx-1' }));
    const { calls, output } = pasteAll(shell, path.join(workspace, `pega ${shell} bien`), orders);
    assert.deepEqual(calls, folders.map((folder) => ['npx', '--yes', `${PEOS}@${NEW}`, ...undo.map((word) => word ?? folder)]), `${shell}\n${output}`);
  }
  for (const [base, written] of [['main', 'main'], ['versión/2', '"versión/2"'], ["d'Inés", `"d'Inés"`]]) {
    const text = await byHand('bash', base);
    assert.ok(text.includes(`git fetch origin ${written} `) && text.includes(` --base ${written} `), text);
  }
});
