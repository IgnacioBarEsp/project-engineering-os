import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';

import { resolveLocalToolchain } from '../blueprint/core/project-constructor/toolchain.mjs';
import { CONSTRUCTOR_VERSION, DEFAULT_BLUEPRINT_ROOT, PACKAGE_NAME } from './constants.mjs';
import { normalizeLf } from './hash.mjs';

const FOLDER = '.project-constructor';

// Con un módulo que falta o es de otra versión, o sin PEOS instalado, el lanzador falla o corre otra cosa. Se mira sin
// ejecutarlo: `doctor` también revisa proyectos ajenos.
function launcherStarts(targetRoot) {
  try {
    const seeds = join(DEFAULT_BLUEPRINT_ROOT, 'core/project-constructor');
    const installed = join(resolveLocalToolchain(targetRoot).directory, 'node_modules', PACKAGE_NAME);
    const text = (...parts) => normalizeLf(readFileSync(join(...parts), 'utf8'));
    return existsSync(join(installed, 'bin/project-os.mjs'))
      && JSON.parse(text(installed, 'package.json')).version === CONSTRUCTOR_VERSION
      && readdirSync(seeds).filter((file) => file.endsWith('.mjs') && file !== 'openspec.mjs')
        .every((file) => text(targetRoot, FOLDER, file) === text(seeds, file));
  } catch {
    return false;
  }
}

// Windows y los enlaces dan varios nombres a la misma carpeta.
function isHere(targetRoot) {
  try {
    return realpathSync.native(targetRoot) === realpathSync.native('.');
  } catch {
    return false;
  }
}

/** Toda orden de PEOS que se imprime sale de aquí: vale pegada en la carpeta donde se ejecutó PEOS. */
export function order(command, targetRoot = '.', version = null) {
  const quoted = (text) => (/^[\w./:-]+$/.test(text) ? text : `"${text}"`);
  const target = isHere(targetRoot) ? '.' : targetRoot.replaceAll(sep, '/');
  if (version === null && launcherStarts(targetRoot)) {
    return `node ${quoted(`${target === '.' ? '' : `${target}/`}${FOLDER}/project-os.mjs`)} ${command}`;
  }
  return `npx --yes ${PACKAGE_NAME}@${version ?? CONSTRUCTOR_VERSION} ${command.replace(/(?= -|$)/, () => ` --target ${quoted(target)}`)}`;
}

export const undoOrder = (transactionId, targetRoot) => order(`rollback --transaction ${transactionId}`, targetRoot);
