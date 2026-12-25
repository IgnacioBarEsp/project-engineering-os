import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

export function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

export async function exists(absolute) {
  try {
    await access(absolute);
    return true;
  } catch {
    return false;
  }
}

// En un hook o en `rebase --exec`, Git exporta GIT_DIR: con él, cualquier `git` iría al repositorio de quien corre esto.
export const withoutGit = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^GIT_/i.test(name)));

export async function resolveNpmCli() {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(
      path.dirname(path.dirname(process.execPath)),
      'lib',
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    ),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
  throw new Error('No se pudo resolver npm-cli.js.');
}

export async function readJson(absolute) {
  return JSON.parse(await readFile(absolute, 'utf8'));
}

export function assertSemver(version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Versión SemVer inválida: ${version}`);
  }
}

export function assertStableReleaseVersion(version) {
  assertSemver(version);
  if (version.includes('-')) {
    throw new Error('El flujo de publicación actual solo admite versiones estables; no admite prereleases.');
  }
}

export function nonCanonicalEolEntries(output) {
  return output
    .split(/\r?\n/)
    .map((line) => line.match(/^i\/(\S+)\s+w\/(\S+)\s+attr\/([^\t]+)\t(.+)$/))
    .filter(Boolean)
    .filter((match) => /\beol=lf\b/.test(match[3])
      && !((match[1] === 'lf' && match[2] === 'lf')
        || (match[1] === 'none' && match[2] === 'none')))
    // Immutable tags run their historical tests against this overlaid helper; keep its old result shape.
    .map((match) => ({
      path: match[4],
      worktreeEol: match[2],
    }));
}

// A fresh clone repairs a CRLF, but what Git reads as binary, UTF-16 text included, fails in every clone.
export function eolRemedy(offenders) {
  return [...new Set(offenders.map((entry) => (entry.worktreeEol === '-text'
    ? 'Git lee como binarios los «w/-text»: si es texto, guárdalo en UTF-8; si no, añade su extensión a .gitattributes, por ejemplo «*.pdf -text».'
    : 'Use una worktree/clone fresca del commit; no publique desde un checkout legacy y no reetiquete.')))].join(' ');
}
