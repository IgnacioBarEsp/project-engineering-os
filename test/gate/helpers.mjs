import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { gateText, runGate } from '../../src/gate.mjs';

export const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const cli = path.join(packageRoot, 'bin', 'project-os.mjs');
export const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-gate-'));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));

// Un hook de git o el propio `node --test` dejan variables que cambiarían lo que hacen git y npm aquí.
export const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name)));

for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];

export const COMPONENTS = ['Boton', 'Tarjeta', 'Menu', 'Pie', 'Hero'];
export const lines = (count, text = 'linea') => `${Array.from({ length: count }, (_, index) => `${text} ${index}`).join('\n')}\n`;
export const component = (name) => `${Array.from({ length: 20 }, (_, index) => `export const ${name}${index}=${index};`).join('\n')}\n`;
export const SCENARIO = '#### Scenario: suma (P1)\n- **WHEN** hay dos productos\n- **THEN** muestra el total\n- **PRUEBA** `test/cart.test.js` :: suma dos productos\n';
export const TEST_FILE = "test('suma dos productos', () => {});\n";
export let count = 0;

export function open(root) {
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd: root, encoding: 'utf8', env });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  const read = (file) => readFileSync(path.join(root, file), 'utf8');
  const change = (id, scope, { request = '- P1: «carrito que sume»', scenarios = SCENARIO, folder = id } = {}) => {
    write(`openspec/changes/${folder}/proposal.md`, `## Why\nx\n\n## Pedido\n${request}\n\n## Alcance\n${scope.map((item) => `- \`${item}\``).join('\n')}\n\n## What Changes\n- x\n`);
    write(`openspec/changes/${folder}/specs/cart/spec.md`, `## ADDED Requirements\n\n### Requirement: Suma\nThe system SHALL sum.\n\n${scenarios}`);
  };
  return {
    change,
    commit: (message = 'c') => { git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); },
    git,
    read,
    root,
    write,
    // `status` es el veredicto, o el código del error cuando la compuerta no pudo comparar.
    gate: async (options = {}) => {
      const result = await runGate({ targetRoot: root, ...options });
      const { fallas, veredicto } = result;
      return { ...result, status: veredicto === 'NO_EVALUADA' ? fallas[0].codigo : veredicto, text: gateText(result) };
    },
  };
}

function create({ branch = 'trabajo', commit = true, scripts = { test: 'node -e 0' } } = {}) {
  const root = path.join(workspace, `r${count += 1}`);
  mkdirSync(root, { recursive: true });
  const repo = open(root);
  repo.git('init', '-q', '-b', 'main');
  repo.git('config', 'core.autocrlf', 'false');
  repo.write('package.json', `${JSON.stringify({ name: 'web', scripts })}\n`);
  repo.write('README.md', '# web\n');
  repo.write('.gitignore', 'node_modules\n');
  for (const name of COMPONENTS) repo.write(`src/components/${name}.tsx`, component(name));
  if (commit) {
    repo.commit('base');
    if (branch !== 'main') repo.git('checkout', '-qb', branch);
  }
  return repo;
}

const template = create();

export function repository(options) {
  if (options) return create(options);
  const root = path.join(workspace, `r${count += 1}`);
  cpSync(template.root, root, { recursive: true });
  return open(root);
}

export function expect(result, status, ...fragments) {
  assert.equal(result.status, status, result.text);
  for (const fragment of fragments) assert.match(result.text, fragment);
}

export function clean(result) {
  expect(result, 'PASA');
  assert.deepEqual(result.avisos, []);
}

export function runCommand(root, ...args) {
  return spawnSync(process.execPath, [cli, 'gate', '--target', root, ...args], { cwd: root, encoding: 'utf8', env });
}

export const site = (scripts, name = 'site') => JSON.stringify({ name, scripts });
export const [GREEN, RED] = ['node -e 0', 'node -e "process.exit(3)"'];
