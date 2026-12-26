#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Case-insensitive: on Windows, where the app is built, apps/Companion is the same folder.
// Its tests are the exception: verify-app-artifact.mjs keeps them out of the installer, and a core change may have to edit one.
const APP_PATHS = [':(icase)apps/companion', ':(icase).github/workflows/companion-release.yml', ':(exclude,icase)apps/companion/qa'];

// HEAD^1 is the base of a pull request's merge commit. After a merge or a squash it is the previous main.
export function changedAppFiles(root, spawn = spawnSync) {
  const diff = spawn('git', ['diff', '--name-only', 'HEAD^1', 'HEAD', '--', ...APP_PATHS], {
    cwd: root, encoding: 'utf8', windowsHide: true,
  });
  if (diff.status !== 0) throw new Error(`cannot tell what changed: ${diff.error?.message ?? diff.stderr}`);
  return diff.stdout.split('\n').filter(Boolean);
}

export function companionAudit({ root, baseRef, spawn = spawnSync }) {
  const changed = changedAppFiles(root, spawn);
  const audit = spawn('npm run audit', {
    cwd: path.join(root, 'apps', 'companion'), shell: true, stdio: 'inherit', windowsHide: true,
  });
  if (audit.status === 0) return { exitCode: 0, message: 'PASS Companion dependency audit' };
  const finding = 'Companion dependency audit is not clean';
  if (changed.length > 0) {
    return { exitCode: 1, message: `::error::${finding} and this change touches the app: ${changed.slice(0, 5).join(', ')}` };
  }
  // A stacked pull request hides what its base already carries, and its result survives a retarget to main.
  if (baseRef && baseRef !== 'main') {
    return { exitCode: 1, message: `::error::${finding} and the base is ${baseRef}: only a pull request to main shows every change` };
  }
  return { exitCode: 0, message: `::warning::${finding}. It blocks app changes and app releases, not this one.` };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const { exitCode, message } = companionAudit({ root: packageRoot, baseRef: process.env.GITHUB_BASE_REF });
  console.log(message);
  process.exitCode = exitCode;
}
