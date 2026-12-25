import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { clean, expect, lines, repository } from './helpers.mjs';

test('lo que un cambio abierto prohíbe rige desde que está escrito, lo actualice o no este trabajo', async () => {
  const [PROPOSAL, OLD] = ['openspec/changes/web/proposal.md', 'src/legado/a.js'];
  const asks = /PERSONA «web» dice que esto no se toca, y cambió: src\/legado\/a\.js\./;
  const start = () => {
    const repo = repository();
    repo.write(OLD, lines(10));
    repo.write('src/x.js', '1;\n');
    repo.commit();
    repo.git('branch', '-f', 'main');
    const allow = () => repo.change('web', ['src/**'], { request: '- P1: «que sume»' });
    return {
      ...repo,
      allow,
      forbid: () => { allow(); repo.write(PROPOSAL, repo.read(PROPOSAL).replace('- `src/**`\n', '- `src/**`\n- No tocar: `src/legado/**`\n')); },
      touch: (size = 11) => repo.write(OLD, lines(size)),
    };
  };
  const steps = (...acts) => { const repo = start(); acts.forEach((act) => { act(repo); repo.commit(); }); return repo; };
  const [forbid, allow, touch] = [(repo) => repo.forbid(), (repo) => repo.allow(), (repo) => repo.touch()];
  const main = (repo) => repo.git('branch', '-f', 'main');
  // Con el cambio ya en la rama principal, el trabajo que no toca su carpeta también lo respeta, aquí y trabajando en ella.
  for (const branch of ['trabajo', 'main']) {
    const repo = steps(forbid);
    main(repo);
    repo.git('checkout', '-q', branch);
    clean(await repo.gate({ changeId: null }).then((result) => ({ ...result, avisos: result.avisos.filter(({ codigo }) => codigo !== 'GATE_COMMITTED_UNSEEN') })));
    repo.touch();
    expect(await repo.gate(), 'FALTA_PERSONA', asks);
    repo.git('add', '-A');
    expect(await repo.gate({ staged: true }), 'FALTA_PERSONA', asks);
    repo.commit();
    if (branch === 'trabajo') for (const options of [{}, { base: 'main' }]) expect(await repo.gate(options), 'FALTA_PERSONA', asks);
  }
  // Tocar aquí ese otro cambio obligaría a cerrarlo: la salida es ampliarlo en la rama principal y traerla.
  const other = steps(forbid);
  main(other);
  other.touch();
  other.commit();
  expect(await other.gate({ base: 'main', closure: true }), 'FALTA_PERSONA', /Si sí, pide que en «## Alcance» de openspec\/changes\/web\/proposal\.md, en la rama principal, dejen esa línea y sumen: - `src\/legado\/a\.js`\./);
  other.git('checkout', '-q', 'main');
  other.write(PROPOSAL, other.read(PROPOSAL).replace('- No tocar', '- `src/legado/a.js`\n- No tocar'));
  other.commit();
  other.git('checkout', '-q', 'trabajo');
  other.git('merge', '-q', '--no-edit', 'main');
  expect(await other.gate({ base: 'main', closure: true }), 'PASA');
  // Lo que ya tenía commit cuando se escribió no choca; volver a tocarlo, sí.
  const before = steps(touch, forbid);
  for (const options of [{}, { base: 'main' }]) assert.doesNotMatch((await before.gate(options)).text, /no se toca/);
  before.touch(12);
  expect(await before.gate(), 'FALTA_PERSONA', asks);
  before.commit();
  for (const options of [{}, { base: 'main' }]) expect(await before.gate(options), 'FALTA_PERSONA', asks);
  // Ni lo que llega de otra rama que no lo tenía, se una aquí o se unan las dos en la principal.
  const merged = steps(forbid);
  merged.git('checkout', '-qb', 'otra', 'main');
  merged.touch();
  merged.commit();
  merged.git('checkout', '-q', 'trabajo');
  merged.git('merge', '-q', '--no-ff', 'otra', '-m', 'm');
  for (const options of [{}, { base: 'main' }]) assert.doesNotMatch((await merged.gate(options)).text, /no se toca/);
  const old = merged.git('rev-parse', 'main');
  merged.git('checkout', '-q', 'main');
  merged.git('reset', '-q', '--hard', 'trabajo');
  assert.doesNotMatch((await merged.gate({ base: old })).text, /no se toca/);
  // Lo que se cuela dentro del commit que une, sí.
  const smuggled = steps(forbid);
  smuggled.git('checkout', '-qb', 'otra', 'main');
  smuggled.write('src/x.js', '2;\n');
  smuggled.commit();
  smuggled.git('checkout', '-q', 'trabajo');
  smuggled.git('merge', '-q', '--no-ff', '--no-commit', 'otra');
  smuggled.touch();
  smuggled.commit();
  expect(await smuggled.gate({ base: 'main' }), 'FALTA_PERSONA', asks);
  // Todo en un commit, quitarla para tocar y devolverla, o archivar después: cuenta.
  const both = (repo) => { repo.forbid(); repo.touch(); };
  const archive = (repo) => { mkdirSync(path.join(repo.root, 'openspec/changes/archive')); renameSync(path.join(repo.root, 'openspec/changes/web'), path.join(repo.root, 'openspec/changes/archive/2026-12-25-web')); };
  const closed = (repo) => { repo.forbid(); archive(repo); };
  for (const acts of [[both], [forbid, allow, touch, forbid], [forbid, touch, archive], [closed, touch]]) expect(await steps(...acts).gate({ base: 'main' }), 'FALTA_PERSONA', asks);
  const hidden = steps(forbid);
  main(hidden);
  hidden.allow();
  hidden.touch();
  hidden.commit();
  hidden.forbid();
  hidden.commit();
  expect(await hidden.gate({ base: 'main' }), 'FALTA_PERSONA', asks);
});

test('quitar o aflojar un límite del alcance se nota como un pedido borrado', async () => {
  const start = (first = '- No tocar: `src/legado/**`') => {
    const repo = repository();
    repo.write('src/legado/viejo.ts', 'x\n');
    repo.commit();
    repo.git('branch', '-f', 'main');
    const limit = (text, id = 'web') => {
      repo.change(id, ['src/**']);
      repo.write(`openspec/changes/${id}/proposal.md`, repo.read(`openspec/changes/${id}/proposal.md`).replace('- `src/**`\n', `- \`src/**\`\n${text}\n`));
    };
    limit(first);
    repo.commit();
    return { ...repo, limit };
  };
  const lost = /«web» ya no prohíbe src\/legado\/\*\*\. Antes decía: - No tocar: `src\/legado\/\*\*`/;
  for (const [text, message] of [
    ['', lost], ['- No tocar: `src/legado/viejo/**`', lost], ['- No tocar: `src/legado/*.js`', lost], ['- `src/legado/**`: no tocar', lost],
    ['- No tocar: `src/legado/**`\n- `src/legado/*`', /«web» ahora permite src\/legado\/\*\. Antes/],
    ['- No tocar: `src/legado/**`\n- `src/legado/a.js`', /«web» ahora permite src\/legado\/a\.js\. Antes decía: - No tocar: `src\/legado\/\*\*`/],
  ]) {
    const repo = start();
    repo.limit(text);
    expect(await repo.gate(), 'FALTA_PERSONA', message);
    repo.commit();
    expect(await repo.gate(), 'FALTA_PERSONA', message);
    expect(await repo.gate({ base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: /, message);
    repo.limit('- No tocar: `src/legado/**`');
    repo.commit();
    clean(await repo.gate());
  }
  // Una excepción que ya estaba no es nueva.
  clean(await start('- No tocar: `src/legado/**`\n- `src/legado/nuevo/**`').gate());
  // Decirlo de otra forma, ampliarlo, archivarlo o cambiarle el nombre no lo afloja.
  for (const text of ['### Fuera\n- src/legado', '- No tocar: `src/legado/*`', '- No tocar: `src/legado/**`, `src/components`', '- No tocar: `src/legado`, `src/components`', '- Fuera: `src/leg*/**`']) {
    const repo = start();
    repo.limit(text);
    clean(await repo.gate());
  }
  for (const target of ['archive/2026-12-24-web', 'portada']) {
    const repo = start();
    mkdirSync(path.join(repo.root, 'openspec/changes/archive'), { recursive: true });
    renameSync(path.join(repo.root, 'openspec/changes/web'), path.join(repo.root, 'openspec/changes', target));
    repo.write('src/legado/a.js', 'x\n');
    const result = await repo.gate();
    expect(result, 'FALTA_PERSONA', /esto no se toca, y cambió: src\/legado\/a\.js/);
    assert.equal(result.fallas.length, 1, result.text);
  }
  // Una duda que pasa a permiso se dice, con el texto de antes, y no frena. Aclararla de otra forma no es permitir.
  const opened = /AVISO PARA LA PERSONA: «web» ahora permite src\/legado\/\*\*\. Antes decía: - `src\/legado\/\*\*`: no modificar/;
  for (const [text, message] of [['- `src/legado/**`', opened], ['', opened], ['- No tocar: `src/legado/**`'], ['- `src/legado/**`: nunca'], ['- No tocar: `src/legado`']]) {
    const repo = start('- `src/legado/**`: no modificar');
    repo.limit(text);
    for (const options of [undefined, { staged: true }, { base: 'main' }]) {
      if (options?.base) repo.commit(); else repo.git('add', '-A');
      const result = await repo.gate(options);
      assert.equal(result.fallas.length, 0, result.text);
      if (message) assert.match(result.text, message, text); else assert.doesNotMatch(result.text, /ahora permite/, text);
    }
  }
  const forgotten = start('- `src/legado/**`: no modificar');
  rmSync(path.join(forgotten.root, 'openspec/changes/web'), { recursive: true });
  const { fallas } = await forgotten.gate();
  assert.deepEqual(fallas.map(({ codigo }) => codigo), ['GATE_REQUEST_LOST'], 'solo se echa en falta el pedido');
  const removed = start();
  rmSync(path.join(removed.root, 'openspec/changes/web'), { recursive: true });
  expect(await removed.gate(), 'FALTA_PERSONA', lost);
});
