import { constants as fsConstants } from 'node:fs';
import {
  access,
  lstat,
  mkdir,
  realpath,
  rmdir,
  stat,
} from 'node:fs/promises';
import { join, posix, resolve, sep } from 'node:path';

import { ConstructorError } from './errors.mjs';
import { parentDirectories, resolveInside } from './paths.mjs';
import { BLOCKED_ADVICE, run } from '../blueprint/core/project-constructor/run.mjs';
import { bare, quoted } from '../blueprint/core/project-constructor/toolchain.mjs';

function samePath(left, right) {
  const normalizedLeft = resolve(left);
  const normalizedRight = resolve(right);
  if (process.platform === 'win32') {
    return normalizedLeft.toLowerCase() === normalizedRight.toLowerCase();
  }
  return normalizedLeft === normalizedRight;
}

// La carpeta de prueba tiene un nombre fijo: si el proceso muere aquí, la siguiente orden la quita.
async function canCreateIn(folder) {
  const probe = join(folder, '.project-constructor-prueba');
  await rmdir(probe).catch(() => {});
  return mkdir(probe).then(() => rmdir(probe)).then(() => true, () => false);
}

export async function preflightTarget(targetRoot, { writable = true } = {}) {
  const target = resolve(targetRoot);
  let stats;

  try {
    stats = await lstat(target);
  } catch (error) {
    throw new ConstructorError('TARGET_MISSING', 'El directorio destino no existe.', {
      details: target,
      remediation: 'Cree el directorio, inicialice Git y vuelva a ejecutar el constructor.',
      cause: error,
    });
  }

  if (!stats.isDirectory()) {
    throw new ConstructorError('TARGET_NOT_DIRECTORY', 'El destino no es un directorio.', {
      details: target,
    });
  }

  if (writable) {
    try {
      await access(target, fsConstants.R_OK | fsConstants.W_OK);
    } catch (error) {
      throw new ConstructorError('TARGET_NOT_WRITABLE', 'El repositorio destino no es escribible.', {
        details: target,
        remediation: 'Corrija permisos o seleccione un repositorio escribible.',
        cause: error,
      });
    }
  } else {
    await access(target, fsConstants.R_OK);
  }

  const git = run('git', ['-C', target, 'rev-parse', '--show-toplevel']);

  if (git.error?.code === 'ENOENT') {
    throw new ConstructorError('GIT_NOT_FOUND', 'Git no está disponible en PATH.', {
      remediation: 'Instale Git y verifique `git --version` antes de reintentar.',
      cause: git.error,
    });
  }
  if (git.error?.code === 'EPERM') {
    throw new ConstructorError('GIT_BLOCKED', 'Windows no dejó abrir Git (EPERM).', { cause: git.error, remediation: BLOCKED_ADVICE });
  }
  if (git.status !== 0) {
    throw new ConstructorError('TARGET_NOT_GIT', 'El destino no es un repositorio Git.', {
      details: git.stderr.trim() || git.stdout.trim(),
      remediation: 'Ejecute `git init` en el destino y vuelva a ejecutar el constructor.',
    });
  }

  const root = git.stdout.trim();
  const [targetReal, gitReal] = await Promise.all([
    realpath(target),
    realpath(root),
  ]);
  if (!samePath(targetReal, gitReal)) {
    throw new ConstructorError(
      'TARGET_NOT_GIT_ROOT',
      'El destino debe ser la raíz del repositorio Git.',
      {
        details: `Git reporta una raíz distinta: ${root}`,
        remediation: 'Pase --target con la raíz exacta del repositorio.',
      },
    );
  }

  if (writable && !samePath(targetReal, target) && !await canCreateIn(target)) {
    throw new ConstructorError('TARGET_LINKED', 'Llegaste al proyecto por un enlace y este sistema no deja crear nada a través de él. No se escribió nada.', {
      remediation: `Repite el comando con la carpeta real: --target ${quoted(targetReal.replaceAll(sep, '/'), '<carpeta>')}`,
    });
  }

  // Un corte muy temprano deja un temporal de atomicWrite: es de PEOS, no trabajo sin guardar.
  const status = run('git', ['-c', 'core.quotepath=false', '-C', target, 'status', '--short', '--untracked-files=normal',
    '--', '.', ':(exclude,glob).project-constructor/*/..gitignore.project-constructor-*.tmp']);

  return {
    gitChanges: status.status === 0 ? status.stdout.split('\n').filter(Boolean).map((line) => line.slice(3)) : [],
    target,
  };
}

// Con el trabajo guardado, `git diff` muestra solo lo que agregó PEOS.
export function assertCleanForAdoption({ gitChanges }) {
  if (gitChanges.length === 0) return;
  const secret = gitChanges.find((path) => /(?:^|\/)\.env(?:rc|\.(?!example|sample|template)[^/]*)?$/.test(path));
  throw new ConstructorError('ADOPTION_REPO_DIRTY', 'Hay cambios sin guardar en Git; no se escribió nada.', {
    details: [...gitChanges.slice(0, 10), ...(gitChanges.length > 10 ? [`y ${gitChanges.length - 10} más`] : [])],
    remediation: `${secret ? `No guardes ${secret} en Git: puede tener secretos. Agrégalo a .gitignore. ` : ''}Haz un commit con ${secret ? 'lo demás' : 'tu trabajo'} y vuelve a ejecutar el comando. Con --dry-run puedes ver el plan antes.`,
  });
}

