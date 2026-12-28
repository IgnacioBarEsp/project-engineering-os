import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { PACKAGE_ROOT } from '../../src/constants.mjs';
import { collectReadinessReport, runReadinessCheck } from '../../src/readiness.mjs';
import { CHANGE, expectFail, expectPass, failures, find, finished, project, PROPOSAL, SPEC } from './helpers.mjs';

const FACTS = '### Pedido\n\nUn carrito que sume.\n\n### Alcance\n\nEl carrito.\n\n### Criterios\n\nMuestra el total.\n\n### Qué no\n\nDescuentos.\n';

const METADATA = {
  change: 'carrito', costLicenseReview: { status: 'not-applicable' }, dependencies: [], exceptions: [], execution: 'versioned', manualInterventions: [],
  nonGoals: ['Descuentos.'], observableCriteria: ['Muestra el total.'], schemaVersion: '1.0.0', scope: ['El carrito.'],
};

const formerIssue = (metadata = {}) => `## Historia Original\n\nUn carrito que sume.\n\n## Enriquecida\n\nContexto.\n\n<!-- project-os-readiness:pre-propose\n${JSON.stringify({ ...METADATA, ...metadata })}\nproject-os-readiness:pre-propose -->\n`;

const github = (body, states = {}) => (command, args) => {
  assert.equal(command, 'gh');
  const number = Number(args[2]);
  return { status: 0, stdout: JSON.stringify({ body, number, state: states[number] ?? 'OPEN' }) };
};

test('un repositorio sin remoto propone con --change', async () => {
  const web = project();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  const runner = () => assert.fail('no debe llamar a ningún programa');
  expectPass(await web.propose({ change: 'carrito', runner }));

  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- P1: «un carrito que sume»', 'un carrito que sume').replace('- `src/cart`\n- `test/cart.test.js`', 'el carrito'));
  expectFail(await web.propose({ change: 'carrito', runner }), 'entry.pedido', 'entry.alcance');
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- P1:', '- P1 (descartado: ya no):').replace('- `src/cart`\n- `test/cart.test.js`', '- `**/*.js`'));
  expectFail(await web.propose({ change: 'carrito', runner }), 'entry.pedido', 'entry.alcance');
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('## Pedido', '## Pedidos').replace('## Alcance', '## Alcances'));
  expectPass(await web.propose({ change: 'carrito', runner }));
  expectFail(await web.propose({ change: 'otro', runner }), 'entry.source');
  expectFail(await web.propose({ change: '../fuera', runner }), 'readiness.arguments');
});

test('una línea de alcance que no se entiende se corrige antes de programar', async () => {
  const web = project();
  const write = (line) => web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`\n', `- \`src/cart\`\n${line}\n`));
  write('- `src/pagos`: no modificar');
  const unclear = await web.propose({ change: 'carrito' });
  expectFail(unclear, 'entry.alcance-dudoso');
  assert.match(find(unclear, 'entry.alcance-dudoso').cause, /src\/pagos/);
  assert.match(find(unclear, 'entry.alcance-dudoso').remediation, /La línea: - `src\/pagos`: no modificar\. Si no se puede tocar, escribe `- No tocar: ruta`\. .*pregunta a la persona/);
  write('- No tocar:\n- `src/pagos`');
  assert.match(find(await web.propose({ change: 'carrito' }), 'entry.alcance-dudoso').remediation, /La duda viene del título «- No tocar:»: quita ese título o usa ###/);
  write('- No tocar: `src/pagos`');
  expectPass(await web.propose({ change: 'carrito' }));
});

test('faltar uno de los cuatro datos impide proponer, y basta con los cuatro', async () => {
  const web = project();
  expectPass(await web.propose({ issue: 7, runner: github(FACTS) }));
  for (const [heading, id] of [['Pedido', 'pedido'], ['Alcance', 'alcance'], ['Criterios', 'criterios'], ['Qué no', 'que-no']]) {
    expectFail(await web.propose({ issue: 7, runner: github(FACTS.replace(`### ${heading}`, '### Otra cosa')) }), `entry.${id}`);
    const empty = FACTS.replace(new RegExp(`(### ${heading}\\n\\n).*`), '$1_No response_');
    expectFail(await web.propose({ issue: 7, runner: github(empty) }), `entry.${id}`);
  }
  // Un subtítulo no corta el dato y un comentario de la plantilla no cuenta como dato.
  expectPass(await web.propose({ issue: 7, runner: github(FACTS.replaceAll('### ', '## ').replace('El carrito.', '### Dentro\n\nEl carrito.')) }));
  expectFail(await web.propose({ issue: 7, runner: github(FACTS.replace('Descuentos.', '<!-- Qué queda fuera -->')) }), 'entry.que-no');
});

