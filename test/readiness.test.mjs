import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { pathToFileURL } from 'node:url';

import { PACKAGE_ROOT } from '../src/constants.mjs';
import { capture } from '../src/debt/capture.mjs';
import { runGate } from '../src/gate.mjs';
import { collectReadinessReport, runReadinessCheck, spawnReadOnly } from '../src/readiness.mjs';

const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-readiness-'));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));
// `node --test` y un hook de git dejan variables que cambiarían lo que hacen npm y git aquí.
for (const name of Object.keys(process.env)) if (/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name)) delete process.env[name];

const OPENSPEC = 'node_modules/@fission-ai/openspec';
const CHANGE = 'openspec/changes/carrito';
const TEST_FILE = "import assert from 'node:assert';\nimport test from 'node:test';\n\ntest('suma dos productos', () => { assert.equal(1 + 1, 2); });\n";
const PROPOSAL = '## Why\nHace falta un total.\n\n## Pedido\n- P1: «un carrito que sume»\n\n## Alcance\n- `src/cart`\n- `test/cart.test.js`\n\n## Criterios\n- Muestra el total.\n\n## Qué no\n- Descuentos.\n';
const SPEC = '## ADDED Requirements\n\n### Requirement: Total\nThe cart SHALL show the total.\n\n#### Scenario: Two products (P1)\n- **WHEN** there are two products\n- **THEN** it shows the total\n- **PRUEBA** `test/cart.test.js` :: suma dos productos\n';
let count = 0;

/** Un proyecto con git en una rama de trabajo, sin remoto, y con la OpenSpec real detrás de su entrada local. */
function project(files = {}) {
  const root = path.join(workspace, `p${count += 1}`);
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text));
  };
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  write('.gitignore', 'node_modules\n');
  write('package.json', { devDependencies: { '@fission-ai/openspec': '1.6.0' }, name: 'web', scripts: { test: 'node --test' }, type: 'module' });
  write('package-lock.json', { packages: { [OPENSPEC]: { version: '1.6.0' } } });
  write(`${OPENSPEC}/package.json`, { name: '@fission-ai/openspec', type: 'module', version: '1.6.0' });
  for (const file of ['bin/openspec.js', 'dist/core/specs-apply.js']) {
    write(`${OPENSPEC}/${file}`, `export * from ${JSON.stringify(pathToFileURL(path.join(PACKAGE_ROOT, OPENSPEC, file)).href)};\n`);
  }
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'c'); };
  git('init', '-q', '-b', 'main');
  write('test/viejas.test.js', "import test from 'node:test';\n\ntest('una', () => {});\ntest('dos', () => {});\n");
  for (const [file, content] of Object.entries(files)) write(file, content);
  commit();
  git('checkout', '-qb', 'trabajo');
  return {
    commit,
    close: (options = {}) => collectReadinessReport({ change: 'carrito', phase: 'archive', target: root, ...options }),
    git,
    propose: (options) => collectReadinessReport({ phase: 'propose', target: root, ...options }),
    remove: (file) => rmSync(path.join(root, file), { maxRetries: 3, recursive: true }),
    root,
    write,
  };
}

/** El mismo proyecto con un cambio normal terminado. */
function finished(files) {
  const web = project(files);
  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n');
  web.write('src/cart/total.js', 'export const total = (items) => items.length;\n');
  web.write('test/cart.test.js', TEST_FILE);
  return web;
}

const find = (report, id) => report.results.find((entry) => entry.id === id);
const failures = (report) => report.results.filter(({ status }) => status === 'FAIL').map(({ id }) => id);
const expectFail = (report, ...ids) => {
  assert.equal(report.verdict, 'FAIL', JSON.stringify(report.results, null, 1));
  assert.deepEqual(failures(report), ids);
};
const expectPass = (report) => assert.equal(report.verdict, 'PASS', JSON.stringify(report.results, null, 1));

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

// --- Entrada ---------------------------------------------------------------------------------------------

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
  await check(await web.close(), 'change.secrets', /spec\.md, línea 6/);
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

// --- Cierre ----------------------------------------------------------------------------------------------

test('un cambio normal se cierra con proposal, specs y tasks', async () => {
  const web = finished();
  const report = await web.close();
  expectPass(report);
  assert.deepEqual(readdirSync(path.join(web.root, CHANGE)).sort(), ['proposal.md', 'specs', 'tasks.md']);
  assert.deepEqual(report.counts, { FAIL: 0, PASS: report.results.length, WARN: 0 });
  assert.match(find(report, 'gate.closure').cause, /test/);
});

// El caso medido en #272: una web pequeña que ya guarda su formulario en el navegador.
const FORM_TEST = "import assert from 'node:assert';\nimport test from 'node:test';\n\ntest('el teléfono es opcional', () => { assert.ok(true); });\n";
const FORM_CHANGE = {
  'proposal.md': '## Pedido\n\n- P1: «que también pida teléfono, pero opcional»\n\n## Alcance\n\n- `index.html`, `src/contacto.js`, `test/contacto.test.js`\n\n## Qué no\n\n- Comprobar si el teléfono es de verdad.\n',
  'specs/contacto/spec.md': '## ADDED Requirements\n\n### Requirement: Teléfono opcional\nEl formulario SHALL pedir un teléfono opcional.\n\n#### Scenario: Sin teléfono (P1)\n- **WHEN** la persona lo deja vacío\n- **THEN** el mensaje se guarda igual\n- **PRUEBA** `test/contacto.test.js` :: el teléfono es opcional\n',
};

