#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_PATHS = ['apps/companion', '.github/workflows/companion-release.yml'];

export function decideCompanionAudit({ auditStatus, changedFiles }) {
  if (auditStatus === 0) return { exitCode: 0, message: 'PASS Companion dependency audit' };
  const finding = 'Companion dependency audit is not clean';
  return changedFiles.length > 0
    ? { exitCode: 1, message: `::error::${finding} and this change touches the app: ${changedFiles.slice(0, 5).join(', ')}` }
    : { exitCode: 0, message: `::warning::${finding}. It blocks app changes and app releases, not this one.` };
}

// HEAD^1 is the base of a pull request's merge commit, and the previous main tip after a merge.
export function changedAppFiles(root, spawn = spawnSync) {
  const diff = spawn('git', ['diff', '--name-only', 'HEAD^1', 'HEAD', '--', ...APP_PATHS], {
    cwd: root, encoding: 'utf8', windowsHide: true,
  });
  if (diff.status !== 0) throw new Error(`cannot tell what changed: ${diff.error?.message ?? diff.stderr}`);
  return diff.stdout.split('\n').filter(Boolean);
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const changedFiles = changedAppFiles(packageRoot);
  const audit = spawnSync('npm run audit', {
    cwd: path.join(packageRoot, 'apps', 'companion'), shell: true, stdio: 'inherit', windowsHide: true,
  });
  const { exitCode, message } = decideCompanionAudit({ auditStatus: audit.status, changedFiles });
  console.log(message);
  process.exitCode = exitCode;
}