test('un issue con los 16 campos sigue sirviendo', async () => {
  const web = project();
  expectPass(await web.propose({ issue: 7, runner: github(formerIssue()) }));
  expectPass(await web.propose({ issue: 7, runner: github(formerIssue().replace('Un carrito que sume.', '## Problema\n\nFalta un total.')) }));
  const body = formerIssue({ dependencies: [5] });
  expectPass(await web.propose({ issue: 7, runner: github(body, { 5: 'CLOSED' }) }));
  expectFail(await web.propose({ issue: 7, runner: github(body) }), 'issue.dependencies');
  expectFail(await web.propose({ issue: 7, runner: github(formerIssue({ scope: ['Replace with one observable in-scope outcome.'] })) }), 'entry.placeholders');
  expectFail(await web.propose({ issue: 7, runner: github(formerIssue().replace('{', '{,')) }), 'entry.source');
  for (const broken of [{ dependencies: 5 }, { dependencies: {} }, { dependencies: ['x'] }, { scope: {} }, { nonGoals: [7] }, { manualInterventions: {} }]) {
    const report = await web.propose({ issue: 7, runner: github(formerIssue(broken)) });
    expectFail(report, 'entry.source');
    assert.match(find(report, 'entry.source').cause, new RegExp(Object.keys(broken)[0]));
  }
  for (const block of ['null', '[]', '7']) {
    expectFail(await web.propose({ issue: 7, runner: github(formerIssue().replace(/\{.*\}/, block)) }), 'entry.source');
  }
});

test('lo que una persona dejó pendiente en el issue frena la propuesta', async () => {
  const web = project();
  const pending = { id: 'cuenta-de-pagos', status: 'pending' };
  const cost = await web.propose({ issue: 7, runner: github(formerIssue({ costLicenseReview: { status: 'pending' } })) });
  expectFail(cost, 'issue.pending');
  assert.match(find(cost, 'issue.pending').cause, /costo y licencia/);
  const manual = await web.propose({ issue: 7, runner: github(formerIssue({ manualInterventions: [{ id: 'otra', status: 'approved' }, pending] })) });
  expectFail(manual, 'issue.pending');
  assert.match(find(manual, 'issue.pending').cause, /cuenta-de-pagos/);
  assert.doesNotMatch(find(manual, 'issue.pending').cause, /otra|licencia/);
});

test('los escenarios ya escritos valen como criterios', async () => {
  const web = project();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('## Criterios\n- Muestra el total.\n\n', ''));
  expectFail(await web.propose({ change: 'carrito' }), 'entry.criterios');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  expectPass(await web.propose({ change: 'carrito' }));
});

test('una clave en cualquier texto del cambio o del issue falla y no se imprime', async () => {
  const secret = `ghp_${'a1'.repeat(12)}`;
  const check = async (report, id, place) => {
    assert.ok(failures(report).includes(id), JSON.stringify(report.results, null, 1));
    assert.match(find(report, id).cause, place);
    assert.ok(!JSON.stringify(report).includes(secret));
  };
  const web = finished();
  await check(await web.propose({ issue: 7, runner: github(`${FACTS}\n### Contexto\n\nEntra con ${secret}\n`) }), 'entry.secrets', /issue #7, línea/);
  web.write(`${CHANGE}/notas/acceso.md`, `Entra con ${secret}\n`);
  await check(await web.propose({ change: 'carrito' }), 'entry.secrets', /notas\/acceso\.md, línea 1/);
  await check(await web.close(), 'change.secrets', /notas\/acceso\.md, línea 1/);
  web.remove(`${CHANGE}/notas`);
  // La compuerta repite en sus mensajes el texto de una prueba manual y el título del escenario.
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('Two products', `Two ${secret}`).replace('`test/cart.test.js` :: suma dos productos', `manual: entra con ${secret}`));
  await check(await web.close(), 'change.secrets', /spec\.md, línea 9/);
  assert.ok(!(await runReadinessCheck({ change: 'carrito', phase: 'archive', target: web.root })).output.includes(secret));
});

