import assert from 'node:assert/strict';
import { checkLandingJob } from '../scripts/release-workflow-policy.mjs';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';

test('CLI distribution is independent of the retired desktop application', () => {
  const root = new URL('../', import.meta.url);
  for (const file of ['apps/companion/package.json', '.github/workflows/companion-release.yml']) {
    assert.equal(existsSync(new URL(file, root)), false, file);
  }
  const ci = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
  assert.deepEqual(checkLandingJob(ci), []);
  for (const mutation of [
    ci.replace('node verify-landing.mjs', 'echo skipped'),
    ci.replace('needs.landing.result', 'needs.matrix.result'),
    ci.replace('test "$LANDING_RESULT"', 'echo "$LANDING_RESULT"'),
    ci.replace('  landing:', '  landing:\n    if: false'),
    ci.replace('  landing:', '  landing:\n    continue-on-error: true'),
  ]) assert.ok(checkLandingJob(mutation).length);
  assert.doesNotMatch(ci, /companion/i);
  assert.ok(ci.includes('needs: [matrix, acceptance, dependency-audit, landing]'));
});