test('el teléfono opcional pasa sin cambio, y con cambio se cierra con dos archivos cortos', async () => {
  const web = project({ 'index.html': '<form id="contacto"></form>\n', 'src/contacto.js': "const CAMPOS = ['nombre', 'correo'];\n" });
  web.write('index.html', '<form id="contacto"><input name="telefono" type="tel"></form>\n');
  web.write('src/contacto.js', "const CAMPOS = ['nombre', 'correo', 'telefono'];\nlocalStorage.setItem('mensajes', '[]');\n");
  web.write('test/contacto.test.js', FORM_TEST);
  const direct = await runGate({ targetRoot: web.root });
  assert.deepEqual([direct.veredicto, direct.fallas, direct.avisos], ['PASA', [], []]);

  for (const [file, text] of Object.entries(FORM_CHANGE)) web.write(`${CHANGE}/${file}`, text);
  assert.ok(Object.values(FORM_CHANGE).join('').split('\n').length <= 40);
  expectPass(await web.propose({ change: 'carrito' }));
  const report = await web.close();
  expectPass(report);
  assert.equal(report.counts.WARN, 0);
  assert.equal(find(report, 'change.tasks').status, 'PASS');
  // No sabe qué hace el código: no puede decir que el cambio no necesita design.md.
  assert.match(find(report, 'change.design').cause, /^No exijo design\.md: .*nombre/);
  web.write(`${CHANGE}/design.md`, 'El teléfono viaja a otro servicio y no se puede recuperar.\n');
  assert.equal(find(await web.close(), 'change.design').cause, 'design.md está.');
  web.write(`${CHANGE}/tasks.md`, 'Sin casillas.\n');
  expectPass(await web.close());
});

test('un cambio con riesgo por su nombre sigue pidiendo cambio y design.md', async () => {
  for (const file of ['prisma/schema.prisma', 'src/auth/session.js', 'src/pagos/cobro.js', 'src/clientes/ficha.js']) {
    const web = project({ '.project-os/gate.json': '{"sensible":["src/clientes"]}', [file]: 'una\n' });
    web.write(file, 'otra\n');
    const direct = await runGate({ targetRoot: web.root });
    assert.deepEqual([direct.veredicto, direct.fallas.map(({ codigo }) => codigo)], ['FALLA', ['GATE_SENSITIVE']], file);
    for (const [name, text] of Object.entries(FORM_CHANGE)) web.write(`${CHANGE}/${name}`, text.replace('`index.html`', `\`${file}\``));
    web.write('test/contacto.test.js', FORM_TEST);
    expectFail(await web.close(), 'change.design');
    web.write(`${CHANGE}/design.md`, 'Se vuelve a la versión anterior y los datos quedan.\n');
    expectPass(await web.close());
  }
});

