import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

import { runBootstrapOrSync, runRollback, runUpgrade } from '../src/commands.mjs';
import { sha256 } from '../src/hash.mjs';
import { runProfile } from '../src/profile.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const blueprint = path.join(packageRoot, 'blueprint');
const seed = (relative) => readFile(path.join(blueprint, 'core', relative), 'utf8');
const retiredGuide = await seed('project-os/retired/instructions-1.0.0.md');

const RETIRED_COPIES = [
  '.claude/rules/project-os.md',
  '.cursor/rules/project-os.mdc',
  '.github/instructions/project-os.instructions.md',
  '.opencode/project-os.md',
  'OPENCODE.md',
];
// Lo que cada agente carga siempre, según su documentación oficial (24 de diciembre de 2026).
const ALWAYS_LOADED = {
  antigravity: ['AGENTS.md'],
  'claude-code': ['CLAUDE.md', 'AGENTS.md', ...RETIRED_COPIES.slice(0, 1)],
  codex: ['AGENTS.md'],
  cursor: ['AGENTS.md', '.cursor/rules/project-os.mdc'],
  'github-copilot': ['AGENTS.md', '.github/copilot-instructions.md', '.github/instructions/project-os.instructions.md'],
  opencode: ['AGENTS.md', '.opencode/project-os.md'],
};

async function project(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'peos-instructions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root], { windowsHide: true });
  await runBootstrapOrSync({ command: 'bootstrap', targetRoot: root });
  return root;
}

const read = (root, relative) => readFile(path.join(root, relative), 'utf8').catch((error) => {
  if (error.code === 'ENOENT') return null;
  throw error;
});

async function put(root, relative, content) {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), content);
}

async function files(root, relative = '') {
  const result = {};
  for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
    const child = path.posix.join(relative, entry.name);
    if (child === '.git' || child === '.project-constructor/transactions') continue;
    if (entry.isDirectory()) Object.assign(result, await files(root, child));
    else result[child] = sha256(await readFile(path.join(root, child)));
  }
  return result;
}

// Un proyecto como lo dejó 1.0.0: las copias y la guía viejas, con su hash en el estado.
async function legacyProject(t, { instructions = retiredGuide, edit = async () => {} } = {}) {
  const root = await project(t);
  const statePath = path.join(root, '.project-constructor/state.json');
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  const generated = `# Copia generada por 1.0.0\n\n${retiredGuide}`;
  for (const target of [...RETIRED_COPIES, 'AGENTS.md', 'CLAUDE.md', '.github/copilot-instructions.md']) {
    await put(root, target, generated);
    const hash = sha256(Buffer.from(generated));
    state.files[target] = { ...state.files['AGENTS.md'], id: `legacy-${target}`, hash, sourceHash: hash };
  }
  await put(root, '.project-os/instructions.md', instructions);
  await writeFile(statePath, JSON.stringify(state));
  await edit(root);
  return root;
}

