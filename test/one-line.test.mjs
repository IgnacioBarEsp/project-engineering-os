import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';

import { sha256 } from '../src/hash.mjs';
import { buildReport, check, formatHuman } from '../src/debt/report.mjs';
import { change, LAUNCHER, project, TIMEOUT } from './archive-closes/helpers.mjs';

const READY = ['readiness-check', '--change', 'ver', '--phase'];
const CONTROLS = [
  ['sync', '--check'], ['sync'], ['upgrade', '--check'], ['gate'], ['gate', '--staged'], ['opsx-check'], ['debt', 'check'],
  [...READY, 'propose'], [...READY, 'archive'], ['hooks'],
];

function finished() {
  const web = project();
  // Con un lock como el que escribe npm, que es el que lee `upgrade`.
  const { packages } = JSON.parse(web.read('package-lock.json'));
  web.write('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...packages } }));
  assert.equal(web.node(LAUNCHER, 'upgrade', '--apply').status, 0);
  web.commit();
  web.git('checkout', '-q', '-b', 'trabajo');
  change(web);
  const proposal = 'openspec/changes/ver/proposal.md';
  web.write(proposal, web.read(proposal) + '\n## Referencias\nSin notas locales. Guía oficial instalada.\n');
  assert.equal(web.node(LAUNCHER, 'hooks').status, 0);
  return web;
}

// Lo que el control sabe, en --json, contra lo que enseña.
function compared(web, ...args) {
  const text = web.node(LAUNCHER, ...args);
  const json = web.node(LAUNCHER, ...args, '--json');
  assert.equal(text.status, json.status, text.out);
  const report = JSON.parse(json.out);
  const all = report.checks ?? report.results;
  const [first] = text.out.split('\n');
  for (const status of ['PASS', 'FAIL', 'WARN']) assert.ok(first.includes(`${status} ${all.filter((item) => item.status === status).length}`), text.out);
  assert.doesNotMatch(text.out, /^(?:\[(?:PASS|SKIP)\]|PASS |SKIP )/m, 'lo que está bien solo se cuenta');
  return { ...text, all, loud: all.filter(({ status }) => ['FAIL', 'WARN'].includes(status)) };
}

test('con todo en verde, cada control dice una línea (P4)', TIMEOUT, () => {
  const web = finished();
  for (const args of CONTROLS) {
    const { out, status } = web.node(LAUNCHER, ...args);
    assert.equal(status, 0, out);
    assert.match(out, /^[^\n]+\n$/, args.join(' '));
  }
  assert.equal(web.npm('project-os:check').out.trimEnd().split('\n').length, 3, 'uno por control');
});

test('un aviso o un fallo sale entero, y lo que está bien solo se cuenta (P4)', TIMEOUT, () => {
  const web = finished();
  const doctor = compared(web, 'doctor');
  assert.ok(doctor.loud.length > 0, 'doctor siempre avisa de lo que no puede probar');
  for (const { cause, evidence, id, profile, remediation, status, summary } of doctor.loud) {
    assert.ok(doctor.out.includes(`[${status}] ${id} (${profile})\n  ${summary}\n  Causa: ${cause}\n  Evidencia: ${JSON.stringify(evidence)}\n  Recuperación: ${remediation}\n`), id);
  }

  rmSync(web.at('.claude/commands/opsx/propose.md'));
  const opsx = compared(web, 'opsx-check');
  assert.equal(opsx.status, 1);
  for (const { id, remediation, summary } of opsx.loud) assert.ok(opsx.out.includes(`[FAIL] ${id}: ${summary}\n  Recuperación: ${remediation}\n`), opsx.out);

  web.write('openspec/changes/ver/proposal.md', web.read('openspec/changes/ver/proposal.md').replace('## Qué no', '## Otra'));
  const ready = compared(web, ...READY, 'propose');
  assert.equal(ready.status, 1);
  for (const { cause, id, remediation } of ready.loud) assert.ok(ready.out.includes(`[FAIL] ${id}: ${cause}\n      Qué hacer: ${remediation}\n`), ready.out);

  web.write('.project-os/debt/registry.json', '{}\n');
  const debt = compared(web, 'debt', 'check');
  assert.equal(debt.status, 1);
  for (const { id, summary } of debt.loud) assert.ok(debt.out.includes(`FAIL  ${id}: ${summary}`), debt.out);

  web.write('.project-os/instructions.md', 'Nada de anuncios.\n');
  const sync = web.node(LAUNCHER, 'sync', '--check');
  assert.equal(sync.status, 1);
  assert.match(sync.out, /^\[DRIFT\] sync\nModo: check\nMutación: no\nPlan: .*update=1.*\n[^]*AGENTS\.md/);
});

test('lo que la deuda hizo o recomienda se sigue leyendo aunque esté bien', () => {
  const said = (command) => formatHuman(buildReport(command, [check('capture', 'PASS', 'Assessment capturado.')]));
  assert.equal(said('capture'), 'project-os debt capture: PASS\nPASS  capture: Assessment capturado.');
  assert.equal(said('check'), 'project-os debt check: PASS · PASS 1 · FAIL 0 · WARN 0 · SKIP 0');
  assert.equal(said('gate:pre-archive'), 'project-os debt gate:pre-archive: PASS · PASS 1 · FAIL 0 · WARN 0 · SKIP 0');
});

test('doctor conserva el fallo autenticado aunque el arranque pase (P4)', TIMEOUT, () => {
  const web = finished();
  const config = JSON.stringify({ servers: [{ id: 'fixture' }] }) + '\n';
  web.write('.project-os/mcp.json', config);
  const receipt = { schemaVersion: '1.0.0', configHash: sha256(config) };
  web.write('.project-os/evidence/mcp-startup.json', JSON.stringify({ ...receipt, status: 'PASS' }));
  web.write('.project-os/evidence/mcp-smoke.json', JSON.stringify({ ...receipt, status: 'FAIL' }));
  const doctor = compared(web, 'doctor');
  assert.equal(doctor.all.find(r => r.id === 'mcp.startup').status, 'PASS');
  const failure = doctor.loud.find(r => r.id === 'mcp.auth-smoke');
  assert.equal(failure.status, 'FAIL');
  assert.match(failure.cause, /PASS explícito/);
  assert.equal(doctor.status, 1);
  assert.ok(doctor.out.includes('[FAIL] mcp.auth-smoke'));
  for (const detail of [failure.cause, failure.remediation]) assert.ok(doctor.out.includes(detail));
});