test('un issue cerrado o ilegible falla y sin GitHub explica la otra vía', async () => {
  const web = project();
  expectFail(await web.propose({ issue: 7, runner: github(FACTS, { 7: 'CLOSED' }) }), 'issue.state');
  expectFail(await web.propose({ issue: 7, runner: () => ({ status: 0, stdout: 'no es json' }) }), 'entry.source');
  const offline = await web.propose({ issue: 7, runner: () => ({ status: 1, stderr: 'no git remotes found' }) });
  expectFail(offline, 'entry.source');
  assert.match(find(offline, 'entry.source').cause, /no git remotes found/);
  assert.match(find(offline, 'entry.source').remediation, /--change <id>/);
});

test('distingue texto normal de plantillas sin rellenar y claves pegadas', async () => {
  const web = project();
  const propose = (text) => web.propose({ issue: 7, runner: github(FACTS.replace('Muestra el total.', () => text)) });
  for (const text of [
    'El input muestra un placeholder y `<dialog open>` se cierra con Escape.',
    'Reemplaza con un carrusel la galería de [todo el catálogo](https://example.test).',
    'password: mínimo 8 caracteres; token: se guarda en una cookie httpOnly.',
    'API_KEY=$STRIPE_KEY y token=env:SESSION_TOKEN.',
    'El rollback conserva el historial y completa la verificación en todo el sitio.',
    'Cambia TODO el menú.\nMÉTODO: pago con tarjeta.',
    'password={contrasena_1} token="<tu-token-1>" secret=process.env.SECRET_1 y token: "{token_de_prueba_1}".',
    'Conecta con postgres://ana:${DB_PASSWORD}@db.example.test, http://localhost:3000/a@b y ssh://git@example.test:22/x.',
  ]) expectPass(await propose(text));
  for (const text of ['TODO', '- TODO', 'Texto.\n\n- P1: «TODO»\n', 'TODO: escribirlo', 'Por definir: TBD', '<nombre del cambio>', '[completar]', 'sustituye aquí el valor', 'Replace with one criterion that can pass or fail.']) {
    expectFail(await propose(text), 'entry.placeholders');
  }
  for (const secret of [`ghp_${'a1'.repeat(12)}`, `Bearer ${'ab12'.repeat(6)}`, 'password=supersecreto', 'token: abc123def456', 'contraseña: abc123def456', 'postgres://ana:supersecreto@db.example.test', `\`sk-${'x9'.repeat(10)}\``]) {
    const report = await propose(`Entra con ${secret}`);
    expectFail(report, 'entry.secrets');
    assert.ok(!JSON.stringify(report).includes(secret.replaceAll('`', '').split(/[ =]/).at(-1)));
  }
});

test('las plantillas de issue piden los cuatro datos y nada más', async () => {
  const web = project();
  for (const file of ['blueprint/core/github/ISSUE_TEMPLATE/change.yml', '.github/ISSUE_TEMPLATE/change.yml']) {
    const template = readFileSync(path.join(PACKAGE_ROOT, file), 'utf8');
    const labels = [...template.matchAll(/^ {6}label: (.+?)\r?$/gm)].map((match) => match[1]);
    assert.equal(labels.length, 4, file);
    expectPass(await web.propose({ issue: 7, runner: github(labels.map((label) => `### ${label}\n\nAlgo concreto.\n`).join('\n')) }));
  }
});

test('el comando rechaza argumentos ambiguos y dice lo mismo en texto y en JSON', async () => {
  const web = project();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL + '\n## Referencias\nSin notas locales. Guía oficial de la versión instalada.\n');
  for (const options of [
    { phase: 'otra' }, { phase: 'propose' }, { change: 'carrito', issue: 7, phase: 'propose' }, { issue: 'x', phase: 'propose' },
    { change: 'carrito', phase: 'propose', runLocal: true }, { issue: 7, phase: 'archive' }, { change: 'carrito', issue: 7, phase: 'archive' },
  ]) expectFail(await collectReadinessReport({ target: web.root, ...options }), 'readiness.arguments');

  const options = { change: 'carrito', phase: 'propose', target: web.root };
  const text = await runReadinessCheck(options);
  const json = JSON.parse((await runReadinessCheck({ ...options, json: true })).output);
  assert.equal(text.exitCode, 0);
  assert.equal(json.mutationPerformed, false);
  assert.equal(text.output, `Project OS readiness · propose · PASS · PASS ${json.results.length} · FAIL 0 · WARN 0\n`);
  const wrong = await runReadinessCheck({ ...options, change: 'otro' });
  assert.equal(wrong.exitCode, 1);
  const { results } = JSON.parse((await runReadinessCheck({ ...options, change: 'otro', json: true })).output);
  for (const { id, status } of results.filter((item) => item.status !== 'PASS')) assert.ok(wrong.output.includes(`[${status}] ${id}`));
});

