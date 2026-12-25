import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { cp, readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  GUIDANCE_FILES, documentedVersionFailures, guidanceContractFailures, inspectPublicGuidance, versionedDocuments,
} from '../scripts/public-guidance.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = Object.fromEntries(await Promise.all(GUIDANCE_FILES.map(async name => [name, await readFile(path.join(root, name), 'utf8')])));
const hash = createHash('sha256').update(await readFile(path.join(root, 'docs/assets/companion-current-home.png'))).digest('hex');
test('public routes, current source and published download remain distinguishable', async () => {
  assert.deepEqual(await inspectPublicGuidance(root), []);
});
for (const [name, file, mutate, expected] of [
  ['CLI promoted ahead of Companion', 'README.md', text => '```sh\nexample\n```\n' + text, 'companion-first'],
  ['download differs from recorded release', 'README.md', text => text.replaceAll(/companion-v\d+\.\d+\.\d+/g, 'companion-v99.0.0'), 'release identity'],
  ['missing technical route', 'README.md', text => text.replaceAll('docs/CLI_GUIDE.md', 'docs/README.md'), 'entry docs/CLI_GUIDE.md'],
  ['capture presented without its limit', 'README.md', text => text.replaceAll('No es una captura del instalador', 'Captura'), 'visible capture qualifier'],
  ['capture has no immutable source', 'docs/companion/SCREENSHOTS.md', text => text.replace(/\/tree\/[a-f0-9]{40}/, '/tree/main'), 'capture provenance'],
  ['browser capture declared as real window', 'docs/companion/SCREENSHOTS.md', text => text.replaceAll('ventana real de la aplicación', 'renderer real en navegador'), 'capture provenance'],
  ['integrated source presented as delivered', 'docs/PROJECT_STATUS.md', text => text.replaceAll('página final y publicación pendientes', 'página final publicada'), 'delivery distinction'],
]) {
  test(`rejects ${name}`, () => {
    assert.ok(guidanceContractFailures({ ...files, [file]: mutate(files[file]) }, hash).includes(expected));
  });
}
test('rejects altered image bytes', () => {
  assert.ok(guidanceContractFailures(files, '0'.repeat(64)).includes('capture hash'));
});
test('reports broken local links and missing surfaces', async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'peos-public-guidance-'));
  try {
    await writeFile(path.join(fixture, 'README.md'), '[Missing](missing.md)\n[Malformed](%nothex)\n[Outside](../outside.md)');
    const failures = await inspectPublicGuidance(fixture);
    assert.ok(failures.includes('link README.md: missing.md'));
    assert.ok(failures.includes('missing docs/USER_GUIDE.md'));
    assert.ok(failures.includes('invalid link encoding README.md: %nothex'));
    assert.ok(failures.includes('outside link README.md'));
  } finally { await rm(fixture, { recursive: true, force: true }); }
});

const command = (version) => `npx --yes create-project-engineering-os@${version} bootstrap --target .`;
const preparing = '# Changelog\n\n## Unreleased\n\n- Algo nuevo.\n\n## 2.1.0 - 2026-01-01\n';
const releasing = '# Changelog\n\n## Unreleased\n\n## 2.1.0 - 2026-01-01\n';
const guide = (version, changelog, file = 'docs/CLI_GUIDE.md') => (
  documentedVersionFailures({ [file]: command(version) }, '2.1.0', changelog));

test('al publicar, cada comando de los documentos nombra la versión que sale', () => {
  assert.deepEqual(guide('2.1.0', releasing), []);
  for (const other of ['2.0.9', '2.2.0', '10.0.0']) {
    assert.deepEqual(guide(other, releasing), [`docs/CLI_GUIDE.md: create-project-engineering-os@${other} != 2.1.0`]);
  }
  assert.deepEqual(guide('2.1.0', '# Changelog\n\n## Unreleased\n\n## 2.0.0 - 2025-01-01\n'), [
    'CHANGELOG.md: falta «## 2.1.0 - fecha»',
  ]);
});

test('entre publicaciones un documento puede nombrar la versión que viene, no una vieja', () => {
  for (const next of ['2.1.0', '2.2.0', '10.0.0']) assert.deepEqual(guide(next, preparing), []);
  assert.deepEqual(guide('2.0.9', preparing), ['docs/CLI_GUIDE.md: create-project-engineering-os@2.0.9 != 2.1.0']);
  assert.deepEqual(guide('2.2.0', preparing, 'README.md'), ['README.md: create-project-engineering-os@2.2.0 != 2.1.0']);
});

test('consultar una versión vieja no es instalarla', () => {
  assert.deepEqual(documentedVersionFailures({
    'docs/a.md': 'npm view create-project-engineering-os@0.1.6 dependencies',
  }, '2.1.0', releasing), []);
});

test('check:docs mira todos los documentos salvo la evidencia fechada de Companion', async () => {
  const documents = await versionedDocuments(root);
  for (const file of ['README.md', 'docs/CLI_GUIDE.md', 'docs/EXISTING_PROJECTS.md', 'docs/architecture/VERSIONING.md']) {
    assert.ok(documents[file], file);
  }
  assert.equal(documents['docs/companion/EVIDENCE.md'], undefined);
});

test('check:docs falla si se sube la versión y se olvida un documento o el registro', async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'peos-forgotten-version-'));
  try {
    await mkdir(path.join(fixture, 'docs'));
    for (const name of ['scripts', 'src', 'blueprint', 'README.md', 'CHANGELOG.md', 'docs/CLI_GUIDE.md']) {
      await cp(path.join(root, name), path.join(fixture, name), { recursive: true });
    }
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    await writeFile(path.join(fixture, 'package.json'), JSON.stringify({ ...manifest, version: '99.0.0' }));
    const result = spawnSync(process.execPath, [path.join(fixture, 'scripts/check-docs.mjs')], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CHANGELOG\.md: falta «## 99\.0\.0 - fecha»/);
    assert.match(result.stderr, /docs\/CLI_GUIDE\.md: create-project-engineering-os@\S+ != 99\.0\.0/);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
