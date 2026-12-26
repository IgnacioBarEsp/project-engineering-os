import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';

import { argument, bare, resolveLocalToolchain } from '../blueprint/core/project-constructor/toolchain.mjs';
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
export function isHere(targetRoot = '.') {
  try {
    return realpathSync.native(targetRoot) === realpathSync.native('.');
  } catch {
    return false;
  }
}

/**
 * Toda orden de PEOS que se imprime sale de aquí: vale pegada en la carpeta donde se ejecutó PEOS. Desde otra no usa el
 * lanzador, porque lo que él imprime ya no lleva ruta. `text` va escrito en el código, con `<nombre>` donde entra un dato, y
 * el dato va en `values`: si no es seguro, queda `<nombre>` a la vista.
 */
export function order(text, targetRoot = '.', values = {}) {
  const command = text.replace(/<(\w+)>/g, (gap, name) => bare(values[name], gap));
  const target = isHere(targetRoot) ? '.' : targetRoot.replaceAll(sep, '/');
  if (target === '.' && !('version' in values) && launcherStarts(targetRoot)) return `node ${FOLDER}/project-os.mjs ${command}`;
  const version = 'version' in values ? bare(values.version, '<version>') : CONSTRUCTOR_VERSION;
  return `npx --yes ${PACKAGE_NAME}@${version} ${command.replace(/(?= -|$)/, () => ` --target ${argument(target, '<carpeta>')}`)}`;
}

export const undoOrder = (id, targetRoot) => order('rollback --transaction <id>', targetRoot, { id });
