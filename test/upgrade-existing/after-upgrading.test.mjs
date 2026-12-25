import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  execute, follow, git, installed, json, launcher, NEW, OLD, peos, PEOS, PIN, PIN_TOOLS, project,
  save, snapshot, write,
} from './helpers.mjs';

test('con herramientas viejas nada sale en verde y todo dice el mismo comando', { timeout: 180_000 }, async () => {
  for (const isolated of [false, true]) {
    const root = await project({ isolated, version: NEW });
    const command = isolated ? PIN_TOOLS : PIN;
    const current = await peos(root, 'sync', '--check');
    assert.equal(current.code, 0, current.out);
    // Alguien vuelve a instalar la vieja.
    assert.equal((await execute(root, command.replace(NEW, OLD), [], { shell: true })).code, 0);
    const original = snapshot(root);
    for (const args of [['sync', '--check'], ['sync'], ['bootstrap']]) {
      const stale = await peos(root, ...args);
      assert.equal(stale.code, 2, `${args}: ${stale.out}`);
      assert.ok(stale.out.includes(`\`${command}\``), stale.out);
    }
    for (const args of [['hooks'], ['status'], ['gate', '--base', 'main']]) {
      const stale = await launcher(root, ...args);
      assert.equal(stale.code, 2, `${args}: ${stale.out}`);
      assert.ok(stale.out.includes(`PEOS ${OLD} está instalado y este proyecto usa ${NEW}; ejecuta \`${command}\`.`), stale.out);
    }
    assert.ok((await launcher(root, 'session-start')).out.includes(command));
    const commit = await launcher(root, 'gate', '--staged');
    assert.equal(commit.code, 0, 'un commit no se detiene por esto');
    assert.ok(commit.out.startsWith('AVISO Este commit no se revisó; lo hará la CI. PEOS'), commit.out);
    assert.deepEqual(snapshot(root), original);

    // Con archivos distintos manda la deriva, como siempre.
    rmSync(path.join(root, 'CLAUDE.md'));
    assert.equal((await peos(root, 'sync', '--check')).code, 1);
    await follow(root, commit, command);
    assert.equal((await peos(root, 'sync')).code, 0);
    assert.equal((await launcher(root, 'hooks')).code, 0);
  }
});

test('rollback devuelve cada byte, dice qué reinstalar y nada de eso entra en Git', { timeout: 180_000 }, async () => {
  const root = await project();
  rmSync(path.join(root, '.project-constructor/transactions/.gitignore'), { force: true });
  rmSync(path.join(root, '.project-constructor/opsx-transactions'), { force: true, recursive: true });
  write(root, '.gitignore', 'node_modules/\n');
  await save(root);
  const original = snapshot(root);
  const adopted = await peos(root, 'bootstrap', '--adopt');
  assert.equal(adopted.code, 2);
  const [, upgrade] = new RegExp(`para actualizarlo ejecuta \`npx --yes ${PEOS}@${NEW} (upgrade --target \\. --apply)\``).exec(adopted.out) ?? [];
  assert.ok(upgrade, adopted.out);
  // El .gitignore de 1.0.0 no nombra las de OpenSpec: Git las vería como archivos nuevos.
  write(root, '.project-constructor/opsx-transactions/1/journal.json', '{}');
  const applied = await peos(root, ...upgrade.split(' '));
  assert.match(applied.out, /Falta: 1\) npm ci 2\)/);
  assert.doesNotMatch((await git(root, 'status', '--porcelain', '-uall')).out, /transactions/);
  const undo = ['rollback', '--transaction', /Transacción: (\S+)/.exec(applied.out)[1]];
  const early = await peos(root, ...undo);
  assert.doesNotMatch(early.out, /Falta un paso/, 'aún está instalada la versión que vuelve');
  assert.deepEqual(snapshot(root), original);

  const repeated = await peos(root, 'upgrade', '--apply');
  assert.equal((await execute(root, 'npm ci', [], { shell: true })).code, 0);
  const reverted = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(repeated.out)[1]);
  assert.match(reverted.out, new RegExp(`Falta un paso: está instalado PEOS ${NEW} y el proyecto volvió a ${OLD}`));
  assert.deepEqual(snapshot(root), original);
  await follow(root, reverted, 'npm ci');
  assert.equal(installed(root), OLD);
  assert.deepEqual(snapshot(root), original, 'instalar tampoco cambia el lock devuelto');

  // Con la configuración rota no se sabe qué reinstalar, pero revertir funciona igual.
  const third = await peos(root, 'upgrade', '--apply');
  write(root, '.project-constructor/config.json', '{');
  assert.equal((await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(third.out)[1])).code, 0);
});