test('lo sembrado no exige un issue ni un plan, ni nombra comandos o papeleo que no existen', () => {
  const folder = path.join(PACKAGE_ROOT, 'blueprint/core');
  const texts = readdirSync(folder, { recursive: true }).filter((file) => /\.(?:md|ya?ml|json)$/.test(file) && !/retired|node_modules/.test(file))
    .map((file) => ({ file, text: readFileSync(path.join(folder, file), 'utf8') }));
  const { scripts } = JSON.parse(texts.find(({ file }) => file === 'package.json').text);
  const unknown = texts.flatMap(({ file, text }) => [...text.matchAll(/npm run (?:-s )?([a-z][\w:-]*)/g)].filter(([, name]) => !(name in scripts)).map(([, name]) => `${file}: ${name}`));
  assert.deepEqual(unknown, []);
  assert.deepEqual(texts.filter(({ text }) => /affected master plan|Project item, master plan|Active profile gate|issue-enrichment|attributable approval/.test(text)).map(({ file }) => file), []);
});

function requestsRetiredFile(file, text) {
  const retired = /TLDR|brownfield[- ]baseline|readiness\.json|readiness-policy|READINESS_GATES|pre-propose-readiness|assessment (?:clean|vacío)/i;
  // Solo la lista literal de rutas de migración es histórica. Los comentarios también se revisan.
  if (file === 'src/retired-targets.mjs') {
    text = text.replace(/^export const RETIRED_TARGETS = new Set\(`([^`]+)`/m, (match, list) =>
      list.trim().split(/\s+/).every((item) => /^(?:[\w.-]+\/)+[\w.-]+$|^OPENCODE\.md$/.test(item)) ? '' : match);
  }
  return retired.test(text);
}

test('el inventario histórico no oculta instrucciones vigentes', () => {
  const file = 'src/retired-targets.mjs';
  const source = readFileSync(path.join(PACKAGE_ROOT, file), 'utf8');
  const oldPath = 'docs/engineering/READINESS_GATES.md';
  assert.ok(source.includes(oldPath));
  assert.equal(requestsRetiredFile(file, source), false);
  assert.equal(requestsRetiredFile(file, source + '\n// Lee ' + oldPath), true);
  assert.equal(requestsRetiredFile(file, source.replace(oldPath, 'Lee ' + oldPath)), true);
  assert.equal(requestsRetiredFile(file, source.replace(oldPath, '${"READINESS_GATES"}')), true);
  assert.equal(requestsRetiredFile('README.md', source), true);
});

test('ningún texto vigente pide los archivos retirados', () => {
  const read = (folder) => readdirSync(path.join(PACKAGE_ROOT, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => path.relative(PACKAGE_ROOT, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  // Quedan fuera la guía para actualizar y la historia: la copia de 1.0.0, la medición de agosto y la deuda.
  const history = /^blueprint\/core\/project-os\/retired\/|^docs\/(?:COMPATIBILITY\.md|SELF_APPLICATION\.md|debt\/|presentations\/)|\/node_modules\//;
  const files = [...['blueprint', '.github', 'docs', 'src'].flatMap(read), 'AGENTS.md', 'CONTRIBUTING.md', 'README.md']
    .filter((file) => !history.test(file) && /\.(?:md|json|ya?ml|mjs)$/.test(file) && !['src/readiness.mjs', 'src/superseded-seeds.mjs'].includes(file));
  assert.deepEqual(files.filter((file) => requestsRetiredFile(file, readFileSync(path.join(PACKAGE_ROOT, file), 'utf8'))), []);
});