test('un proyecto nuevo recibe un AGENTS.md corto y un CLAUDE.md que solo lo importa', async (t) => {
  const root = await project(t);
  const agents = await read(root, 'AGENTS.md');
  assert.ok(Buffer.byteLength(agents) <= 5120, `AGENTS.md pesa ${Buffer.byteLength(agents)} bytes`);
  assert.equal(await read(root, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.match(await read(root, '.github/copilot-instructions.md'), /AGENTS\.md/);
  for (const copy of RETIRED_COPIES) assert.equal(await read(root, copy), null, copy);
  assert.equal(JSON.parse(await read(root, 'opencode.json')).instructions, undefined);
});

test('este repositorio también importa AGENTS.md para Claude Code', async () => {
  assert.equal((await readFile(path.join(packageRoot, 'CLAUDE.md'), 'utf8')).trim(), '@AGENTS.md');
});

test('ninguna instrucción llega dos veces al mismo agente', async (t) => {
  const root = await project(t);
  for (const [agent, loaded] of Object.entries(ALWAYS_LOADED)) {
    const seen = new Map();
    for (const file of loaded) {
      for (const line of new Set((await read(root, file) ?? '').split('\n').map((item) => item.trim()))) {
        if (line.length < 24) continue;
        assert.equal(seen.get(line), undefined, `${agent} carga dos veces: ${line}`);
        seen.set(line, file);
      }
    }
  }
});

test('cada agente recibe la regla de hablar breve antes que el resto de la guía, en 450 bytes o menos (P1)', async (t) => {
  const root = await project(t);
  for (const [agent, loaded] of Object.entries(ALWAYS_LOADED)) {
    const received = (await Promise.all(loaded.map((file) => read(root, file)))).join('\n');
    const [, rule, ...others] = received.split(/^(?=## )/m);
    assert.match(rule, /^## Cómo hablas\n/, agent);
    assert.ok(others.every((section) => !section.startsWith('## Cómo hablas')), `${agent} la recibe una sola vez`);
    assert.ok(Buffer.byteLength(rule.trim()) <= 450, `${agent}: ${Buffer.byteLength(rule.trim())} bytes`);
    // Siempre, también quien no lee la guía; claro cuando importa; y solo lo quita la persona.
    for (const part of [/^- Breve siempre; díselo a tus subagentes/m, /frases completas.*preguntas, permisos, riesgos, lo irreversible y el mensaje final/, /Lo quita solo la persona \(«explícame más»\); para siempre, en `instructions\.md`/]) assert.match(rule, part, agent);
  }
});

test('pedir que explique siempre queda escrito, llega al final y manda sobre la guía (P3)', async (t) => {
  const root = await project(t);
  await put(root, '.project-os/instructions.md', 'Explícame siempre cada paso con detalle.\n');
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  const agents = await read(root, 'AGENTS.md');
  assert.match(agents, /Las reglas de este proyecto están al final y mandan; cámbialas en `\.project-os\/instructions\.md`/);
  assert.ok(agents.endsWith('## Reglas de este proyecto\n\nExplícame siempre cada paso con detalle.\n'));
});

test('los enlaces y scripts que nombra AGENTS.md existen', async (t) => {
  const root = await project(t);
  const agents = await read(root, 'AGENTS.md');
  const links = [...agents.matchAll(/\]\(([^)#]+)\)/g)].map((match) => match[1]);
  const scripts = [...agents.matchAll(/npm run ([\w:-]+)/g)].map((match) => match[1]);
  assert.ok(links.length > 0 && scripts.length > 0);
  for (const link of links) assert.notEqual(await read(root, link), null, link);
  const declared = JSON.parse(await read(root, 'package.json')).scripts;
  for (const script of scripts) assert.ok(declared[script], script);
});

// Frases del primer día que ya se sembraron, o que se parecen. Es una red contra recaídas, no una garantía:
// una afirmación falsa escrita de otra forma pasa.
const FIRST_DAY_ONLY = [
  /bootstrap stage|environment[- ]bootstrap|current stage|during this stage|(?:etapa|fase) (?:de (?:arranque|bootstrap)|inicial)/i,
  /(?:before|until|wait for|start\w*) (?:the )?(?:product )?discovery|discovery (?:is pending|has not)|(?:antes|termina) (?:del?|el|de la) discovery/i,
  /\b(?:has|have|is) (?:not|yet to) (?:been )?(?:started|selected|chosen|built)|\bno (?:product|framework|database|application|code)\b[^.\n]*\b(?:selected|exists?|yet)\b|does not exist yet/i,
  /do not (?:select|choose|pick) (?:a|any) (?:framework|database|stack)|\bno (?:elijas|selecciones) (?:un |una |ning[uú]na? )?(?:framework|base de datos)/i,
  /(?:todavía|aún) no\b|\bningun[oa]? todavía|por definirse/i,
];
// Guías del primer día: se abren a propósito y su título lo dice.
const FIRST_DAY_GUIDES = /^docs\/engineering\/PROMPT_/;

const expired = (line) => FIRST_DAY_ONLY.some((pattern) => pattern.test(line));

test('lo sembrado no contiene frases conocidas que caducan cuando el proyecto ya tiene código', async (t) => {
  const root = await project(t);
  const texts = Object.keys(await files(root)).filter((file) => (
    (/\.(?:md|mdc)$/.test(file) || file === 'openspec/config.yaml') && !FIRST_DAY_GUIDES.test(file)
  ));
  assert.ok(texts.includes('AGENTS.md') && texts.includes('openspec/config.yaml') && texts.length > 5, texts.join(', '));
  const found = [];
  for (const file of texts) {
    for (const [index, line] of (await read(root, file)).split('\n').entries()) {
      // Un enlace a una guía del primer día no afirma nada sobre el estado del proyecto.
      if (!/\]\([^)]*PROMPT_/.test(line) && expired(line)) found.push(`${file}:${index + 1}: ${line.trim()}`);
    }
  }
  assert.deepEqual(found, []);
});

test('la lista de frases reconoce las que caducan y respeta las que no', () => {
  for (const line of [
    'This repository is in the environment-bootstrap stage.', 'Product discovery has not started,',
    'product will be built. Do not select a framework, database, cloud provider,', 'Do not pick a framework.',
    'Do not choose any database now.', 'Wait for discovery before writing code.', 'Discovery is pending.',
    'This project has no code yet.', 'The application does not exist yet.', 'Todavía no hay pruebas.',
    'Este proyecto todavía no tiene código.', 'Aún no se eligió framework.', 'No elijas una base de datos.',
  ]) assert.ok(expired(line), line);
  for (const line of [
    'Elegir o cambiar framework, base de datos o proveedor. Da opciones con costo y licencia, y recomienda una.',
    'Si la carpeta está recién creada, empieza por clasificar el proyecto.',
    'Do not select a product technology through a requirement unless an approved technical decision already exists.',
    'Do not implement until all applicable items are evidenced:', 'No code is merged without a review.',
    'An installed tool does not activate a profile.', 'If something is not decided there, ask instead of assuming it.',
  ]) assert.ok(!expired(line), line);
});

// Escribe la spec solo con las marcas que nombra la guía: si falta una, OpenSpec la rechaza.
test('una spec en español escrita como dice AGENTS.md pasa la validación de OpenSpec', async (t) => {
  const root = await project(t);
  const agents = await read(root, 'AGENTS.md');
  const mark = (text) => (agents.includes(`\`${text}\``) ? `${text} ` : '');
  assert.ok(agents.indexOf('new change') < agents.indexOf('sdd:ready:propose -- --change'), 'el control previo lee proposal.md: se nombra después de abrir el cambio');
  await put(root, 'openspec/changes/carrito/proposal.md', '## Why\n\nHace falta un carrito que sume los productos elegidos.\n\n## What Changes\n\n- Carrito.\n\n## Pedido\n\n- P1: «que sume»\n\n## Alcance\n\n- `src/carrito/**`\n');
  await put(root, 'openspec/changes/carrito/specs/carrito/spec.md', [
    '## ADDED Requirements', '', '### Requirement: Total del carrito', `El carrito ${mark('SHALL')}mostrar la suma.`, '',
    '#### Scenario: Suma dos productos (P1)', `- ${mark('**WHEN**')}hay dos productos`, `- ${mark('**THEN**')}muestra la suma`,
    '- **PRUEBA** `test/carrito.test.js` :: suma dos productos', '',
  ].join('\n'));
  const openspec = path.join(packageRoot, 'node_modules/@fission-ai/openspec/bin/openspec.js');
  const result = spawnSync(process.execPath, [openspec, 'validate', 'carrito', '--strict'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, OPENSPEC_TELEMETRY: '0' }, windowsHide: true,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(mark('**WHEN**') && mark('**THEN**'));
});

test('las guías sembradas definen el riesgo una vez y piden lo mismo que el cierre', async () => {
  const [agents, workflow, config, opsx] = await Promise.all(['AGENTS.md', 'docs/engineering/SDD_WORKFLOW.md', 'openspec/config.yaml', 'openspec/ownership.json'].map(seed));
  // Lo que el cierre reconoce por el nombre, y lo que solo puede saber quien escribe el código.
  assert.equal(agents.match(/tiene riesgo/gi).length, 1);
  assert.match(agents, /Tiene riesgo lo que no se arregla devolviendo el código: borrar o transformar datos ya guardados, mandar fuera datos de personas, cuentas y permisos, pagos, y todo archivo sensible para la compuerta\./);
  assert.match(agents, /hasta 80 líneas sin riesgo se hace directamente.*un campo más que se guarda donde ya se guardaban los otros/);
  assert.match(agents, /corrígela y dilo a la persona\./);
  assert.match(agents, /\*\*Revisión limpia\.\*\* Si abriste un cambio, /);
  assert.match(agents, /Con riesgo, además `design\.md`.*`tasks\.md`, solo si son varios pasos/);
  // La guía del cierre no repite lo de antes: ni qué es riesgo ni cómo se abre un cambio.
  assert.match(workflow, /Todo lo anterior al cierre está en `AGENTS\.md`\./);
  assert.match(workflow, /`design\.md` si el diff tiene un archivo sensible\./);
  assert.doesNotMatch(workflow, /80 líneas|`## Pedido`|sdd:ready:propose/);
  assert.match(config, /Create design\.md only with risk, as AGENTS\.md defines it\./);
  assert.match(JSON.parse(opsx).managedBlocks[0].content, /salvo que haya riesgo, como lo define AGENTS\.md\./);
  // Sin `## Criterios`, comprobar antes de escribir las specs falla: todas mandan comprobar después.
  const [propose, apply] = JSON.parse(opsx).managedBlocks.map(({ content }) => content);
  for (const [text, first, then] of [[agents, 'En `specs/`', 'sdd:ready:propose'], [config, 'After writing the specs', 'sdd:ready:propose'], [propose, 'escribe las specs', 'sdd:ready:propose']]) {
    assert.ok(text.includes(first) && text.indexOf(first) < text.indexOf(then), `${first} → ${then}`);
  }
  for (const text of [workflow, config, opsx]) assert.doesNotMatch(text, /before writing the specs|specs only after|Después, specs/i);
  // OpenSpec da por bloqueado un cambio sin tasks.md.
  for (const text of [propose, apply]) assert.match(text, /tasks\.md es opcional[^.]*sigue sin él/);
  // La regla vieja mandaba abrir un cambio y escribir design.md por cualquier formulario.
  for (const text of [agents, workflow, config, opsx]) assert.doesNotMatch(text, /(?:toque|toca) datos|touch(?:es)? data/);
  assert.match(agents, /`## Pendientes`/);
});

test('los permisos del proyecto mandan y sus prohibiciones propias se nombran', async (t) => {
  const root = await project(t);
  const never = async () => (await read(root, 'AGENTS.md')).split('## Nunca')[1].split('\n## ')[0];
  const seeded = await never();
  assert.match(seeded, /`\.project-os\/permissions\.json`[^\n]*manda ese archivo/);
  assert.doesNotMatch(seeded, /Prohibido en este proyecto/);
  // La evidencia se pide por lo que toca el cambio, no por todos los perfiles activos.
  assert.doesNotMatch(await read(root, 'AGENTS.md'), /perfiles activos/, 'los del núcleo los comprueba PEOS');
  const file = '.project-os/permissions.json';
  const permissions = JSON.parse(await read(root, file));
  permissions.rules.push({ id: 'deny-own', effect: 'deny', commands: ['git:push', 'db:migrate-production', 'git:push-force'], reason: 'Solo la persona.' });
  await put(root, file, JSON.stringify(permissions));
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  await runProfile({ active: true, id: 'ui', targetRoot: root });
  assert.match(await read(root, 'AGENTS.md'), /\n- [^\n]*solo de los perfiles activos que el cambio toque: ui\.\n- Al terminar/);
  // git:push-force ya venía prohibido: solo se nombra lo que agregó el proyecto.
  assert.match(await never(), /\n- Prohibido en este proyecto, aunque arriba diga que preguntes: `db:migrate-production`, `git:push`\.\n/);
});

test('la skill de revisión no remite a una lista que AGENTS.md no tiene', async (t) => {
  const root = await project(t);
  const skills = await read(root, '.project-os/skills.json');
  await put(root, '.project-os/skills.json', skills.replace('"enabled": false', '"enabled": true'));
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  assert.match(await read(root, 'AGENTS.md'), /\*\*Revisión limpia\.\*\*/);
  for (const file of ['.claude/skills/project-os/SKILL.md', '.agents/skills/project-os/SKILL.md', '.project-os/skills.json']) {
    assert.doesNotMatch(await read(root, file), /checklist in AGENTS\.md/, file);
  }
});

test('una regla propia no convive con un aviso de que no hay reglas', async (t) => {
  const root = await project(t);
  const seeded = await read(root, '.project-os/instructions.md');
  await put(root, '.project-os/instructions.md', `${seeded}\n- Los precios se guardan en centavos.\n`);
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  const own = (await read(root, 'AGENTS.md')).split('## Reglas de este proyecto')[1];
  assert.match(own, /- Los precios se guardan en centavos\.\n$/);
  assert.doesNotMatch(own, /ningun|no hay/i);
});

test('la configuración ya no exige una etapa y acepta la de 1.0.0', async (t) => {
  const root = await project(t);
  const schema = JSON.parse(await readFile(path.join(blueprint, 'schema/config.schema.json'), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  const config = JSON.parse(await read(root, '.project-constructor/config.json'));
  assert.equal(config.stage, undefined);
  assert.equal(validate(config), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...config, stage: 'environment-bootstrap' }), true, JSON.stringify(validate.errors));
});

test('upgrade retira las copias intactas de 1.0.0 y rollback devuelve los mismos bytes', async (t) => {
  const root = await legacyProject(t);
  // El registro de cada operación se queda, oculto a Git.
  const visible = async () => Object.fromEntries(Object.entries(await files(root)).filter(([file]) => !file.includes('transactions/')));
  const before = await visible();
  const upgraded = await runUpgrade({ apply: true, targetRoot: root });
  for (const copy of RETIRED_COPIES) assert.equal(await read(root, copy), null, copy);
  const agents = await read(root, 'AGENTS.md');
  assert.ok(Buffer.byteLength(agents) <= 5120);
  assert.doesNotMatch(agents, /Do not select a framework/);
  assert.equal(await read(root, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.equal((await runUpgrade({ check: true, targetRoot: root })).status, 'IN_SYNC');
  await runRollback({ targetRoot: root, transactionId: upgraded.transaction.transactionId });
  assert.deepEqual(await visible(), before);
});

test('upgrade conserva las reglas propias y no toca su archivo', async (t) => {
  const own = retiredGuide
    .replace('- Do not auto-delete dead code.\n', '- Do not auto-delete dead code.\n- Los precios se guardan en centavos.\n')
    .replace('- Keep one large change active at a time.', '- Keep two large changes active at a time.')
    .concat('\n## Marca\n\nUsa siempre el logo oscuro.\nNunca lo gires.\n');
  const root = await legacyProject(t, { instructions: own });
  await runUpgrade({ apply: true, targetRoot: root });
  const agents = await read(root, 'AGENTS.md');
  // Cada regla conserva el título viejo que le da sentido, aunque el resto de esa sección se retire.
  assert.match(agents, /## SDD flow\n- Keep two large changes active at a time\.\n\n## Safety and evidence\n- Los precios se guardan en centavos\./);
  assert.match(agents, /## Marca\n\nUsa siempre el logo oscuro\.\nNunca lo gires\.\n$/);
  assert.doesNotMatch(agents, /Do not select a framework|Do not auto-delete|Universal Engineering Operating System/);
  assert.equal(await read(root, '.project-os/instructions.md'), own);
});

test('lo que se añadió al final pasa tal cual, sin heredar el último título viejo', async (t) => {
  const block = '<!-- project-os-companion:start -->\n## Contexto\n\nLee el mapa.\n<!-- project-os-companion:end -->\n';
  const root = await legacyProject(t, { instructions: `${retiredGuide}\n${block}` });
  await runUpgrade({ apply: true, targetRoot: root });
  assert.equal((await read(root, 'AGENTS.md')).split('## Reglas de este proyecto\n\n')[1], block);
});

test('la guía vieja se reconoce aunque se editen su título y su primer párrafo', async (t) => {
  const instructions = retiredGuide.replace(/^# Universal[\s\S]*?(?=## Required)/, '# Reglas de la tienda\n\nVendemos zapatos.\n\n');
  const root = await legacyProject(t, { instructions });
  await runUpgrade({ apply: true, targetRoot: root });
  assert.equal((await read(root, 'AGENTS.md')).split('## Reglas de este proyecto\n\n')[1], '# Reglas de la tienda\n\nVendemos zapatos.\n');
});

test('una excepción anidada conserva la regla de la que cuelga', async (t) => {
  const instructions = retiredGuide.replace('- Do not auto-delete dead code.\n', '- Do not auto-delete dead code.\n  - Excepto en `legacy/`.\n  - Y en `tmp/`.\n');
  const root = await legacyProject(t, { instructions });
  await runUpgrade({ apply: true, targetRoot: root });
  assert.equal(
    (await read(root, 'AGENTS.md')).split('## Reglas de este proyecto\n\n')[1],
    '## Safety and evidence\n- Do not auto-delete dead code.\n  - Excepto en `legacy/`.\n  - Y en `tmp/`.\n',
  );
});

test('una regla propia con signos de dólar llega sin cambios', async (t) => {
  const root = await project(t);
  await put(root, '.project-os/instructions.md', "- Escribe los precios como $$ o $& y nunca como $'.\n");
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  assert.ok((await read(root, 'AGENTS.md')).endsWith("- Escribe los precios como $$ o $& y nunca como $'.\n"));
});

test('unas reglas propias que repiten frases viejas se respetan enteras', async (t) => {
  const root = await project(t);
  const own = '# Mis reglas\n\n- Do not auto-delete dead code.\n- Keep one large change active at a time.\n- Read before writing; preserve unrelated work and stop on overlapping changes.\n- Precios en centavos.\n';
  await put(root, '.project-os/instructions.md', own);
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  assert.ok((await read(root, 'AGENTS.md')).endsWith(own));
});

test('una copia retirada con texto de la persona detiene upgrade sin escribir nada', async (t) => {
  const root = await legacyProject(t, {
    edit: async (target) => put(target, 'OPENCODE.md', `${await read(target, 'OPENCODE.md')}\nMi nota.\n`),
  });
  const before = await files(root);
  await assert.rejects(runUpgrade({ apply: true, targetRoot: root }), (error) => {
    assert.equal(error.code, 'PLAN_CONFLICT');
    assert.deepEqual(error.details, ['OPENCODE.md: la ruta retirada contiene cambios posteriores']);
    return true;
  });
  assert.deepEqual(await files(root), before);
});

test('la guía retirada es la que publicó 1.0.0', () => {
  assert.equal(sha256(Buffer.from(retiredGuide)), '667c5567355e6fca4dc1a95d7fe3a94e3cd5f5bf783e0776e1b716d865d05265');
});