test('un recibo de CI de otro workflow avisa y no falla', { timeout: 180_000 }, async () => {
  const root = await project({ version: NEW });
  const receipt = '.project-os/evidence/ci-local.json';
  write(root, receipt, { schemaVersion: '1.0.0', configHash: 'otro', status: 'PASS' });
  const { out } = await peos(root, 'doctor', '--json');
  const execution = JSON.parse(out).results.find(({ id }) => id === 'ci.execution');
  assert.equal(execution.status, 'WARN');
  assert.ok(execution.remediation.includes(`Borra ${receipt}`), execution.remediation);
  // Un recibo viejo no guardó de qué workflow era: no se afirma lo que no se sabe.
  assert.match(execution.remediation, /no dice que sea de este workflow/);
});

test('lo que manda el lanzador no estorba a rollback', { timeout: 180_000 }, async () => {
  const root = await project();
  const original = snapshot(root);
  const applied = await peos(root, 'upgrade', '--apply');
  for (const absent of [false, true]) {
    if (absent) rmSync(path.join(root, 'node_modules'), { recursive: true });
    await follow(root, await launcher(root, 'hooks'), 'npm ci');
  }
  const reverted = await peos(root, 'rollback', '--transaction', /Transacción: (\S+)/.exec(applied.out)[1]);
  assert.equal(reverted.code, 0, reverted.out);
  assert.deepEqual(snapshot(root), original);
});

test('un comando más viejo que el proyecto no lo baja de versión', { timeout: 180_000 }, async () => {
  const root = await project({ version: NEW });
  const [STATE, NEWER] = ['.project-constructor/state.json', '9.9.9'];
  const [state, own] = [json(root, STATE), json(root, 'package.json')];
  const cases = {
    declarada: () => write(root, 'package.json', { ...own, devDependencies: { ...own.devDependencies, [PEOS]: `^${NEWER}` } }),
    instalada: () => write(root, `node_modules/${PEOS}/package.json`, { name: PEOS, version: NEWER }),
    registrada: () => write(root, STATE, { ...state, packageVersion: NEWER }),
  };
  for (const [name, prepare] of Object.entries(cases)) {
    write(root, 'package.json', own);
    prepare();
    const original = snapshot(root);
    for (const args of [['upgrade', '--check'], ['upgrade', '--apply'], ['sync', '--check'], ['sync'], ['bootstrap', '--adopt'], ['bootstrap', '--adopt', '--dry-run']]) {
      const [command, ...flags] = args;
      const stopped = await peos(root, ...args);
      assert.equal(stopped.code, 2, `${name} ${args}: ${stopped.out}`);
      assert.ok(stopped.out.includes(`\`npx --yes ${PEOS}@${NEWER} ${[command, '--target .', ...flags].join(' ')}\`. No se escribió nada.`), stopped.out);
    }
    assert.deepEqual(snapshot(root), original);
  }
  // Si lo viejo es lo instalado, primero hay que instalar la que toca.
  write(root, `node_modules/${PEOS}/package.json`, { name: PEOS, version: NEW });
  assert.ok((await peos(root, 'upgrade', '--apply')).out.includes(`\`npm install -D -E ${PEOS}@${NEWER}\` y repite`));
});
