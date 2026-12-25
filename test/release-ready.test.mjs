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
});

test('un texto en UTF-16 se guarda en UTF-8, y con un CRLF a la vez salen los dos consejos una sola vez', () => {
  const utf16 = nonCanonicalEolEntries('i/-text w/-text attr/text=auto eol=lf \tdocs/notas.md');
  assert.match(eolRemedy(utf16), /si es texto, guárdalo en UTF-8/);
  const crlf = [{ path: 'README.md', worktreeEol: 'crlf' }, { path: 'LICENSE', worktreeEol: 'crlf' }];
  assert.doesNotMatch(eolRemedy(crlf), /UTF-8|\.gitattributes/);
  for (const both of [[...crlf, ...utf16], [...utf16, ...crlf]]) {
    assert.equal(eolRemedy(both).split('guárdalo en UTF-8').length, 2);
    assert.equal(eolRemedy(both).split('clone fresca').length, 2);
  }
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
});

test('la versión de package.json encabeza el registro; no basta con que aparezca más abajo', () => {
  const head = (...versions) => guide('2.1.0', ['# Changelog', '## Unreleased', ...versions.map((version) => (
    `## ${version} - 2026-01-01`))].join('\n\n'));
  assert.deepEqual(head('2.1.0', '2.0.0'), []);
  for (const [versions, first] of [[['2.2.0', '2.1.0'], '2.2.0'], [['2.0.0'], '2.0.0'], [[], 'ninguna']]) {
    assert.deepEqual(head(...versions), [`CHANGELOG.md: versión que encabeza el registro: ${first}; package.json: 2.1.0`]);
  }
});

test('entre publicaciones un documento puede nombrar la versión que viene, no una vieja', () => {
  for (const next of ['2.1.0', '2.2.0', '10.0.0']) assert.deepEqual(guide(next, preparing), []);
  assert.deepEqual(guide('2.0.9', preparing), ['docs/CLI_GUIDE.md: create-project-engineering-os@2.0.9 != 2.1.0']);
  assert.deepEqual(guide('2.2.0', preparing, 'README.md'), ['README.md: create-project-engineering-os@2.2.0 != 2.1.0']);
});

test('consultar o retirar una versión vieja no es instalarla', () => {
  for (const line of ['npm view create-project-engineering-os@0.1.6 dependencies',
    'npm deprecate create-project-engineering-os@0.4.0 "Usa la siguiente"']) {
    assert.deepEqual(documentedVersionFailures({ 'docs/RELEASES.md': line }, '2.1.0', releasing), [], line);
  }
  assert.equal(documentedVersionFailures({
    'docs/a.md': 'npm install create-project-engineering-os@0.4.0' }, '2.1.0', releasing).length, 1);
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
    assert.match(result.stderr, /CHANGELOG\.md: versión que encabeza el registro: \S+; package\.json: 99\.0\.0/);
    assert.match(result.stderr, /docs\/CLI_GUIDE\.md: create-project-engineering-os@\S+ != 99\.0\.0/);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
