import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

import { runBootstrapOrSync, runRollback, runUpgrade } from '../src/commands.mjs';
import { sha256 } from '../src/hash.mjs';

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

// Un proyecto como lo dejó 1.0.0: las copias, la matriz y la guía viejas, con su hash en el estado.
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
  const matrixPath = '.project-os/harness-capabilities.json';
  const matrix = JSON.parse(await read(root, matrixPath));
  const cell = (id, capability) => matrix.harnesses.find((harness) => harness.id === id).capabilities[capability];
  cell('claude-code', 'pathRules').target = '.claude/rules/project-os.md';
  cell('cursor', 'instructions').target = '.cursor/rules/project-os.mdc';
  cell('cursor', 'pathRules').target = '.cursor/rules/project-os.mdc';
  cell('github-copilot', 'pathRules').target = '.github/instructions/project-os.instructions.md';
  cell('opencode', 'pathRules').target = '.opencode/project-os.md';
  cell('opencode', 'profiles').target = '.opencode/project-os.md';
  await put(root, matrixPath, JSON.stringify(matrix));
  await put(root, '.project-os/instructions.md', instructions);
  await writeFile(statePath, JSON.stringify(state));
  await edit(root);
  return root;
}

test('un proyecto nuevo recibe un AGENTS.md corto y un CLAUDE.md que solo lo importa', async (t) => {
  const root = await project(t);
  const agents = await read(root, 'AGENTS.md');
  assert.ok(Buffer.byteLength(agents) <= 6144, `AGENTS.md pesa ${Buffer.byteLength(agents)} bytes`);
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

test('la matriz se consulta en JSON y no viaja en las instrucciones', async (t) => {
  const root = await project(t);
  const generated = JSON.parse(await read(root, '.project-constructor/generated/harness-capabilities.json'));
  const cursor = generated.harnesses.find((harness) => harness.id === 'cursor');
  assert.match(cursor.capabilities.mcp.verification.source, /^https:/);
  const copilot = generated.harnesses.find((harness) => harness.id === 'github-copilot');
  assert.ok(copilot.capabilities.mcp.verification.unsupportedSurfaces.includes('copilot-cloud-agent'));
  assert.doesNotMatch(await read(root, 'AGENTS.md'), /fixture:|not-verified|no verificado/);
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

// Frases que solo valen el primer día. Un agente que lee una regla falsa desconfía de las demás.
const FIRST_DAY_ONLY = [
  /bootstrap stage|environment[- ]bootstrap|current stage|during this stage|etapa de (?:arranque|bootstrap)/i,
  /(?:before|until|start\w*) (?:the )?(?:product )?discovery|antes (?:del|de la) discovery/i,
  /\b(?:has|have|is) (?:not|yet to) (?:been )?(?:started|selected|chosen|built)|\bno (?:product|framework|database|application|code)\b[^.\n]*\b(?:selected|exists?|yet)\b/i,
  /do not (?:select|choose) a (?:framework|database|stack)|no (?:elijas|selecciones) (?:un |una )?(?:framework|base de datos)/i,
  /(?:todavía|aún) no (?:hay|existe|se ha)|\bningun[oa]? todavía/i,
];
// Guías del primer día: se abren a propósito y su título lo dice.
const FIRST_DAY_GUIDES = /^docs\/engineering\/(?:PROMPT_|RUNBOOK_BOOTSTRAP|GUIA_MANUAL)/;

test('ninguna frase sembrada deja de ser cierta cuando el proyecto ya tiene código', async (t) => {
  const root = await project(t);
  // openspec/config.yaml conserva el texto viejo y lo corrige el cambio de la compuerta.
  const texts = Object.keys(await files(root)).filter((file) => (
    /\.(?:md|mdc)$/.test(file) && !FIRST_DAY_GUIDES.test(file) && !file.startsWith('openspec/')
  ));
  assert.ok(texts.includes('AGENTS.md') && texts.length > 15, texts.join(', '));
  const expired = [];
  for (const file of texts) {
    for (const [index, line] of (await read(root, file)).split('\n').entries()) {
      // Un enlace a una guía del primer día no afirma nada sobre el estado del proyecto.
      if (!/\]\([^)]*PROMPT_/.test(line) && FIRST_DAY_ONLY.some((pattern) => pattern.test(line))) {
        expired.push(`${file}:${index + 1}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(expired, []);
  // Los patrones reconocen el texto que sembraba 1.0.0.
  assert.ok(retiredGuide.split('\n').filter((line) => FIRST_DAY_ONLY.some((pattern) => pattern.test(line))).length >= 3);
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
  const before = await files(root);
  const upgraded = await runUpgrade({ apply: true, targetRoot: root });
  for (const copy of RETIRED_COPIES) assert.equal(await read(root, copy), null, copy);
  const agents = await read(root, 'AGENTS.md');
  assert.ok(Buffer.byteLength(agents) <= 6144);
  assert.doesNotMatch(agents, /Do not select a framework/);
  assert.equal(await read(root, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.equal((await runUpgrade({ check: true, targetRoot: root })).status, 'IN_SYNC');
  await runRollback({ targetRoot: root, transactionId: upgraded.transaction.transactionId });
  assert.deepEqual(await files(root), before);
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

test('una regla propia igual a una vieja se respeta si el archivo no viene de 1.0.0', async (t) => {
  const root = await project(t);
  await put(root, '.project-os/instructions.md', '- Do not auto-delete dead code.\n');
  await runBootstrapOrSync({ command: 'sync', targetRoot: root });
  assert.match(await read(root, 'AGENTS.md'), /- Do not auto-delete dead code\.\n$/);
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