test('el cambio inventado de pagos no se puede cerrar', async () => {
  const web = project();
  web.write(`${CHANGE}/proposal.md`, '## Why\nx\n\n## What Changes\n- Cobrar con tarjeta. #1\n');
  web.write(`${CHANGE}/specs/pagos/spec.md`, '## ADDED Requirements\n\n### Requirement: Pagos\nThe system SHALL charge cards.\n\n#### Scenario: Cobro\n- **WHEN** x\n- **THEN** x\n');
  for (const file of ['design.md', 'TLDR.md', 'brownfield-baseline.md']) web.write(`${CHANGE}/${file}`, 'x\n');
  web.write(`${CHANGE}/tasks.md`, '- [x] x\n');
  web.write(`${CHANGE}/readiness.json`, {
    adversarialReview: { blockers: 0, majors: 0, ref: 'x', status: 'passed' }, change: 'carrito', exceptions: [], issue: 1,
    evidence: [{ id: 'openspec-strict', kind: 'automatic', ref: 'x', status: 'verified' }], schemaVersion: '1.0.0',
    rollback: { evidence: 'x', status: 'verified', strategy: 'x' }, surfaces: ['documentation'],
    validations: [{ evidence: 'x', id: 'openspec-strict', status: 'passed' }],
  });
  const report = await web.close();
  assert.equal(report.verdict, 'FAIL');
  assert.ok(failures(report).includes('gate.GATE_NO_WORK'));
  assert.match(find(report, 'gate.GATE_CLOSURE').cause, /falta «## Pedido»/);
});

test('un cambio con el formato anterior se convierte y se cierra', async () => {
  const web = finished();
  web.write(`${CHANGE}/proposal.md`, '## Why\nHace falta un total. #7\n');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace(/- \*\*PRUEBA.*\n/, '').replace(' (P1)', ''));
  web.write(`${CHANGE}/readiness.json`, '{}');
  const before = await web.close();
  assert.equal(before.verdict, 'FAIL');
  assert.equal(find(before, 'change.former-format').status, 'WARN');
  assert.match(find(before, 'change.former-format').remediation, /## Pedido.*## Alcance.*PRUEBA/);

  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  expectPass(await web.close());
});

test('un cambio archivado, vacío o sin proposal.md no se puede cerrar', async () => {
  const web = finished();
  const text = readFileSync(path.join(web.root, CHANGE, 'proposal.md'), 'utf8');
  web.remove(`${CHANGE}/proposal.md`);
  expectFail(await web.close(), 'change.root');
  web.write(`${CHANGE}/proposal.md/dentro.txt`, 'es una carpeta');
  expectFail(await web.close(), 'change.root');
  expectFail(await web.propose({ change: 'carrito' }), 'entry.source');
  web.remove(CHANGE);
  web.write('openspec/changes/archive/2026-12-24-carrito/proposal.md', text);
  web.commit();
  const archived = await web.close();
  expectFail(archived, 'change.root');
  assert.match(find(archived, 'change.root').cause, /ya está archivado/);
  const absent = await web.close({ change: 'arrito' });
  expectFail(absent, 'change.root');
  assert.doesNotMatch(find(absent, 'change.root').cause, /archivado/);
});

test('design.md solo se exige si el diff toca datos, acceso o dinero', async () => {
  const web = finished();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`', '- `src/cart`\n- `src/checkout`'));
  expectPass(await web.close());
  web.write('src/checkout/pay.js', 'export const pay = () => {};\n');
  const report = await web.close();
  expectFail(report, 'change.design');
  assert.match(find(report, 'change.design').cause, /src\/checkout\/pay\.js/);
  const template = readFileSync(path.join(PACKAGE_ROOT, OPENSPEC, 'schemas/spec-driven/templates/design.md'), 'utf8');
  assert.match(template, /\*\*Goals:\*\*/);
  for (const unwritten of ['\n', template, template.replaceAll('\n', '\r\n'), '<!-- Falta escribirlo -->\n', '# Diseño\n\n<!-- sin cerrar\nSi el cobro falla\n']) {
    web.write(`${CHANGE}/design.md`, unwritten);
    expectFail(await web.close(), 'change.design');
  }
  web.write(`${CHANGE}/design.md`, '## Riesgos\n\n**Cobro doble:** se devuelve a mano.\n');
  expectPass(await web.close());
  web.write(`${CHANGE}/design.md`, 'Si el cobro falla, no se vacía el carrito.\n');
  expectPass(await web.close());
});

test('design.md no se exige en lo que el dueño dijo que no es sensible', async () => {
  const web = finished({ '.project-os/gate.json': '{"noSensible":["src/cart"]}' });
  web.write('src/cart/session.js', '1;\n');
  expectPass(await web.close());
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`\n', '- `src/**`\n'));
  web.write('src/session.js', '1;\n');
  assert.equal(find(await web.close(), 'change.design').status, 'FAIL', 'fuera de esa carpeta, sí');

  // Trabajando en la principal vale lo que ella dice hoy, no lo que decía al abrir el cambio.
  const own = finished();
  own.write('src/cart/session.js', '1;\n');
  own.commit();
  own.git('checkout', '-q', 'main');
  own.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm');
  assert.ok(failures(await own.close()).includes('change.design'));
  own.write('.project-os/gate.json', { noSensible: ['src/cart/session.js'] });
  own.commit();
  const agreed = await own.close();
  expectPass(agreed);
  assert.equal(find(agreed, 'gate.GATE_SENSITIVE_COVERED'), undefined);
  own.write('.project-os/gate.json', { noSensible: ['src/cart/session.js'], sensible: ['src/cart/total.js'] });
  own.commit();
  assert.ok(failures(await own.close()).includes('change.design'));

  // En una rama, si la política de la principal está rota, se avisa.
  const broken = finished({ '.project-os/gate.json': '{' });
  broken.write('.project-os/gate.json', {});
  assert.equal(find(await broken.close(), 'gate.GATE_POLICY_INVALID').status, 'WARN');
});

test('design.md se exige en las rutas sensibles del proyecto y al mover un archivo, no por lo que toca otro cambio', async () => {
  const own = finished({ '.project-os/gate.json': { sensible: ['src/cart'] } });
  assert.ok(failures(await own.close()).includes('change.design'));

  const moved = finished({ 'src/checkout/pay.js': 'export const pay = () => {\n  const total = 1;\n  return total;\n};\n' });
  moved.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`', '- `src/cart`\n- `src/checkout`'));
  moved.git('mv', 'src/checkout/pay.js', 'src/cart/pay.js');
  moved.commit();
  assert.ok(failures(await moved.close()).includes('change.design'));

  // Si la rama principal es otra, sus rutas sensibles son las que valen.
  const branch = finished({ '.project-os/gate.json': { rama: 'desarrollo' } });
  branch.git('stash', '-qu');
  branch.git('checkout', '-q', 'main');
  branch.git('checkout', '-qb', 'desarrollo');
  branch.write('.project-os/gate.json', { rama: 'desarrollo', sensible: ['src/cart'] });
  branch.commit();
  branch.git('checkout', '-qb', 'otra');
  branch.git('stash', 'pop', '-q');
  assert.ok(failures(await branch.close()).includes('change.design'));

  // Valen las de la punta de la rama principal, aunque se agregaran después de abrir esta.
  const late = finished();
  late.commit();
  late.git('checkout', '-q', 'main');
  late.write('.project-os/gate.json', { sensible: ['src/cart'] });
  late.commit();
  late.git('checkout', '-q', 'trabajo');
  assert.ok(failures(await late.close()).includes('change.design'));

  // En la principal, quitarlas en el propio cambio no lo evita.
  const removed = finished({ '.project-os/gate.json': { sensible: ['src/cart'] } });
  removed.write('.project-os/gate.json', {});
  removed.commit();
  removed.git('checkout', '-q', 'main');
  removed.git('merge', '-q', 'trabajo');
  assert.ok(failures(await removed.close()).includes('change.design'));

  const other = finished();
  other.write('src/checkout/pay.js', 'export const pay = () => {};\n');
  const report = await other.close();
  assert.equal(report.verdict, 'FAIL');
  assert.equal(find(report, 'change.design').status, 'PASS');
});

test('en la rama principal se compara desde que empezó el cambio y nadie elige la base', async () => {
  const web = finished();
  const inBranch = await web.close();
  expectPass(inBranch);
  assert.match(find(inBranch, 'change.base').cause, /main [0-9a-f]{7}/);
  web.commit();
  web.git('checkout', '-q', 'main');
  web.git('merge', '-q', 'trabajo');
  const start = web.git('rev-parse', '--short=7', 'main~1').trim();
  const cli = (...args) => spawnSync(process.execPath, [path.join(PACKAGE_ROOT, 'bin/project-os.mjs'), 'readiness-check', '--target', web.root, '--phase', 'archive', '--change', 'carrito', ...args], { encoding: 'utf8' });
  const closed = cli();
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
  assert.ok(closed.stdout.includes(`[PASS] change.base: Comparo con ${start}`), closed.stdout);
  assert.match(cli('--base', 'HEAD~1').stderr, /CLI_GATE_SCOPE/);
  // La rama ya fusionada y sin trabajo nuevo da lo mismo.
  web.git('checkout', '-q', 'trabajo');
  expectPass(await web.close());
  web.git('checkout', '-q', 'main');

  web.write('src/cart/total.js', 'export const total = () => 0;\n');
  expectFail(await web.close(), 'change.uncommitted');
  web.write('src/cart/checkout/pay.js', 'export const pay = () => {};\n');
  web.commit();
  expectFail(await web.close(), 'change.design');
  web.write(`${CHANGE}/design.md`, 'Si el cobro falla, no se vacía el carrito.\n');
  web.commit();
  expectPass(await web.close());

  // Lo que nadie pidió se ve aunque haya commits después, esté ya publicado o se vuelva a crear la propuesta.
  web.write('src/otro/extra.js', 'export const x = 1;\n'.repeat(300));
  web.commit();
  web.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const proposal = readFileSync(path.join(web.root, CHANGE, 'proposal.md'), 'utf8');
  web.remove(`${CHANGE}/proposal.md`);
  web.commit();
  web.write(`${CHANGE}/proposal.md`, proposal);
  web.commit();
  const extra = await web.close();
  expectFail(extra, 'gate.GATE_UNCOVERED');
  assert.ok(find(extra, 'change.base').cause.includes(start));
});

test('un cambio propuesto en el primer commit se cierra en la rama principal', async () => {
  const web = project({ [`${CHANGE}/proposal.md`]: PROPOSAL });
  web.git('checkout', '-q', 'main');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n');
  web.write('src/cart/total.js', 'export const total = (items) => items.length;\n');
  web.write('test/cart.test.js', TEST_FILE);
  expectPass(await web.close());
  web.commit();
  expectPass(await web.close());
});

test('una rama recién abierta se compara con la principal, no con lo que otros hicieron antes', async () => {
  const web = project();
  web.git('checkout', '-q', 'main');
  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  web.commit();
  web.write('src/otro/extra.js', 'export const x = 1;\n'.repeat(300));
  web.commit();
  web.git('checkout', '-q', '-b', 'nueva');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n');
  web.write('src/cart/total.js', 'export const total = (items) => items.length;\n');
  web.write('test/cart.test.js', TEST_FILE);
  expectPass(await web.close());
  web.commit();
  expectPass(await web.close());
});

test('si no se sabe cuál es la rama principal, dice dónde escribirla y no nombra una opción que no existe', async () => {
  const web = finished();
  web.git('branch', '-m', 'main', 'produccion');
  const report = await web.close();
  expectFail(report, 'gate.GATE_BASE_UNKNOWN');
  assert.match(find(report, 'gate.GATE_BASE_UNKNOWN').remediation, /gate\.json: "rama"/);
  assert.doesNotMatch(find(report, 'gate.GATE_BASE_UNKNOWN').remediation, /--base/);
  web.write('.project-os/gate.json', { rama: 'produccion' });
  expectPass(await web.close());

  web.git('checkout', '-q', '--orphan', 'suelta');
  web.commit();
  const loose = await web.close();
  expectFail(loose, 'gate.GATE_NO_COMMON_HISTORY');
  assert.match(find(loose, 'gate.GATE_NO_COMMON_HISTORY').remediation, /gate\.json: "rama"/);
});

test('tareas pendientes, escenarios incompletos y specs inválidas fallan sin esperar a las pruebas', async () => {
  const web = finished();
  web.write('test/cart.test.js', TEST_FILE.replace('2);', '3);'));
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n  - [ ] 1.2 Falta esto\n');
  const pending = await web.close();
  expectFail(pending, 'change.tasks');
  assert.equal(find(pending, 'gate.not-run').status, 'WARN');
  assert.equal(find(pending, 'gate.closure'), undefined);
  for (const mark of ['*', '+']) {
    web.write(`${CHANGE}/tasks.md`, `${mark} [x] 1.1 Total\n${mark} [ ] 1.2 Falta esto\n`);
    expectFail(await web.close(), 'change.tasks');
    web.write(`${CHANGE}/tasks.md`, `${mark} [x] 1.1 Total\n`);
    assert.equal(find(await web.close(), 'change.tasks').status, 'PASS', mark);
  }
  web.remove(`${CHANGE}/tasks.md`);
  expectFail(await web.close(), 'gate.GATE_RUN_FAILED');
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('- **THEN** it shows the total\n', ''));
  const incomplete = await web.close();
  expectFail(incomplete, 'change.scenarios');
  assert.match(find(incomplete, 'change.scenarios').cause, /Two products/);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('SHALL', 'does'));
  expectFail(await web.close(), 'change.openspec');
});

const PUBLISHED = `# cart Specification\n\n## Purpose\nLo que muestra el carrito.\n\n## Requirements\n${SPEC.replace('## ADDED Requirements\n\n', '').replace(' (P1)', '')}`;

test('no aprueba lo que OpenSpec no puede archivar, y dice cómo arreglarlo', async () => {
  const web = finished({ 'openspec/specs/cart/spec.md': PUBLISHED });
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('ADDED', 'MODIFIED'));
  web.write('test/cart.test.js', `${TEST_FILE}throw new Error('las pruebas no debían correr');\n`);
  const renamed = await web.close();
  expectFail(renamed, 'change.openspec');
  const { cause, evidence, remediation } = find(renamed, 'change.openspec');
  assert.match(cause, /no podrá archivar/);
  assert.match(evidence.salida.join('\n'), /"Two products"/);
  assert.match(remediation, /mismo título.*sin \(P1\).*escenario nuevo/);

  // Seguir el consejo basta para cerrar y para archivar.
  const [published] = PUBLISHED.match(/#### Scenario: Two products\n[\s\S]*/);
  web.write('test/cart.test.js', TEST_FILE);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('ADDED', 'MODIFIED').replace('#### Scenario: Two products', `${published.trimEnd()}\n\n#### Scenario: Two equal products`));
  assert.deepEqual(failures(await web.close()), []);
  assert.equal(readFileSync(path.join(web.root, 'openspec/specs/cart/spec.md'), 'utf8'), PUBLISHED, 'el ensayo no escribe');
  const archived = spawnSync(process.execPath, [path.join(web.root, OPENSPEC, 'bin/openspec.js'), 'archive', 'carrito', '--yes'], { cwd: web.root, encoding: 'utf8' });
  assert.match(archived.stdout, /archived as/);
  assert.match(readFileSync(path.join(web.root, 'openspec/specs/cart/spec.md'), 'utf8'), /Two products\n[\s\S]*Two equal products \(P1\)/);
});

test('solo perdona el rechazo de OpenSpec si este trabajo ya sincronizó todas sus specs', async () => {
  const web = finished({ 'openspec/specs/cart/spec.md': PUBLISHED });
  const repeated = await web.close();
  expectFail(repeated, 'change.openspec');
  assert.match(find(repeated, 'change.openspec').evidence.salida.join('\n'), /already exists/);
  web.write(`${CHANGE}/specs/cart/spec.md`, '## REMOVED Requirements\n\n### Requirement: Totall\n**Reason**: P1\n**Migration**: nada\n');
  expectFail(await web.close(), 'change.openspec');

  const synced = finished();
  synced.write('openspec/specs/cart/spec.md', PUBLISHED.replace('Two products', 'Two products (P1)'));
  const whole = await synced.close();
  assert.deepEqual(failures(whole), []);
  assert.match(find(whole, 'change.synced').remediation, /--skip-specs/);
  assert.match(find(whole, 'gate.closure').cause, /corrió test/);
  synced.write(`${CHANGE}/specs/zeta/spec.md`, SPEC);
  expectFail(await synced.close(), 'change.openspec');
});

test('retirar un requisito que nombra el pedido no pide un escenario', async () => {
  const web = finished({ 'openspec/specs/cart/spec.md': PUBLISHED });
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('Requirement: Total', 'Requirement: Cart total').replace(' (P1)', '').replace('## ADDED', '## REMOVED Requirements\n\n### Requirement: Total\n**Reason**: P1\n**Migration**: el total del carrito\n\n## ADDED'));
  assert.deepEqual(failures(await web.close()), []);
});

test('un cambio de solo documentos se cierra y lo que mira una persona queda a la vista', async () => {
  const web = project();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL.replace('- `src/cart`\n- `test/cart.test.js`', '- `docs/**`'));
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC.replace('`test/cart.test.js` :: suma dos productos', 'manual: se lee la guía de principio a fin'));
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Guía\n');
  expectFail(await web.close(), 'gate.GATE_NO_WORK');
  web.write('docs/carrito.md', 'El carrito suma.\n');
  expectPass(await web.close());
  web.commit();
  const report = await web.close();
  expectPass(report);
  assert.match(find(report, 'gate.GATE_MANUAL').cause, /se lee la guía/);
  assert.doesNotMatch(find(report, 'gate.closure').cause, /nada/);
});

