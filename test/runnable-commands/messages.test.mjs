import assert from 'node:assert/strict';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { NEW, git, json, peos, project, save, snapshot, workspace, write } from '../upgrade-existing/helpers.mjs';
import { NODE, NPX, orders, paste, printed, restore } from './helpers.mjs';

const TIMEOUT = { timeout: 300_000 };
const CONFIG = '.project-constructor/config.json';
const DEBT = '.project-os/debt';
// Un nombre que el informe de deuda podría tapar por parecer una clave.
const FLOW = 'rotar-token';
const ASSESSMENT = {
  schemaVersion: 1,
  flow: FLOW,
  date: '2026-07-20',
  kind: 'feature',
  result: 'debt',
  candidates: [{
    title: 'Se pierde el último pedido', artifact: 'src/cola.js', source: 'revisión', category: 'defect', severity: 'major',
    transversal: false, critical: false, planOwner: 'product-roadmap',
    evidence: [{ type: 'repro', ref: 'pasos 1 a 3', date: '2026-07-20' }],
    verification: { method: 'reproducción', result: 'falta un pedido', date: '2026-07-20' },
  }],
};

// `says` exige que lo que sale, en los dos formatos, tenga cada orden esperada.
async function prepared() {
  const root = await project({ version: NEW });
  const policy = json(root, `${DEBT}/config.json`);
  write(root, `${DEBT}/config.json`, { ...policy, github: { ...policy.github, mode: 'off' } }); // Sin red.
  await save(root);
  return {
    root,
    says: async (args, ...expected) => {
      const { found, text } = await printed(root, args);
      for (const order of expected) assert.ok(found.includes(order), `${order}\n${text}`);
      return { found, text };
    },
  };
}

test('una operación cortada da la orden que deshace la última, igual en el texto y en --json', TIMEOUT, async () => {
  const { root, says } = await prepared();
  write(root, '.project-os/instructions.md', '# Mías\n\n- Nada de anuncios.\n');
  const edited = snapshot(root);
  const cut = await peos(root, 'sync', '--inject-failure-after', '1');
  const undo = `${NODE} rollback --transaction ${/tx-[\w-]+/.exec(cut.out)[0]}`;
  assert.ok(cut.out.includes(`\`${undo}\``), cut.out);
  for (const args of [['sync', '--check'], ['upgrade', '--check'], ['doctor'], ['rollback']]) await says(args, undo);
  // Con dos cortadas se empieza por la última.
  const [id, folder] = [undo.split(' ').at(-1), path.join(root, '.project-constructor/transactions')];
  cpSync(path.join(folder, id), path.join(folder, 'tx-0'), { recursive: true });
  write(folder, 'tx-0/journal.json', { ...json(folder, 'tx-0/journal.json'), id: 'tx-0' });
  assert.deepEqual((await says(['sync', '--check'])).found, [undo]);
  await says(['doctor'], undo);
  rmSync(path.join(folder, 'tx-0'), { recursive: true });
  await paste(root, undo, 0);
  assert.deepEqual(snapshot(root), edited);
});

test('un perfil sin decidir da las órdenes para aplicarlo y quitarlo, iguales en el texto y en --json', TIMEOUT, async () => {
  const { root, says } = await prepared();
  await says(['profile', 'enable'], `${NODE} profile enable ui`);
  await says(['profile', 'enable', 'ui'], `${NODE} doctor`);
  const { lastTransaction } = json(root, '.project-constructor/state.json');
  const choices = [`${NODE} profile disable ui`, `${NODE} profile enable ui`];
  assert.deepEqual((await says(['rollback', '--transaction', lastTransaction])).found, choices);
  for (const order of choices.toReversed()) await paste(root, order, 0);
  await restore(root);
  // Declarado a mano, sin sus archivos.
  const config = json(root, CONFIG);
  write(root, CONFIG, { ...config, activeProfiles: [...config.activeProfiles, 'ui'] });
  assert.deepEqual((await says(['sync', '--check'])).found, choices);
  await paste(root, choices[0], 0);
  assert.equal((await peos(root, 'sync', '--check')).code, 0);
});

test('deuda, compuerta, OpenSpec y hooks dan órdenes que PEOS acepta, iguales en el texto y en --json', TIMEOUT, async () => {
  const { root, says } = await prepared();
  // Una captura de deuda a medias; después, la deuda pausa el plan.
  const capture = `${NODE} debt capture --input ${DEBT}/assessments/${FLOW}.json --flow ${FLOW}`;
  write(root, `${DEBT}/assessments/${FLOW}.json`, ASSESSMENT);
  assert.deepEqual((await says(['debt', 'check'])).found, [capture]);
  await says(['doctor'], `${NODE} debt check --json`);
  await paste(root, capture, 0);
  const handoff = `${NODE} debt handoff --plan product-roadmap`;
  await says(['doctor'], handoff);
  await paste(root, handoff, 0);
  const { found, text } = await says(handoff.slice(NODE.length + 1).split(' '), `${NODE} debt check --json`, `${NODE} debt sync`);
  assert.match(text, /escribe el assessment/, 'dice qué es <archivo.json>');
  for (const order of found) await paste(root, order.replace('<archivo.json>', `${DEBT}/assessments/${FLOW}.json`).replace('<change>', FLOW));
  await restore(root);

  // El repositorio en main, sin remoto y con todo guardado.
  await says(['gate'], `${NODE} gate --base HEAD~1`);
  await paste(root, `${NODE} gate --base HEAD~1`);
  // Los comandos de OpenSpec aún no existen en este proyecto.
  await says(['opsx-check'], `${NODE} opsx-adapt`);
  await says(['opsx-adapt'], `${NODE} opsx-adapt`);

  // Sin el lanzador, que es lo que corren los hooks.
  rmSync(path.join(root, '.project-constructor/project-os.mjs'));
  const upgrade = `${NPX} upgrade --target . --apply`;
  assert.deepEqual(orders((await peos(root, 'hooks')).out), [upgrade], '`hooks` no tiene --json');
  await paste(root, upgrade, 0);
  assert.notEqual((await peos(root, 'hooks')).code, 2);
});

test('en un proyecto sin PEOS, las órdenes lo instalan con npx y conservan lo que había', TIMEOUT, async () => {
  const root = path.join(workspace, 'web mía');
  mkdirSync(root);
  write(root, 'AGENTS.md', '# Mías\n');
  write(root, 'package.json', { name: 'mi-web', private: true });
  await git(root, 'init', '-q', '-b', 'main');
  await save(root);
  const adopt = `${NPX} bootstrap --target . --adopt`;
  for (const args of [['bootstrap'], ['bootstrap', '--dry-run'], ['upgrade', '--check']]) assert.deepEqual((await printed(root, args)).found, [adopt], args.join(' '));
  assert.deepEqual((await printed(root, ['profile', 'enable', 'ui'])).found, [`${NPX} bootstrap --target .`]);
  await paste(root, adopt, 0);
  assert.equal(json(root, 'package.json').name, 'mi-web');
  assert.equal((await peos(root, 'sync', '--check')).code, 0);
});
