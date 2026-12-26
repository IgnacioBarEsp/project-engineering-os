import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { run } from '../blueprint/core/project-constructor/run.mjs';

// Ahí escribe PEOS: registros, índices y copias. De la persona solo son sus instrucciones y sus reglas.
const PEOS_FOLDER = /^\.project-(?:constructor|os)\/(?!(?:instructions\.md|path-rules\.json)$)/;
// Lo que PEOS sembró hasta 1.0.0 en archivos que la persona edita: esas líneas no las escribió ella.
const SEEDED_LINES = new Set([
  '- [Engineering operating guide](docs/engineering/README.md)',
  '- [Bootstrap runbook](docs/engineering/RUNBOOK_BOOTSTRAP.md)',
  '- [Manual intervention guide](docs/engineering/GUIA_MANUAL_USUARIO.md)',
  '- [Prompt router: classify and record the route](docs/engineering/PROMPT_ROUTER_INICIO.md)',
  'Read AGENTS.md, docs/engineering/README.md, the active issue, the applicable master plan, and the bounded',
  'See `docs/engineering/SOURCES_OF_TRUTH.md`.',
  'Start from `docs/engineering/README.md`. Prefer the smallest authoritative',
]);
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
 * enlaces siguen ahí. Sin Git no encuentra nada; si la búsqueda no termina, nulo.
 */
export function findMentions(targetRoot, targets, { contentOf = () => undefined, leavesAnyway = () => false } = {}) {
  const { error, stdout } = run('git', ['-C', targetRoot, '-c', 'grep.fullName=false', 'grep', '-IilzF', '--untracked', '--no-color', '--no-recurse-submodules',
    ...new Set(targets.map((target) => `-e${posix.basename(target)}`)), '--', '.', ':!openspec/changes/archive'], { maxBuffer: 2 ** 26, ...SEARCH });
  if (error && error.code !== 'ENOENT') return null;
  const files = stdout.split('\0').filter(Boolean);
  const found = new Map();
  const pending = files.filter((file) => !targets.includes(file) && !PEOS_FOLDER.test(file) && contentOf(file) !== null);
  for (const file of pending) {
    const content = String(contentOf(file) ?? readFileSync(join(targetRoot, file)));
    const names = reader(file, content);
    const uses = reader(file, content.split('\n').filter((line) => !SEEDED_LINES.has(line.trim())).join('\n'));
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