test('el cierre revisa el cambio pedido aunque la rama no toque su carpeta', async () => {
  const web = project({
    [`${CHANGE}/proposal.md`]: PROPOSAL.replace('sume»\n', 'sume»\n- P2: «que recuerde lo elegido»\n'),
    [`${CHANGE}/specs/cart/spec.md`]: SPEC,
    [`${CHANGE}/tasks.md`]: '- [x] 1.1 Total\n',
  });
  web.write('src/cart/total.js', 'export const total = (items) => items.length;\n');
  web.write('test/cart.test.js', TEST_FILE);
  const report = await web.close();
  expectFail(report, 'gate.GATE_CLOSURE');
  assert.match(find(report, 'gate.GATE_CLOSURE').cause, /P2 no tiene ningún escenario/);
});

const TWO = PROPOSAL.replace('sume»\n', 'sume»\n- P2: «que recuerde lo elegido»\n');
const SPEC_TWO = SPEC.replace('(P1)', '(P1, P2)');
const LIMITED = TWO.replace('- `test/cart.test.js`\n', '- `test/cart.test.js`\n- No tocar: `src/legado/**`\n');

test('lo que cambia un pedido, un límite, una prueba o un comando frena sin commit y con commit queda a la vista', async () => {
  const suite = { 'test/viejas.test.js': "import test from 'node:test';\n\ntest('una', () => {});\n" };
  const scripts = (value) => (web) => web.write('package.json', { ...JSON.parse(readFileSync(path.join(web.root, 'package.json'), 'utf8')), scripts: value });
  await Promise.all([
    ['GATE_REQUEST_CHANGED', (web) => web.write(`${CHANGE}/proposal.md`, TWO.replace('recuerde lo elegido', 'avise')), /P2: «que recuerde lo elegido»/, /P2: «que avise»/],
    ['GATE_REQUEST_DROPPED', (web) => web.write(`${CHANGE}/proposal.md`, TWO.replace('- P2:', '- P2 (descartado: no hace falta):')), /«que recuerde lo elegido»/, /P2 descartado: no hace falta/],
    ['GATE_SENSITIVE_REDUCED', (web) => web.write('.project-os/gate.json', { noSensible: ['src/ui'] }), /deja de tratar/, /como sensible: src\/ui/],
    ['GATE_FORBIDDEN_LOST', () => {}, /ya no prohíbe src\/legado/, /decía: - No tocar: `src\/legado/, LIMITED],
    ['GATE_TEST_REDUCED', (web) => web.remove('test/viejas.test.js'), /Se quitó la prueba «una»/, /viejas\.test\.js/],
    ['GATE_SCRIPT_CHANGED', scripts({ test: 'node --test test/cart.test.js' }), /de node --test a/, /a node --test test\/cart/],
  ].map(async ([code, change, before, after, start = TWO]) => {
    const web = finished({ ...suite, [`${CHANGE}/proposal.md`]: start });
    web.write(`${CHANGE}/proposal.md`, TWO);
    web.write(`${CHANGE}/specs/cart/spec.md`, SPEC_TWO);
    change(web);
    const pending = await web.close();
    expectFail(pending, `gate.${code}`);
    assert.match(find(pending, `gate.${code}`).remediation, /^pregunta a la persona: .*haz commit y repite/);
    assert.equal(find(pending, 'gate.closure'), undefined);
    web.commit();
    const reports = [await web.close()];
    web.git('checkout', '-q', 'main');
    web.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm');
    reports.push(await web.close());
    for (const report of reports) {
      expectPass(report);
      const { cause, remediation, status } = find(report, `gate.${code}`);
      assert.equal(status, 'WARN');
      assert.match(cause, before);
      assert.match(cause, after);
      assert.match(remediation, /^pregunta a la persona: /);
    }
  }));
});

test('lo que el alcance prohíbe impide cerrar aunque tenga commit, hasta devolverlo o cambiar la línea', async () => {
  const web = finished();
  web.write(`${CHANGE}/proposal.md`, LIMITED);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC_TWO);
  web.write('src/legado/a.js', '1;\n');
  for (const step of [() => {}, web.commit, () => { web.git('checkout', '-q', 'main'); web.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm'); }]) {
    step();
    const report = await web.close();
    expectFail(report, 'gate.GATE_FORBIDDEN');
    const { cause, remediation } = find(report, 'gate.GATE_FORBIDDEN');
    assert.match(cause, /cambió: src\/legado\/a\.js\. La línea: - No tocar: `src\/legado/);
    assert.match(remediation, /^pregunta a la persona: ¿lo pediste tú\? Si no, pide que lo devuelvan\. Si sí, .* dejen esa línea y sumen: - `src\/legado\/a\.js`\./);
  }
  web.write(`${CHANGE}/proposal.md`, LIMITED.replace('- No tocar', '- `src/legado/a.js`\n- No tocar'));
  web.commit();
  const agreed = await web.close();
  expectPass(agreed);
  assert.equal(find(agreed, 'gate.GATE_FORBIDDEN_LOST').status, 'WARN');
});

test('un pedido que desaparece impide cerrar aunque tenga commit, y el mensaje dice cómo salir', async () => {
  const web = finished();
  web.write(`${CHANGE}/proposal.md`, TWO);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC_TWO);
  web.commit();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  web.commit();
  const inBranch = await web.close();
  web.git('checkout', '-q', 'main');
  web.git('merge', '-q', '--no-ff', 'trabajo', '-m', 'm');
  for (const report of [inBranch, await web.close()]) {
    expectFail(report, 'gate.GATE_REQUEST_LOST');
    assert.match(find(report, 'gate.GATE_REQUEST_LOST').cause, /P2: «que recuerde lo elegido»/);
    assert.match(find(report, 'gate.GATE_REQUEST_LOST').remediation, /devuelve la línea .* \(descartado: motivo\)/i);
  }
  web.write(`${CHANGE}/proposal.md`, TWO.replace('- P2:', '- P2 (descartado: ya no):'));
  web.commit();
  const back = await web.close();
  expectPass(back);
  assert.equal(find(back, 'gate.GATE_REQUEST_DROPPED').status, 'WARN');
});

