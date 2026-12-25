import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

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
