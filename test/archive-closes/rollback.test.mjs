import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import test from 'node:test';

import { archive, bytes, CONTRACT, convert, COPIES, cut, former, LONG, peos, project, seed, upgrade } from './helpers.mjs';

const CONFIG = '.project-constructor/config.json';

/** Los archivos que no están como antes. */
const different = (web, before) => Object.entries(bytes(web, Object.keys(before))).filter(([file, text]) => text !== before[file]).map(([file]) => file);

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
