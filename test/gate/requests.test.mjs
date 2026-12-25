import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { parseProposal } from '../../src/gate.mjs';
import { clean, expect, lines, repository, SCENARIO } from './helpers.mjs';

test('un pedido que desaparece, cambia o se descarta lo decide la persona', async () => {
  const repo = repository();
  const ask = (request) => repo.change('carrito', ['src/cart/**'], { request });
  ask('- P1: «que sume»\n- P2: «que cobre el envío»');
  repo.commit();
  repo.git('branch', '-f', 'main');
  const lost = /Desapareció un pedido de «carrito»: P2: «que cobre el envío»/;
  ask('- P1: «que sume»');
  const result = await repo.gate();
  expect(result, 'FALTA_PERSONA', lost, /pide que devuelvan P2/);
  assert.equal(result.exitCode, 3);
  // Hacer commit no lo da por bueno: para eso está «descartado».
  repo.commit();
  expect(await repo.gate(), 'FALTA_PERSONA', lost);
  expect(await repo.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: Desapareció/);
  ask('- P1: «que reste»\n- P2: «que cobre el envío»');
  expect(await repo.gate(), 'FALTA_PERSONA', /Cambió un pedido de «carrito»: decía P1: «que sume» y ahora dice P1: «que reste»/);
  repo.commit();
  expect(await repo.gate(), 'FALTA_PERSONA', /Cambió un pedido de «carrito»/);
  expect(await repo.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: Cambió un pedido/);
  repo.git('branch', '-f', 'main');
  // Dar formato no cambia lo pedido, y borrar la carpeta del cambio pierde sus pedidos.
  ask('1. **P1**: que reste\n2. **P2** — que cobre el envío');
  expect(await repo.gate(), 'PASA');
  rmSync(path.join(repo.root, 'openspec/changes/carrito'), { recursive: true });
  expect(await repo.gate(), 'FALTA_PERSONA', /Desapareció un pedido de «carrito»: P1/);
});

test('un pedido se entiende con sangría, numerado, en negrita o en un párrafo, y nada se pierde en silencio', () => {
  const read = (text) => {
    const { requests, unread } = parseProposal(`## Pedido\n${text}\n\n## Alcance\n- \`src/a\`\n`);
    return [requests.map(({ dropped, id, words }) => `${id} ${words}${dropped ? ` / ${dropped}` : ''}`), unread];
  };
  for (const [text, ids, unread = []] of [
    ['- P1: «a»\n  - P2: «b»', ['P1 a', 'P2 b']],
    ['1. P1: a\n2) P2: b', ['P1 a', 'P2 b']],
    ['**P1**: a\n\n- **P2:** b', ['P1 a', 'P2 b']],
    ['P1: «a»; P2: «b»', ['P1 a', 'P2 b']],
    ['- P1: «a»\n  y también\n  - con esto', ['P1 a y también con esto']],
    ['- P1: a\n- que recuerde', ['P1 a'], ['- que recuerde']],
    ['- P1: a\n### Después\n- P2: b', ['P1 a', 'P2 b'], ['### Después']],
    ['- P1: a\n\n## Pedido nuevo\n- P2: b', ['P1 a', 'P2 b']],
    ['- ~~P1: a~~ (descartado: x)', ['P1 a / x']],
    ['- P1: «lo descartado: que vuelva»', ['P1 lo descartado que vuelva']],
  ]) assert.deepEqual(read(text), [ids, unread], text);
});

