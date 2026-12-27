import {
  constants as fsConstants,
} from 'node:fs';
import {
  access,
  lstat,
  open,
  realpath,
  stat,
} from 'node:fs/promises';
import {
  dirname,
  isAbsolute,
  posix,
  relative,
  resolve,
  sep,
} from 'node:path';

import { ConstructorError } from './errors.mjs';

export function normalizeRelativePath(input, label = 'ruta') {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new ConstructorError('PATH_INVALID', `${label} debe ser una ruta relativa no vacía.`);
  }

  // En Windows, `C:` a mitad de una ruta cambia a dónde lleva, y `:` abre una parte oculta del archivo: ningún nombre lo trae.
  if (/\0|^[a-zA-Z]:/.test(input) || (process.platform === 'win32' && input.includes(':')) || isAbsolute(input)) {
    throw new ConstructorError('PATH_INVALID', `${label} debe permanecer dentro de su raíz.`, {
      details: input,
    });
  }

  const normalized = posix.normalize(input.replaceAll('\\', '/')).replace(/^\.\//, '');

  if (
    normalized === '.'
    || normalized === '..'
    || normalized.startsWith('../')
    || normalized.startsWith('/')
  ) {
    throw new ConstructorError('PATH_TRAVERSAL', `${label} intenta salir de su raíz.`, {
      details: input,
      remediation: 'Use una ruta relativa sin segmentos "..".',
    });
  }

  return normalized;
}

export function resolveInside(root, relativePath, label = 'ruta') {
  const normalized = normalizeRelativePath(relativePath, label);
  const rootResolved = resolve(root);
  const destination = resolve(rootResolved, normalized);
  const back = relative(rootResolved, destination);

  if (back === '..' || back.startsWith(`..${sep}`) || isAbsolute(back)) {
    throw new ConstructorError('PATH_TRAVERSAL', `${label} intenta salir de su raíz.`, {
      details: normalized,
    });
  }

  return destination;
}

function normalizedComparable(path) {
  const resolved = resolve(path);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isInside(root, candidate) {
  const rootComparable = normalizedComparable(root);
  const candidateComparable = normalizedComparable(candidate);
  const suffix = candidateComparable.slice(rootComparable.length);
  return (
    candidateComparable === rootComparable
    || suffix.startsWith(sep)
  );
}

// Windows y macOS llegan a `.git` también con mayúsculas, `git~1`, `:`, puntos o espacios al final y letras invisibles.
const isGitFolder = (name) => /^(?:\.git|git~\d+)[. ]*(?::|$)/i.test(name.replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, ''));

export async function assertExistingPathInsideRoot(root, candidate, label) {
  let stats;

  try {
    stats = await lstat(candidate);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      return;
    }
    throw error;
  }

  if (stats.isSymbolicLink()) {
    const resolvedLink = await realpath(candidate);
    const resolvedRoot = await realpath(root);
    if (!isInside(resolvedRoot, resolvedLink) || relative(resolvedRoot, resolvedLink).split(sep).some(isGitFolder)) {
      throw new ConstructorError('SYMLINK_ESCAPE', `${label} apunta fuera del repositorio o a su carpeta .git.`, {
        details: candidate,
        remediation: 'Retire el enlace simbólico o seleccione otro destino.',
      });
    }
  }
}

// Lo que no puede salir del proyecto tampoco entra en `.git`: ahí se decide qué programas corre Git.
export async function assertNoSymlinkEscape(root, ...relativePaths) {
  const targets = relativePaths.map((path) => normalizeRelativePath(path));
  for (const target of new Set(targets.flatMap((path) => [...parentDirectories(path).reverse(), path]))) {
    if (isGitFolder(posix.basename(target))) {
      throw new ConstructorError('PATH_IN_GIT', `${target} es la carpeta interna de Git, y PEOS no escribe ahí.`);
    }
    await assertExistingPathInsideRoot(root, resolveInside(root, target), target);
  }
}

async function readBoundedHandle(handle, maxBytes, label = 'archivo') {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new TypeError('maxBytes debe ser un entero seguro no negativo.');
  }
  const metadata = await handle.stat();
  if (!metadata.isFile()) {
    const error = new Error(`${label} no es un archivo regular.`);
    error.code = 'EVIDENCE_NOT_REGULAR';
    throw error;
  }
  if (metadata.size > maxBytes) {
    const error = new Error(`${label} excede el límite de lectura.`);
    error.code = 'EVIDENCE_SIZE_LIMIT';
    throw error;
  }

  // Read at most maxBytes + 1 even if a concurrently modified file grows
  // after fstat. The extra byte distinguishes an exact-limit file from one
  // that crossed the limit during the read.
  const buffer = Buffer.alloc(maxBytes + 1);
  let bytesRead = 0;
  while (bytesRead < buffer.length) {
    const result = await handle.read(
      buffer,
      bytesRead,
      buffer.length - bytesRead,
      bytesRead,
    );
    if (result.bytesRead === 0) break;
    bytesRead += result.bytesRead;
  }
  if (bytesRead > maxBytes) {
    const error = new Error(`${label} excede el límite de lectura.`);
    error.code = 'EVIDENCE_SIZE_LIMIT';
    throw error;
  }
  return buffer.subarray(0, bytesRead);
}

export async function readBoundedFile(absolutePath, maxBytes, label = 'archivo') {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new TypeError('maxBytes debe ser un entero seguro no negativo.');
  }
  // Reject stable special files before opening them: opening a FIFO for
  // reading can otherwise wait indefinitely before fstat gets a chance to
  // reject it. O_NONBLOCK also closes that wait if the path changes to a FIFO
  // between this check and open on POSIX systems.
  const metadata = await stat(absolutePath);
  if (!metadata.isFile()) {
    const error = new Error(`${label} no es un archivo regular.`);
    error.code = 'EVIDENCE_NOT_REGULAR';
    throw error;
  }
  const flags = process.platform === 'win32'
    ? fsConstants.O_RDONLY
    : fsConstants.O_RDONLY | fsConstants.O_NONBLOCK;
  const handle = await open(absolutePath, flags);
  try {
    return await readBoundedHandle(handle, maxBytes, label);
  } finally {
    await handle.close();
  }
}

export const pathsInternals = Object.freeze({ readBoundedHandle });

export async function pathExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function parentDirectories(relativePath) {
  const result = [];
  let cursor = posix.dirname(normalizeRelativePath(relativePath));
  while (cursor !== '.' && cursor !== '/') {
    result.push(cursor);
    cursor = posix.dirname(cursor);
  }
  return result;
}
