import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { documentedVersionFailures, versionedDocuments } from '../scripts/documented-versions.mjs';
import { eolRemedy, nonCanonicalEolEntries } from '../scripts/release-lib.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('todo binario versionado está declarado en .gitattributes', () => {
  const output = execFileSync('git', ['ls-files', '--eol'], { cwd: packageRoot, encoding: 'utf8' });
  assert.ok(output.includes('README.md'));
  assert.deepEqual(nonCanonicalEolEntries(output).filter((entry) => entry.worktreeEol === '-text'), []);
});

test('empacar dice cómo declarar un binario y no pide una copia nueva', () => {
  const binary = nonCanonicalEolEntries('i/-text w/-text attr/text=auto eol=lf \tdocs/manual.pdf');
  assert.match(eolRemedy(binary), /\.gitattributes.*\*\.pdf -text/);
  assert.doesNotMatch(eolRemedy(binary), /clone/);
  assert.match(eolRemedy([{ path: 'README.md', worktreeEol: 'crlf' }]), /worktree\/clone fresca/);
  assert.match(eolRemedy([{ path: 'README.md', worktreeEol: 'crlf' }, ...binary]), /\.gitattributes/);
});

test('la CI empaca la release en cada PR, en un solo trabajo exigido', async () => {
  const ci = await readFile(path.join(packageRoot, '.github', 'workflows', 'ci.yml'), 'utf8');
  const { scripts } = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
  const job = ci.match(/^  dependency-audit:\r?\n(?:(?: {4}.*)?\r?\n)+/m)?.[0] ?? '';
  assert.match(job, /^        run: npm run pack:verify\r?$/m);
  assert.doesNotMatch(job, /^ +(?:- )?(?:if|continue-on-error):/m);
  assert.equal(scripts['pack:verify'], 'node ./scripts/pack-release.mjs --dry-run');
  assert.equal(ci.split('npm run pack:verify').length, 2);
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
  const documents = await versionedDocuments(packageRoot);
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
      await cp(path.join(packageRoot, name), path.join(fixture, name), { recursive: true });
    }
    const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
    await writeFile(path.join(fixture, 'package.json'), JSON.stringify({ ...manifest, version: '99.0.0' }));
    const result = spawnSync(process.execPath, [path.join(fixture, 'scripts/check-docs.mjs')], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CHANGELOG\.md: falta «## 99\.0\.0 - fecha»/);
    assert.match(result.stderr, /docs\/CLI_GUIDE\.md: create-project-engineering-os@\S+ != 99\.0\.0/);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