// Con core.symlinks=false, Windows deja un enlace de Git como archivo normal con la ruta dentro.
export function isGitSymlink(targetRoot, target) {
  return run('git', ['-C', targetRoot, 'ls-files', '-s', '--', target]).stdout.startsWith('120000 ');
}

// Una ruta ocupada o protegida se detecta antes de escribir, no a mitad de la transacción.
export async function assertFoldersAvailable(targetRoot, targets) {
  for (const directory of new Set(targets.flatMap((target) => parentDirectories(target)))) {
    const absolute = resolveInside(targetRoot, directory);
    const stats = await stat(absolute).catch(() => lstat(absolute)).catch(() => null);
    if (stats === null || stats.isDirectory()) continue;
    throw new ConstructorError('TARGET_PARENT_NOT_DIRECTORY', `${directory} es un ${stats.isSymbolicLink() ? 'enlace roto' : 'archivo'} y PEOS necesita una carpeta con ese nombre.`, {
      remediation: 'Cámbiale el nombre y repite el comando. No se escribió nada.',
    });
  }
}

// Hay Windows que no crean nada nuevo a través de un enlace, y OpenSpec tampoco podría después. Se prueba antes de escribir.
export async function assertLinksWritable(targetRoot, targets) {
  for (const directory of new Set(targets.flatMap((target) => parentDirectories(target)))) {
    const absolute = resolveInside(targetRoot, directory);
    if (!(await lstat(absolute).catch(() => null))?.isSymbolicLink()) continue;
    if (await canCreateIn(absolute)) continue;
    // Copia primero: si algo dentro no se puede copiar, el enlace sigue donde estaba.
    throw new ConstructorError('TARGET_PARENT_LINKED', `${directory} es un enlace a otra carpeta y este sistema no deja crear nada a través de él.`, {
      remediation: `Cambia el enlace por una copia de esa carpeta, que no se toca. Desde la raíz del proyecto: \`node -e "const l='${bare(directory, '<enlace>')}', c=l+'.copia-peos'; fs.promises.cp(fs.realpathSync(l), c, {recursive:true, dereference:true}).then(()=>{fs.unlinkSync(l); fs.renameSync(c, l)}, e=>{fs.rmSync(c, {recursive:true, force:true}); throw e})"\`. Guarda ese cambio con un commit y repite el comando. No se escribió nada.`,
    });
  }
}

export async function assertWritableFile(absolute, target) {
  try {
    await access(absolute, fsConstants.W_OK);
  } catch (error) {
    throw new ConstructorError('TARGET_READ_ONLY', `${target} es de solo lectura.`, {
      cause: error,
      remediation: 'Permite escribir en él y repite el comando. No se escribió nada.',
    });
  }
}

// Rutas que Git no guardaría por culpa del .gitignore del proyecto.
export function gitIgnoredTargets(targetRoot, targets) {
  const result = run('git', ['-C', targetRoot, 'check-ignore', '-z', '--stdin'], { input: targets.join('\0') });
  return result.status === 0 ? result.stdout.split('\0').filter(Boolean) : [];
}

/** Si el proyecto ya empezó: tiene algo visible que no siembra PEOS ni es el README o la licencia con que nace un repositorio. */
export function hasOwnFiles(targetRoot, seeded) {
  const { stdout } = run('git', ['-C', targetRoot, 'ls-files', '-zco', '--exclude-standard'], { maxBuffer: 2 ** 26 });
  return stdout.split('\0').some((file) => file && !/^(?:\.|(?:README|LICEN[CS]|COPYING)[^/]*$)/i.test(file) && !seeded.includes(file));
}

// Ahí escribe PEOS: registros, índices y copias. De la persona solo son sus instrucciones.
const PEOS_FOLDER = /^\.project-(?:constructor|os)\/(?!instructions\.md$)/;

/** Cada línea de un archivo versionado que nombra una de esas rutas, desde la raíz o desde su carpeta. Sin Git, o si tarda, lo que alcance a ver. */
export function findMentions(targetRoot, targets) {
  const { stdout } = run('git', ['-C', targetRoot, '-c', 'grep.fullName=false', 'grep', '-IzF', '--no-color', '--no-line-number', '--no-column', '--no-recurse-submodules',
    ...new Set(targets.map((target) => `-e${posix.basename(target)}`)), '--', '.', ':!openspec/changes/archive'], { maxBuffer: 2 ** 26, timeout: 5_000 });
  return stdout.split('\n').flatMap((line) => {
    const [file, text = ''] = line.split('\0');
    if (PEOS_FOLDER.test(file)) return [];
    const plain = text.replaceAll(/\\+|['"`],\s*['"`]/g, '/'); // También `join('docs', 'guia.md')`.
    const near = new Set(plain.split(/[^\w./-]+/).map((word) => posix.join(posix.dirname(file), word)));
    return targets.filter((target) => plain.includes(target) || near.has(target)).map((target) => ({ file, target, text: text.trim() }));
  });
}
