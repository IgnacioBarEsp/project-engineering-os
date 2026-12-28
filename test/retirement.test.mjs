import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';

test('CLI distribution is independent of the retired desktop application', () => {
  const root = new URL('../', import.meta.url);
  for (const file of ['apps/companion/package.json', '.github/workflows/companion-release.yml']) {
    assert.equal(existsSync(new URL(file, root)), false, file);
  }
  const ci = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
  assert.doesNotMatch(ci, /companion/i);
  assert.ok(ci.includes('needs: [matrix, acceptance, dependency-audit]'));
});
