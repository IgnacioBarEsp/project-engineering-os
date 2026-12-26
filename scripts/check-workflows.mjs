#!/usr/bin/env node

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  checkAcceptanceJob, checkCompanionReleaseAudit, checkReleaseWorkflow, checkPinnedClient, checkPublishedVerificationWorkflow,
  checkTestMatrix,
} from './release-workflow-policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowRoots = [
  path.join(root, '.github', 'workflows'),
  path.join(root, 'blueprint', 'core', 'github', 'workflows'),
];
const failures = [];
let count = 0;
for (const workflowRoot of workflowRoots) {
  const files = (await readdir(workflowRoot)).filter((file) => /\.ya?ml$/.test(file));
  count += files.length;
  for (const file of files) {
    const label = path.relative(root, path.join(workflowRoot, file)).split(path.sep).join('/');
    const content = await readFile(path.join(workflowRoot, file), 'utf8');
    if (content.includes('pull_request_target:')) failures.push(`${label}: pull_request_target`);
    for (const match of content.matchAll(/uses:\s*([^\s#]+)/g)) {
      const reference = match[1];
      const at = reference.lastIndexOf('@');
      const revision = at >= 0 ? reference.slice(at + 1) : '';
      if (!/^[0-9a-f]{40}$/.test(revision)) failures.push(`${label}: ${reference}`);
    }
    if (!/^permissions:/m.test(content)) failures.push(`${label}: permissions missing`);
  }
}
const releaseWorkflow = await readFile(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
const ciWorkflow = await readFile(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const { scripts } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const companionReleaseWorkflow = await readFile(path.join(root, '.github', 'workflows', 'companion-release.yml'), 'utf8');
const publishedWorkflow = await readFile(path.join(root, '.github', 'workflows', 'verify-published.yml'), 'utf8');
failures.push(...checkPublishedVerificationWorkflow(publishedWorkflow)
  .map((message) => `.github/workflows/verify-published.yml: ${message}`));
failures.push(...[...checkPinnedClient(ciWorkflow, 5), ...checkAcceptanceJob(ciWorkflow, scripts.acceptance),
  ...checkTestMatrix(ciWorkflow, scripts.check)].map((message) => `.github/workflows/ci.yml: ${message}`));
if (
  !ciWorkflow.includes('dependency-audit:')
  || !ciWorkflow.includes('run: npm run check:audit')
  || !ciWorkflow.includes('needs: [matrix, acceptance, dependency-audit, companion, companion-audit]')
  || !ciWorkflow.includes('MATRIX_RESULT: ${{ needs.matrix.result }}')
  || !ciWorkflow.includes('test "$MATRIX_RESULT" = "success"')
  || !ciWorkflow.includes('  AUDIT_RESULT: ${{ needs.dependency-audit.result }}')
  || !ciWorkflow.includes('test "$AUDIT_RESULT" = "success"')
  || !ciWorkflow.includes('COMPANION_RESULT: ${{ needs.companion.result }}')
  || !ciWorkflow.includes('test "$COMPANION_RESULT" = "success"')
  || !/^        run: node scripts\/check-companion-audit\.mjs$/m.test(ciWorkflow)
  || !ciWorkflow.includes('COMPANION_AUDIT_RESULT: ${{ needs.companion-audit.result }}')
  || !ciWorkflow.includes('test "$COMPANION_AUDIT_RESULT" = "success"')
) {
  failures.push('.github/workflows/ci.yml: dependency audit required gate missing');
}
// A skipped required check counts as passed, and a tolerated failure hides one.
if (!/^  required:\r?\n    name: CI \/ required\r?\n    if: \$\{\{ always\(\) \}\}$/m.test(ciWorkflow) || ciWorkflow.includes('continue-on-error')) {
  failures.push('.github/workflows/ci.yml: the required check can be skipped or tolerate a failure');
}
// Any other rule could cancel a run of main, or let two pull requests with the same branch name cancel each other.
if (
  !/^concurrency:\r?\n  group: ci-\$\{\{ github\.event\.pull_request\.number \|\| github\.run_id \}\}\r?\n  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}\r?\n\r?\n/m.test(ciWorkflow)
  || ciWorkflow.match(/concurrency:/g).length !== 1
) {
  failures.push('.github/workflows/ci.yml: only a newer commit of the same pull request may cancel a run, never one of main');
}
failures.push(...checkCompanionReleaseAudit(companionReleaseWorkflow)
  .map((message) => `.github/workflows/companion-release.yml: ${message}`));
for (const failure of checkReleaseWorkflow(releaseWorkflow)) {
  failures.push(`.github/workflows/release.yml: ${failure}`);
}
if (failures.length > 0) {
  process.stderr.write(`FAIL workflows: ${failures.join(', ')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`PASS workflows ${count}\n`);
}
