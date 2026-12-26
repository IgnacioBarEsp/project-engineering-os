import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { pathToFileURL } from 'node:url';

import { PACKAGE_ROOT } from '../../src/constants.mjs';
import { collectReadinessReport } from '../../src/readiness.mjs';

const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-readiness-'));
after(() => rmSync(workspace, { force: true, maxRetries: 3, recursive: true }));

// `node --test` y un hook de git dejan variables que cambiarían lo que hacen npm y git aquí.
for (const name of Object.keys(process.env)) if (/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name)) delete process.env[name];

export const OPENSPEC = 'node_modules/@fission-ai/openspec';
export const CHANGE = 'openspec/changes/carrito';
export const TEST_FILE = "import assert from 'node:assert';\nimport test from 'node:test';\n\ntest('suma dos productos', () => { assert.equal(1 + 1, 2); });\n";
export const PROPOSAL = '## Why\nHace falta un total.\n\n## Pedido\n- P1: «un carrito que sume»\n\n## Alcance\n- `src/cart`\n- `test/cart.test.js`\n\n## Criterios\n- Muestra el total.\n\n## Qué no\n- Descuentos.\n';
export const SPEC = '## Purpose\nEnseña a quien compra qué lleva en el carrito y cuánto suma en total.\n\n## ADDED Requirements\n\n### Requirement: Total\nThe cart SHALL show the total.\n\n#### Scenario: Two products (P1)\n- **WHEN** there are two products\n- **THEN** it shows the total\n- **PRUEBA** `test/cart.test.js` :: suma dos productos\n';
let count = 0;

/** Un proyecto con git en una rama de trabajo, sin remoto, y con la OpenSpec real detrás de su entrada local. */
export function project(files = {}) {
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
export function finished(files) {
  const web = project(files);
  web.write(`${CHANGE}/proposal.md`, PROPOSAL);
  web.write(`${CHANGE}/specs/cart/spec.md`, SPEC);
  web.write(`${CHANGE}/tasks.md`, '- [x] 1.1 Total\n');
  web.write('src/cart/total.js', 'export const total = (items) => items.length;\n');
  web.write('test/cart.test.js', TEST_FILE);
  return web;
}

export const find = (report, id) => report.results.find((entry) => entry.id === id);
export const failures = (report) => report.results.filter(({ status }) => status === 'FAIL').map(({ id }) => id);

export const expectFail = (report, ...ids) => {
  assert.equal(report.verdict, 'FAIL', JSON.stringify(report.results, null, 1));
  assert.deepEqual(failures(report), ids);
};

export const expectPass = (report) => assert.equal(report.verdict, 'PASS', JSON.stringify(report.results, null, 1));
