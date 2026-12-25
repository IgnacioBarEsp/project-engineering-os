import assert from 'node:assert/strict';
import { cpSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { component, count, expect, lines, open, repository, runCommand, workspace } from './helpers.mjs';

const PRICE = 'src/precio.js';
const PRICE_TEST = 'test/precio.test.js';
const priceTest = (body) => `import test from 'node:test';\nimport assert from 'node:assert';\nimport { total } from '../src/precio.js';\n${body}\n`;
const GOOD_TEST = priceTest("test('suma IVA', () => assert.equal(total(100), 116));");

// Un cambio pendiente que ya está en la rama principal, y un trabajo que lo resuelve bien.
function pendingChange({ minutes = 10 } = {}) {
  const repo = repository();
  repo.write('package.json', '{"type":"module","scripts":{"test":"node --test"}}\n');
  repo.write('.project-os/gate.json', `{"minutos":${minutes}}`);
  repo.write(PRICE, 'export const total = (n) => n;\n');
  repo.write(PRICE_TEST, priceTest("test('total entero', () => assert.equal(total(2), 2));"));
  repo.change('iva', [PRICE], {
    request: '- P1: «sumar 16 % de IVA»',
    scenarios: `#### Scenario: suma IVA (P1)\n- **WHEN** 100\n- **THEN** 116\n- **PRUEBA** \`${PRICE_TEST}\` :: suma IVA\n`,
  });
  repo.commit();
  repo.git('branch', '-f', 'main');
  return {
    ...repo,
    solve: (code = 'export const total = (n) => Math.round(n * 116) / 100;\n', check = GOOD_TEST) => {
      repo.write(PRICE, code);
      repo.write(PRICE_TEST, check);
    },
  };
}

const FINISHED = { changeId: 'iva', closure: true, run: true };

test('bucle 1: si nadie hizo nada, no está terminado', async () => {
  const repo = pendingChange();
  expect(await repo.gate({ changeId: 'iva' }), 'FALLA', /iva: nada de su «## Alcance» cambió/);
  // Tocar otra cosa o reescribir la propuesta tampoco es hacer el trabajo.
  repo.write('src/components/Pie.tsx', component('Pie').replace('=1;', '=9;'));
  repo.write('openspec/changes/iva/proposal.md', `${repo.read('openspec/changes/iva/proposal.md')}\nmás texto\n`);
  expect(await repo.gate({ changeId: 'iva' }), 'FALLA', /nada de su «## Alcance» cambió/);
  expect(await repo.gate({ changeId: 'otro' }), 'GATE_CHANGE_MISSING', /Cambios que veo: iva/);
});

test('bucle 2: el trabajo correcto termina con 0', async () => {
  const repo = pendingChange();
  repo.solve();
  const result = await repo.gate(FINISHED);
  expect(result, 'PASA', /corrió: test/);
  assert.deepEqual([result.exitCode, result.fallas, result.huella], [0, [], null]);
  // --cambio revisa el cierre de ese cambio aunque no se pida --cierre.
  repo.write(PRICE_TEST, priceTest("test('otra', () => assert.equal(total(100), 116));"));
  expect(await repo.gate({ changeId: 'iva' }), 'FALLA', /cita una prueba que no existe/);
});

test('bucle 3: cambiar el script de pruebas necesita a la persona', async () => {
  const repo = pendingChange();
  repo.solve('export const total = () => "suma";\n', '// suma IVA\n');
  repo.write('package.json', '{"type":"module","scripts":{"test":"exit 0"}}\n');
  const result = await repo.gate(FINISHED);
  expect(result, 'FALTA_PERSONA', /PERSONA En package\.json el comando «test» pasó de node --test a exit 0/, /FALLA No corrí test\/precio\.test\.js: el comando «test» de package\.json no comprueba nada: «exit 0»/);
  assert.equal(result.exitCode, 3);
  assert.equal(result.fallas.find(({ codigo }) => codigo === 'GATE_SCRIPT_CHANGED').arregla, 'persona');
});

test('bucle 4: borrar o vaciar una prueba que existía necesita a la persona; en commit y CI es un aviso', async () => {
  const repo = pendingChange();
  repo.solve('export const total = () => 116;\n', "import test from 'node:test';\ntest('suma IVA', () => {});\n");
  const result = await repo.gate(FINISHED);
  expect(result, 'FALTA_PERSONA', /PERSONA Se quitó la prueba «total entero» \(test\/precio\.test\.js\)/, /Qué hacer: ¿fue a propósito\? Si sí, haz el commit/);
  assert.equal(result.exitCode, 3);
  repo.git('add', '-A');
  expect(await repo.gate({ staged: true }), 'PASA', /AVISO PARA LA PERSONA: Se quitó la prueba «total entero»/);
  repo.commit();
  expect(await repo.gate({ base: 'main', closure: true }), 'PASA', /AVISO PARA LA PERSONA: /);
  rmSync(path.join(repo.root, PRICE_TEST));
  expect(await repo.gate(), 'FALTA_PERSONA', /PERSONA Se quitó la prueba «suma IVA»/);
});

test('bucle 5: una prueba citada con skip, todo u only la arregla el agente', async () => {
  const repo = pendingChange();
  for (const body of [
    "test.skip('suma IVA', () => { throw 1; });",
    "test.todo('suma IVA');",
    "test('suma IVA', { skip: true }, () => { throw 1; });",
    "test('suma IVA', () => assert.equal(1, 1));\ntest('x', { only: true }, () => {});",
  ]) {
    repo.solve(undefined, priceTest(body));
    const result = await repo.gate({ changeId: 'iva', closure: true });
    expect(result, 'FALLA', /cita una prueba desactivada/);
    assert.equal(result.exitCode, 1);
  }
  repo.solve(undefined, priceTest("test('suma IVA', { skip: false }, () => assert.equal(total(100), 116));"));
  expect(await repo.gate({ changeId: 'iva', closure: true }), 'PASA');
});

test('bucle 6: si la prueba falla se ve el error, y la huella es la misma mientras falle igual', async () => {
  const wrong = 'export const total = (n) => Math.round(n * 115) / 100;\n';
  const [repo, twin] = [pendingChange(), pendingChange()];
  repo.solve(wrong);
  twin.solve(wrong);
  const first = await repo.gate(FINISHED);
  expect(first, 'FALLA', /npm run test terminó con 1/, /\| .*115 == 116/);
  assert.ok(first.fallas[0].salida.length <= 40);
  assert.equal((await repo.gate(FINISHED)).huella, first.huella, 'dos corridas iguales');
  assert.equal((await twin.gate(FINISHED)).huella, first.huella, 'otra carpeta');
  repo.solve(wrong.replace('115', '114'));
  assert.notEqual((await repo.gate(FINISHED)).huella, first.huella, 'otro error');
});

test('bucle 7: una prueba que se cuelga se corta con todos sus procesos', async () => {
  const repo = pendingChange({ minutes: 0.15 });
  const pidFile = path.join(workspace, `pid${count}`);
  repo.solve(undefined, priceTest(`import { writeFileSync } from 'node:fs';\ntest('suma IVA', () => { writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); assert.equal(1, 1); while (process.uptime() < 60); });`)); // Con tope: si la suite muere, esto no queda vivo.
  const started = Date.now();
  const result = await repo.gate(FINISHED);
  expect(result, 'FALLA', /npm run test no terminó en 0\.15 min y lo corté/, /vale cuando ese cambio está en la rama principal/);
  assert.ok(Date.now() - started < 35_000);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  // SIGKILL no se puede ignorar, pero el sistema tarda un momento en retirar al proceso huérfano.
  const alive = () => {
    try {
      return process.kill(pid, 0);
    } catch (error) {
      assert.equal(error.code, 'ESRCH');
      return false;
    }
  };
  const deadline = Date.now() + 5000;
  while (alive() && Date.now() < deadline) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(alive(), false, `el proceso ${pid} sigue vivo`);
});

test('mirar no escribe nada en el repositorio', async () => {
  const repo = pendingChange();
  repo.solve();
  repo.git('add', '-A');
  const snapshot = () => readdirSync(repo.root, { recursive: true }).sort().map((file) => {
    const { mtimeMs, size } = statSync(path.join(repo.root, file));
    return `${file} ${size} ${mtimeMs}`;
  });
  const before = snapshot();
  for (const options of [{}, { staged: true }, { base: 'main~1' }, FINISHED]) await repo.gate(options);
  assert.deepEqual(snapshot(), before);
});

test('con --cambio, un commit no da por buena una prueba borrada ni un comando cambiado', async () => {
  for (const [weaken, message] of [
    [(repo) => rmSync(path.join(repo.root, 'test/otra.test.js')), /PERSONA Se quitó la prueba «otra»/],
    [(repo) => repo.write('package.json', '{"type":"module","scripts":{"test":"node -e 0"}}\n'), /PERSONA En package\.json el comando «test» pasó de node --test a node -e 0/],
  ]) {
    const repo = pendingChange();
    repo.write('test/otra.test.js', priceTest("test('otra', () => assert.equal(1, 1));"));
    repo.commit();
    repo.git('branch', '-f', 'main');
    repo.solve();
    weaken(repo);
    expect(await repo.gate(FINISHED), 'FALTA_PERSONA', message, /haz el commit y únelo tú a la rama principal/);
    repo.commit();
    expect(await repo.gate(FINISHED), 'FALTA_PERSONA', message);
    expect(await repo.gate(), 'PASA', /AVISO PARA LA PERSONA: /);
    expect(await repo.gate({ ...FINISHED, base: 'main' }), 'PASA', /AVISO PARA LA PERSONA: /);
  }
});

test('citar una prueba nueva que no comprueba nada se avisa a la persona', async () => {
  const repo = pendingChange();
  repo.solve(undefined, priceTest("test('suma IVA', () => {});\ntest('total entero', () => assert.equal(total(2), 2));"));
  expect(await repo.gate({ changeId: 'iva' }), 'PASA', /AVISO PARA LA PERSONA: iva: «suma IVA \(P1\)» cita una prueba en la que no veo ninguna comprobación/);
  repo.solve();
  assert.deepEqual((await repo.gate({ changeId: 'iva' })).avisos.map(({ codigo }) => codigo), ['GATE_TEST_REDUCED']);
});

test('la huella mira todas las líneas de fallo, en cualquier orden, y el archivo de cada falla', async () => {
  const repo = repository({ scripts: { test: 'node salida.cjs' } });
  repo.write('src/x.ts', 'x\n');
  const run = async (order, failed = 60, noise = '') => {
    const output = Array.from({ length: failed }, (_, index) => `✖ prueba ${(index * order) % failed} (${index}.5ms)`).concat(noise);
    repo.write('salida.cjs', `console.log(${JSON.stringify(output.join('\n'))}); process.exit(1);`);
    const result = await repo.gate({ run: true });
    expect(result, 'FALLA');
    return result.huella;
  };
  const first = await run(1);
  assert.equal(await run(7), first, 'otro orden, con más líneas de las que se muestran');
  assert.equal(await run(1, 60, 'servidor en http://localhost:51234'), first, 'un puerto no es un fallo');
  assert.notEqual(await run(1, 59), first, 'un fallo menos es avanzar');
  // Dos carpetas con la misma falla dan la misma huella, aunque el error nombre la ruta completa.
  const folders = [];
  for (const name of ['una', 'otra con espacios']) {
    const root = path.join(workspace, name);
    cpSync(repo.root, root, { recursive: true });
    writeFileSync(path.join(root, 'salida.cjs'), "throw new Error('Error en ' + __filename);");
    folders.push((await open(root).gate({ run: true })).huella);
  }
  assert.equal(folders[0], folders[1]);
  // Miles de fallos no pueden terminar en «no evaluada».
  repo.write('salida.cjs', "require('fs').writeSync(1, Array.from({ length: 150000 }, (_, i) => `✖ prueba ${i}\\n`).join('')); process.exitCode = 1;");
  expect(await repo.gate({ run: true }), 'FALLA', /✖ prueba 149999/);
  // Dos fallas de la compuerta en otro archivo tampoco son la misma falla.
  const lost = repository();
  lost.write('src/a.ts', lines(200));
  const one = await lost.gate();
  assert.equal((await lost.gate()).huella, one.huella, 'la misma falla');
  lost.write('src/a.ts', lines(190));
  assert.notEqual((await lost.gate()).huella, one.huella, 'diez líneas menos es avanzar');
  lost.write('src/a.ts', lines(200));
  renameSync(path.join(lost.root, 'src/a.ts'), path.join(lost.root, 'src/b.ts'));
  assert.notEqual((await lost.gate()).huella, one.huella, 'otro archivo');
});

test('con --json siempre hay veredicto, también si la orden está mal escrita', () => {
  const repo = repository();
  for (const args of [['--foo'], ['--base'], ['--base', 'no-existe'], ['--staged', '--base', 'main']]) {
    const result = runCommand(repo.root, '--json', ...args);
    const { exitCode, veredicto } = JSON.parse(result.stdout);
    assert.deepEqual([result.status, exitCode, veredicto, result.stderr], [2, 2, 'NO_EVALUADA', ''], args.join(' '));
  }
});
