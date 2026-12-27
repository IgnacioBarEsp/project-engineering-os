import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { run } from '../blueprint/core/project-constructor/run.mjs';
import { SEEDED_LINES } from './retired-lines.mjs';

// Ahí escribe PEOS: registros, índices y copias. De la persona solo son sus instrucciones y sus reglas.
const PEOS_FOLDER = /^\.project-(?:constructor|os)\/(?!(?:instructions\.md|path-rules\.json)$)/;
export const SEARCH = { timeout: 20_000 };
// Nombres que tiene cualquier proyecto: solos no dicen de qué archivo hablan.
const COMMON = /^(?:config\.yml|manifest\.json|readme\.md|skill\.md)$/;

/** Dice si ese texto nombra una ruta: entera, desde su carpeta o, si no es un documento, solo por su nombre, como `join(GUIAS, 'uso.md')`. */
function reader(file, content) {
  const plain = content.toLowerCase();
  const near = new Set(plain.split(/[^\w./-]+/).map((word) => posix.join(posix.dirname(file.toLowerCase()), word)));
  const names = new Set(file.endsWith('.md') ? [] : plain.split(/[^\w.-]+|\.(?!\w)/));
  return (target) => {
    const [name, folder] = target.toLowerCase().split('/').reverse();
    return plain.includes(target.toLowerCase()) || near.has(target.toLowerCase()) || (names.has(name) && (!COMMON.test(name) || names.has(folder)));
  };
}

/**
 * Qué archivos de la persona nombran cada ruta, primero lo que puede dejar de funcionar y después los textos, y si la usan
 * de verdad: no la usa quien solo conserva una línea que sembró PEOS, ni se queda lo que `leavesAnyway`.
 * `contentOf` da cómo quedará un archivo que PEOS administra, o nulo si no cuenta. Una ruta que se queda también cuenta: sus
 * enlaces siguen ahí. Si la búsqueda no termina, nulo.
 */
export function findMentions(targetRoot, targets, { contentOf = () => undefined, leavesAnyway = () => false } = {}) {
  // `--untracked` se salta lo guardado en Git que además coincide con .gitignore: se busca también sin él.
  const search = (...extra) => run('git', ['-C', targetRoot, '-c', 'grep.fullName=false', 'grep', '-IilzF', ...extra, '--no-color', '--no-recurse-submodules',
    ...new Set(targets.map((target) => `-e${posix.basename(target)}`)), '--', '.', ':!openspec/changes/archive'], { maxBuffer: 2 ** 26, ...SEARCH });
  const results = [search('--untracked'), search()];
  if (results.some(({ error }) => error)) return null;
  const files = [...new Set(results.flatMap(({ stdout }) => stdout.split('\0').filter(Boolean)))];
  const found = new Map();
  const pending = files.filter((file) => !targets.includes(file) && !PEOS_FOLDER.test(file) && contentOf(file) !== null);
  for (const file of pending) {
    let names;
    let uses;
    try {
      const content = String(contentOf(file) ?? readFileSync(join(targetRoot, file)));
      names = reader(file, content);
      uses = reader(file, content.split('\n').filter((line) => !SEEDED_LINES.has(line.trim())).join('\n'));
    } catch {
      return null; // Enorme o bloqueado: no se puede saber.
    }
    for (const target of targets) {
      if (target === file || (targets.includes(file) && leavesAnyway(target)) || !names(target)) continue;
      const mention = found.get(target) ?? { files: [], used: false };
      found.set(target, mention);
      mention.files.push(file);
      if (mention.used || leavesAnyway(target) || !uses(target)) continue;
      mention.used = true;
      if (files.includes(target)) pending.push(target);
    }
  }
  for (const mention of found.values()) mention.files.sort((left, right) => left.endsWith('.md') - right.endsWith('.md'));
  return found;
}
