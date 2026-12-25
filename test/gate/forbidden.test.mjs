import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { clean, expect, lines, repository } from './helpers.mjs';

test('tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover', async () => {
  const line = '- No tocar: `src/legado/**`';
  const loop = { changeId: 'web' };
  const start = () => {
    const repo = repository();
    repo.write('src/legado/viejo.ts', lines(10));
    repo.write('src/legado/otro.ts', lines(10, 'otra'));
    repo.commit();
    repo.git('branch', '-f', 'main');
    const limit = (text) => repo.change('web', ['src/**', 'test/**'].concat(text), { request: '- P1: «que sume»' });
    const write = (text) => { limit([]); repo.write(PROPOSAL_FILE, repo.read(PROPOSAL_FILE).replace('- `test/**`\n', `- \`test/**\`\n${text}\n`)); };
    write(line);
    repo.write('src/total.ts', lines(5));
    repo.write('test/cart.test.js', "test('suma dos productos', () => { assert.equal(1, 1); });\n");
    return { ...repo, limit: write };
  };
  const PROPOSAL_FILE = 'openspec/changes/web/proposal.md';
  // El trabajo normal no gana ni un aviso.
  const normal = start();
  clean(await normal.gate(loop));
  normal.commit();
  clean(await normal.gate(loop));
  for (const [act, names] of [
    [(repo) => repo.write('src/legado/pagina.js', 'x\n'), 'src/legado/pagina\\.js'],
    [(repo) => repo.write('src/legado/viejo.ts', lines(11)), 'src/legado/viejo\\.ts'],
    [(repo) => rmSync(path.join(repo.root, 'src/legado/viejo.ts')), 'src/legado/viejo\\.ts'],
    [(repo) => repo.git('mv', 'src/legado/viejo.ts', 'src/nuevo.ts'), 'src/legado/viejo\\.ts'],
    [(repo) => repo.git('mv', 'src/components/Pie.tsx', 'src/legado/Pie.tsx'), 'src/legado/Pie\\.tsx'],
  ]) {
    const repo = start();
    act(repo);
    const text = `«web» dice que esto no se toca, y cambió: ${names}\\. La línea: - No tocar: \`src/legado/\\*\\*\``;
    const asks = new RegExp(`PERSONA ${text}\\n +Qué hacer: ¿lo pediste tú\\? Si no, pide que lo devuelvan\\. Si sí, pide que en «## Alcance» de openspec/changes/web/proposal\\.md dejen esa línea y sumen: - \`${names}\`\\.\\n`);
    expect(await repo.gate(), 'FALTA_PERSONA', asks);
    expect(await repo.gate(loop), 'FALTA_PERSONA', asks);
    repo.git('add', '-A');
    expect(await repo.gate({ staged: true }), 'FALTA_PERSONA', asks);
    repo.commit();
    // Un commit no quita la contradicción: el alcance lo sigue prohibiendo.
    for (const options of [undefined, loop, { base: 'main' }, { base: 'main', closure: true }]) expect(await repo.gate(options), 'FALTA_PERSONA', asks);
    // Con el sí de la persona, seguir el mensaje al pie pasa, conserva el límite y queda a la vista. Quitar la línea también se ve.
    const [, added] = (await repo.gate({ base: 'main' })).text.match(/y sumen: (- `[^`]+`)\./);
    repo.limit(`${line}\n${added}`);
    repo.git('add', '-A');
    const wider = new RegExp(`AVISO PARA LA PERSONA: «web» ahora permite ${names}\\. Antes decía: - No tocar: \`src/legado/`);
    expect(await repo.gate({ staged: true }), 'PASA', wider);
    repo.commit();
    expect(await repo.gate({ base: 'main', closure: true }), 'PASA', wider);
    repo.write('src/legado/otro.ts', lines(11));
    expect(await repo.gate(), 'FALTA_PERSONA', /no se toca, y cambió: src\/legado\/otro\.ts\./);
    repo.git('checkout', '-q', 'src/legado/otro.ts');
    repo.limit('');
    repo.git('add', '-A');
    expect(await repo.gate({ staged: true }), 'PASA', /AVISO PARA LA PERSONA: «web» ya no prohíbe src\/legado\/\*\*\. Antes decía: - No tocar: `src\/legado\/\*\*`/);
    repo.commit();
    expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /AVISO PARA LA PERSONA: «web» ya no prohíbe src\/legado\/\*\*/);
  }
  // Un commit que no toca lo prohibido no carga con lo de antes: eso lo frena la CI.
  const later = start();
  later.write('src/legado/viejo.ts', lines(11));
  later.commit();
  later.write('src/total.ts', lines(6));
  later.git('add', '-A');
  clean(await later.gate({ staged: true }));
  expect(await later.gate({ base: 'main' }), 'FALTA_PERSONA', /cambió: src\/legado\/viejo\.ts/);
  // Lo que no puede vigilar lo dice: una ruta que no existe o que Git ignora. Instalar dependencias no es tocarla.
  const blind = start();
  blind.limit('- No tocar: `node_modules/**`, `.env`, `viejo.ts`, `./viejo.ts`, `src/legado/**`');
  blind.write('.git/info/exclude', '.env\n');
  blind.write('.env', 'CLAVE=1\n');
  blind.write('node_modules/zod/index.js', 'x\n');
  const unseen = await blind.gate(loop);
  expect(unseen, 'PASA', /web: prohíbes node_modules\/\*\*, pero Git lo ignora/, /web: prohíbes \.env, pero Git lo ignora/, /web: prohíbes viejo\.ts, pero ningún archivo coincide/);
  assert.equal(unseen.avisos.length, 3, unseen.text);
  const away = start();
  away.limit('- No tocar: `../fuera/**`, `src/nuevo/**`');
  away.write('src/nuevo/a.ts', lines(5));
  const far = await away.gate();
  expect(far, 'FALTA_PERSONA', /web: prohíbes \.\.\/fuera\/\*\*, pero ningún archivo coincide/);
  assert.equal(far.avisos.length, 1, far.text);
  // El título de la lista se cita con la línea.
  const titled = start();
  titled.limit('\n### No tocar\n\n- `src/legado/**`');
  titled.write('src/legado/viejo.ts', lines(11));
  expect(await titled.gate(), 'FALTA_PERSONA', /cambió: src\/legado\/viejo\.ts\. La línea: ### No tocar › - `src\/legado\/\*\*`/);
  // Lo dudoso no cubre ni frena, y se avisa.
  const doubt = start();
  doubt.limit('- `docs/**`: no tocar');
  doubt.write('docs/guia.md', 'x\n');
  expect(await doubt.gate(loop), 'PASA', /AVISO web: no sé si permites o prohíbes docs\/\*\*\. La línea: - `docs\/\*\*`: no tocar\. Si no se puede tocar, escribe `- No tocar: ruta`\. Si se puede, quita la frase que niega\. Si no lo sabes, pregunta a la persona\./);
  // Devolverlo lo resuelve, y el commit que lo devuelve no se avisa.
  const undone = start();
  undone.write('src/legado/viejo.ts', lines(11));
  undone.commit();
  undone.write('src/legado/viejo.ts', lines(10));
  clean(await undone.gate(loop));
  undone.git('add', '-A');
  assert.doesNotMatch((await undone.gate({ staged: true })).text, /no se toca/);
  // Lo que ya tiene commit no esconde lo que se toca ahora, y muchos archivos caben en una línea.
  const many = start();
  for (let index = 0; index < 9; index += 1) many.write(`src/legado/a${index}.js`, 'x\n');
  many.commit();
  many.write('src/legado/z.js', 'x\n');
  const { fallas } = await many.gate();
  assert.deepEqual(fallas.map(({ archivo, codigo }) => [archivo, codigo]), [['src/legado/z.js', 'GATE_FORBIDDEN']]);
  assert.match(fallas[0].texto, /cambió: src\/legado\/z\.js, .* y 4 más\. La línea/);

  // Gana la ruta más específica, y en un empate la prohibición.
  const inner = start();
  inner.limit(`${line}\n- \`src/legado/nuevo/**\``);
  inner.write('src/legado/nuevo/x.js', 'x\n');
  clean(await inner.gate(loop));
  inner.limit(`- \`src/legado\`\n${line}`);
  expect(await inner.gate(loop), 'FALTA_PERSONA', /src\/legado\/nuevo\/x\.js/);
  inner.limit('- No tocar: `src/**/*.js`, `**/*.md`');
  expect(await inner.gate(loop), 'FALTA_PERSONA', /src\/legado\/nuevo\/x\.js/);
  assert.doesNotMatch((await inner.gate(loop)).text, /cambió: [^«]*proposal\.md/, 'el propio cambio siempre se puede escribir');
  // Otro cambio que ya la pedía en la rama principal no frena, pero se dice. Uno inventado aquí no la abre.
  for (const [asked, status] of [['src/legado/**', 'PASA'], ['src/legado/otro.ts', 'FALTA_PERSONA'], ['src/pie/**', 'FALTA_PERSONA']]) {
    const other = start();
    const declare = (scope) => other.change('legado', scope, { request: '- P1: «arregla lo viejo»' });
    declare([asked]);
    other.commit();
    other.git('branch', '-f', 'main');
    declare(['src/legado/**']);
    other.write('openspec/changes/legado/tasks.md', '- [x] 1.1 a\n');
    other.write('openspec/changes/web/tasks.md', '- [x] 1.1 a\n');
    other.write('src/legado/otro.ts', lines(11));
    other.write('src/legado/viejo.ts', lines(11));
    expect(await other.gate(), status, /PERSONA:? «web» dice que esto no se toca, y cambió: src\/legado\/otro\.ts, src\/legado\/viejo\.ts/);
  }
  // Ni él mismo: si permite y prohíbe la misma ruta, gana la prohibición.
  const tie = start();
  tie.limit('- `src/legado/**`\n- No tocar: `src/legado/**`');
  tie.commit();
  tie.git('branch', '-f', 'main');
  tie.write('openspec/changes/web/tasks.md', '- [x] 1.1 a\n');
  tie.write('src/legado/viejo.ts', lines(11));
  expect(await tie.gate(), 'FALTA_PERSONA', /«web» dice que esto no se toca/);
  const invented = start();
  invented.change('legado', ['src/legado/**'], { request: '- P1: «arregla lo viejo»' });
  invented.write('src/legado/viejo.ts', lines(11));
  expect(await invented.gate(), 'FALTA_PERSONA', /«web» dice que esto no se toca/);
  // Si lo prohibido es justo ese archivo, sumarlo no lo abriría: hay que quitar la línea.
  const exact = start();
  exact.limit('- No tocar: `src/legado/viejo.ts`');
  exact.write('src/legado/viejo.ts', lines(11));
  expect(await exact.gate(), 'FALTA_PERSONA', /Si sí, pide que en «## Alcance» de openspec\/changes\/web\/proposal\.md quiten esa línea\./);
});