test('un pedido que la persona agregó en la rama principal impide cerrar hasta traerlo', async () => {
  const web = project({ [`${CHANGE}/proposal.md`]: PROPOSAL });
  for (const [file, text] of [[`${CHANGE}/specs/cart/spec.md`, SPEC], [`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n'], ['src/cart/total.js', 'export const total = 1;\n'], ['test/cart.test.js', TEST_FILE]]) web.write(file, text);
  web.commit();
  web.git('checkout', '-q', 'main');
  web.write(`${CHANGE}/proposal.md`, TWO);
  web.commit();
  web.git('checkout', '-q', 'trabajo');
  const behind = async () => {
    const report = await web.close();
    expectFail(report, 'gate.GATE_REQUEST_BEHIND');
    assert.match(find(report, 'gate.GATE_REQUEST_BEHIND').cause, /P2: «que recuerde lo elegido»/);
    assert.match(find(report, 'gate.GATE_REQUEST_BEHIND').remediation, /git merge main/);
  };
  await behind();
  // Tampoco se cuela en una rama que ya se unió y se quedó atrás.
  web.git('checkout', '-q', 'main');
  web.git('merge', '-q', 'trabajo', '-m', 'm');
  web.git('checkout', '-q', 'trabajo');
  await behind();
  web.git('merge', '-q', 'main');
  const merged = await web.close();
  expectFail(merged, 'gate.GATE_CLOSURE');
  assert.match(find(merged, 'gate.GATE_CLOSURE').cause, /P2 no tiene ningún escenario/);
});

test('un clon superficial dice cómo completarlo', async () => {
  const web = finished();
  web.git('commit', '-q', '--allow-empty', '-m', 'antes');
  web.commit();
  const shallow = `${web.root}-superficial`;
  web.git('clone', '-q', '--depth', '1', pathToFileURL(web.root).href, shallow);
  const report = await web.close({ target: shallow });
  assert.ok(failures(report).includes('gate.GATE_SHALLOW'), JSON.stringify(report.results, null, 1));
  assert.match(find(report, 'gate.GATE_SHALLOW').remediation, /git fetch --unshallow/);
  assert.doesNotMatch(find(report, 'gate.GATE_SHALLOW').remediation, /--base/);

  // Con un commit más encima, lo anterior sigue sin verse.
  const git = (...args) => assert.equal(spawnSync('git', ['-C', shallow, '-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args]).status, 0);
  writeFileSync(path.join(shallow, 'src/cart/total.js'), 'export const total = () => 0;\n');
  git('add', '-A');
  git('commit', '-qm', 'c');
  const later = await web.close({ target: shallow });
  assert.equal(find(later, 'change.base').status, 'FAIL');
  assert.match(find(later, 'change.base').remediation, /git fetch --unshallow/);

  // Uno que sí llega al commit anterior a la propuesta sirve.
  web.write('src/cart/total.js', 'export const total = () => 1;\n');
  web.commit();
  web.git('clone', '-q', '--depth', '3', pathToFileURL(web.root).href, `${shallow}-suficiente`);
  const enough = await web.close({ target: `${shallow}-suficiente` });
  assert.equal(find(enough, 'change.base').status, 'PASS', JSON.stringify(enough.results, null, 1));
});

test('otro cambio solo propuesto en la misma rama no impide cerrar', async () => {
  const web = finished();
  web.write('openspec/changes/otro/proposal.md', PROPOSAL.replace('un carrito que sume', 'un descuento'));
  expectPass(await web.close());
  const other = await web.close({ change: 'otro' });
  expectFail(other, 'change.openspec', 'gate.GATE_CLOSURE');
  assert.match(find(other, 'gate.GATE_CLOSURE').cause, /P1 no tiene ningún escenario/);
});

test('no aprueba si no puede evaluar: cambio ausente, sin git o sin OpenSpec local', async () => {
  const web = finished();
  expectFail(await web.close({ change: 'otro' }), 'change.root');
  expectFail(await web.close({ change: '../carrito' }), 'readiness.arguments');
  web.remove('node_modules');
  const uninstalled = await web.close();
  expectFail(uninstalled, 'change.openspec');
  assert.match(find(uninstalled, 'change.openspec').cause, /OpenSpec 1\.6\.0/);
  web.remove('.git');
  assert.ok(failures(await web.close()).some((id) => id.startsWith('gate.')));
});

test('la deuda grave registrada por el cambio impide cerrarlo y no declarar nada no estorba', async () => {
  const web = finished();
  web.write('.project-os/debt/config.json', readFileSync(path.join(PACKAGE_ROOT, 'test/debt/fixtures/refuted-candidates/.project-os/debt/config.json'), 'utf8'));
  web.write('.project-os/debt/registry.json', { items: [], schemaVersion: 1 });
  expectPass(await web.close());
  capture({
    flow: 'carrito',
    input: {
      candidates: [{
        artifact: 'src/cart/total.js', category: 'defect', critical: false,
        evidence: [{ date: '2026-12-24', ref: 'test/cart.test.js', type: 'repro' }], planOwner: 'plan-a', severity: 'major',
        source: 'revisión limpia', title: 'Suma mal', transversal: false,
        verification: { date: '2026-12-24', method: 'reproducción', result: 'cobra de más' },
      }],
      date: '2026-12-24', kind: 'feature', result: 'debt', schemaVersion: 1,
    },
    root: web.root,
  });
  expectFail(await web.close(), 'debt.debt-gate');
});

test('--run-local añade solo los tres controles fijos del constructor', async () => {
  const web = finished();
  const commands = [];
  const runner = (command, args, options) => {
    if (!args[0].endsWith('project-os.mjs')) return spawnReadOnly(command, args, options);
    commands.push(args[1]);
    return { status: args[1] === 'doctor' ? 1 : 0, stdout: `[FAIL] harness.parity (harness-tooling)\n  Falta AGENTS.md\n${'[PASS] otra cosa\n  bien\n'.repeat(20)}` };
  };
  const report = await web.close({ runLocal: true, runner });
  expectFail(report, 'local.doctor');
  assert.deepEqual(find(report, 'local.doctor').evidence.salida, ['[FAIL] harness.parity (harness-tooling)', '  Falta AGENTS.md']);
  assert.deepEqual(commands, ['sync', 'opsx-check', 'doctor']);
});

// --- Comando y textos ------------------------------------------------------------------------------------

test('el comando rechaza argumentos ambiguos y dice lo mismo en texto y en JSON', async () => {
  const web = project();
  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  for (const options of [
    { phase: 'otra' }, { phase: 'propose' }, { change: 'carrito', issue: 7, phase: 'propose' }, { issue: 'x', phase: 'propose' },
    { change: 'carrito', phase: 'propose', runLocal: true }, { issue: 7, phase: 'archive' }, { change: 'carrito', issue: 7, phase: 'archive' },
  ]) expectFail(await collectReadinessReport({ target: web.root, ...options }), 'readiness.arguments');

  const options = { change: 'carrito', phase: 'propose', target: web.root };
  const text = await runReadinessCheck(options);
  const json = JSON.parse((await runReadinessCheck({ ...options, json: true })).output);
  assert.equal(text.exitCode, 0);
  assert.equal(json.mutationPerformed, false);
  for (const { id, status } of json.results) assert.ok(text.output.includes(`[${status}] ${id}`));
  assert.equal((await runReadinessCheck({ ...options, change: 'otro' })).exitCode, 1);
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

test('ningún texto vigente pide los archivos retirados', () => {
  const retired = /TLDR|brownfield[- ]baseline|readiness\.json|readiness-policy|READINESS_GATES|pre-propose-readiness|assessment (?:clean|vacío)/i;
  const read = (folder) => readdirSync(path.join(PACKAGE_ROOT, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => path.relative(PACKAGE_ROOT, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  // Quedan fuera la guía para actualizar y la historia: la copia de 1.0.0, la medición de agosto y la deuda.
  const history = /^blueprint\/core\/project-os\/retired\/|^docs\/(?:COMPATIBILITY\.md|SELF_APPLICATION\.md|debt\/|presentations\/)|\/node_modules\//;
  const files = [...['blueprint', '.github', 'docs', 'src'].flatMap(read), 'AGENTS.md', 'CONTRIBUTING.md', 'README.md']
    .filter((file) => !history.test(file) && /\.(?:md|json|ya?ml|mjs)$/.test(file) && !['src/readiness.mjs', 'src/superseded-seeds.mjs'].includes(file));
  assert.deepEqual(files.filter((file) => retired.test(readFileSync(path.join(PACKAGE_ROOT, file), 'utf8'))), []);
});