test('un pedido borrado o reescrito entre dos commits de la rama no se pierde en silencio', async () => {
  const start = (request = '- P1: «que sume»\n- P2: «que cobre el envío»') => {
    const repo = repository();
    const ask = (text, id = 'carrito') => repo.change(id, ['src/cart/**'], { request: text });
    ask(request);
    repo.commit();
    return { ...repo, ask, folder: (id) => path.join(repo.root, 'openspec/changes', id) };
  };
  const lost = /Desapareció un pedido de «carrito»: P2: «que cobre el envío»/;
  for (const [request, message] of [
    ['- P1: «que sume»', lost],
    ['- P1: «que sume»\n- P2: «que cobre algo»', /Cambió un pedido de «carrito»: decía P2: «que cobre el envío» y ahora dice P2: «que cobre algo»/],
  ]) {
    const repo = start();
    repo.ask(request);
    repo.commit();
    expect(await repo.gate(), 'FALTA_PERSONA', message);
    expect(await repo.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: /, message);
    // Vale la primera versión: devolver lo que decía lo resuelve.
    repo.ask('- P1: «que sume»\n- P2: «que cobre el envío»');
    repo.commit();
    clean(await repo.gate());
  }
  const removed = start();
  rmSync(removed.folder('carrito'), { recursive: true });
  removed.commit();
  expect(await removed.gate(), 'FALTA_PERSONA', lost, /«que sume»/);
  // La fusión que GitHub prepara para revisar un PR tiene la rama principal como primer padre.
  removed.git('checkout', '-q', '--detach', 'main');
  removed.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm');
  expect(await removed.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: Desapareció/, lost);
  // Pasarlo a otro cambio también es quitarlo de este. Descartarlo se dice aunque ya tenga commit.
  const split = start();
  split.ask('- P1: «que sume»');
  split.ask('- P1: «que cobre el envío»', 'envio');
  split.commit();
  expect(await split.gate(), 'FALTA_PERSONA', lost);
  const dropped = start('- P1: «que sume»\n- P2: «que cobre el envío» (descartado: no hace falta)');
  expect(await dropped.gate(), 'PASA', /AVISO PARA LA PERSONA: carrito: P2 descartado: no hace falta/);
  // Archivarlo, cambiarle el nombre o escribir lo que quedó en blanco no pierde nada.
  for (const [target, request] of [['archive/2026-12-24-carrito'], ['cesta'], [null, '- P1: «…»']]) {
    const repo = start(request);
    mkdirSync(repo.folder('archive'), { recursive: true });
    if (target) renameSync(repo.folder('carrito'), repo.folder(target));
    else repo.ask('- P1: «que sume»');
    repo.commit();
    clean(await repo.gate());
  }
});

test('un pedido que la persona agregó en la rama principal no se pierde en una rama atrasada', async () => {
  const repo = repository();
  repo.git('checkout', '-q', 'main');
  repo.change('carrito', ['src/cart/**']);
  repo.commit();
  repo.git('branch', '-f', 'trabajo');
  repo.change('carrito', ['src/cart/**'], { request: '- P1: «carrito que sume»\n- P2: «que cobre el envío»' });
  repo.commit();
  repo.git('checkout', '-q', 'trabajo');
  repo.write('src/cart/total.ts', lines(10));
  repo.write('test/cart.test.js', "test('suma dos productos', () => { assert.equal(1, 1); });\n");
  const loop = { changeId: 'carrito' };
  const behind = /FALLA main tiene un pedido de «carrito» que tu rama no tiene: P2: «que cobre el envío»\.\n +Qué hacer: trae main a tu rama con `git merge main`/;
  expect(await repo.gate(loop), 'FALLA', behind);
  // A quien trabaja en otra cosa no le toca.
  clean(await repo.gate());
  repo.change('carrito', ['src/cart/**'], { scenarios: `${SCENARIO}- **THEN** y nada más\n` });
  repo.commit();
  expect(await repo.gate({ base: 'main' }), 'FALLA', behind);
  repo.write('src/cart/total.ts', lines(11));
  repo.git('add', '-A');
  clean(await repo.gate({ staged: true }));
  repo.commit();
  repo.change('carrito', ['src/cart/**'], { request: '- P1: «carrito que sume»\n- P2: «que cobre el envío»' });
  const copied = await repo.gate(loop);
  expect(copied, 'FALLA', /carrito: P2 no tiene ningún escenario/);
  assert.doesNotMatch(copied.text, behind);
});

test('una rama cuyo cambio ya se unió y se archivó aparte no lo da por perdido, y una sin commits se compara', async () => {
  const repo = repository();
  repo.change('carrito', ['src/cart/**']);
  repo.commit();
  repo.git('checkout', '-q', 'main');
  repo.change('carrito', ['src/cart/**'], { folder: 'archive/2026-12-24-carrito' });
  repo.commit();
  repo.git('checkout', '-q', 'trabajo');
  repo.git('rm', '-rq', 'openspec/changes/carrito');
  repo.git('commit', '-qm', 'x');
  repo.git('merge', '-q', 'main', '-m', 'm');
  clean(await repo.gate());
  repo.git('checkout', '-q', '--orphan', 'otra');
  expect(await repo.gate(), 'PASA', /contra main/);
});
