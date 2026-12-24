import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { DEFAULT_BLUEPRINT_ROOT, STATE_RELATIVE_PATH } from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { openRepository } from './gate-git.mjs';
import { matchesInstalledHash } from './state.mjs';

// `project-os hooks`: activa el pre-commit y completa el hook de inicio de sesión. Es un comando aparte porque
// cambia la configuración local de Git. No le quita a nadie los hooks que ya usa: en ese caso dice qué agregar.

const FOLDER = '.githooks';
const RUNNER = '.project-constructor/project-os.mjs';
// Sirve igual con las herramientas en la raíz o en su propia carpeta (`toolchainRoot`); `npx` solo en la raíz.
export const CLI = `node ${RUNNER}`;
const COMMIT = `${CLI} gate --staged`;
const SESSION = `${RUNNER} session-start`;
const SYNC = `ejecuta \`${CLI} sync --target .\``;
const MANAGERS = [
  [/^\.husky$/, () => ({ file: '.husky/pre-commit', line: COMMIT })],
  [/^(?:\.config\/)?\.?lefthook\.(?:ya?ml|toml|json)$/, (file) => ({ file, line: `project-os: { run: ${COMMIT} }`, place: ', en los comandos de pre-commit' })],
  [/^\.?simple-git-hooks\.(?:[cm]?js|json)$|^\.huskyrc(?:\.|$)/, (file) => ({ file, line: COMMIT, place: ', en pre-commit' })],
  [/^\.pre-commit-config\.yaml$/, (file) => ({
    file, line: `- { repo: local, hooks: [{ id: project-os, name: project-os, entry: ${COMMIT}, language: system, pass_filenames: false }] }`, place: ', en repos',
  })],
];

function read(root, file) {
  try {
    return readFileSync(path.resolve(root, file), 'utf8');
  } catch {
    return null;
  }
}

// Quién escribe los hooks de este proyecto y en qué archivo se le agrega una línea. Lo que genera no se edita.
function findManager(root, folder) {
  const husky = folder.match(/^(.*\.husky)(?:\/_)?$/);
  if (husky) return { file: `${husky[1]}/pre-commit`, line: COMMIT };
  const config = path.join(root, '.config');
  const names = [...readdirSync(root), ...(existsSync(config) ? readdirSync(config).map((name) => `.config/${name}`) : [])];
  for (const name of names) {
    const found = MANAGERS.find(([mark]) => mark.test(name));
    if (found) return found[1](name);
  }
  let manifest = {};
  try {
    manifest = JSON.parse(read(root, 'package.json')) ?? {};
  } catch {
    // Sin package.json legible no hay nada declarado ahí.
  }
  const key = manifest['simple-git-hooks'] ? 'simple-git-hooks' : manifest.husky?.hooks && 'husky.hooks';
  return key ? { file: 'package.json', line: COMMIT, place: `, en ${key} → pre-commit, unida con && a lo que ya corra` } : null;
}

// Dónde corre Git el pre-commit de este clon y si ahí ya se llama a la compuerta.
export function commitGuard({ git, root }) {
  const [folder, common] = git(['rev-parse', '--git-path', 'hooks', '--git-common-dir']).toString('utf8').trim().split('\n');
  const absolute = path.resolve(root, folder);
  const standard = absolute === path.resolve(root, common, 'hooks');
  const manager = findManager(root, folder);
  const target = manager ?? {
    file: `${folder}/pre-commit`,
    // Esa carpeta sirve también a ramas, o a otros proyectos, que no tienen PEOS.
    line: standard || path.relative(root, absolute).startsWith('..') ? `[ ! -f ${RUNNER} ] || ${COMMIT}` : COMMIT,
  };
  return {
    active: [target.file, `${folder}/pre-commit`].some((file) => read(root, file)?.includes(COMMIT)),
    // core.hooksPath deja de correr todo lo que haya en .git/hooks, no solo su pre-commit.
    free: standard && !manager && !(existsSync(absolute) && readdirSync(absolute).some((name) => /^[a-z-]+$/.test(name))),
    own: absolute === path.join(root, FOLDER),
    target,
  };
}

function activateCommit(repository) {
  const { git, root } = repository;
  const { active, free, own, target } = commitGuard(repository);
  const script = path.join(root, FOLDER, 'pre-commit');
  if (active && !own) return { done: true, text: `Commit: ${target.file} ya llama a la compuerta.` };
  if (!own && !free) {
    return { done: false, text: `Commit: este proyecto ya usa otros hooks y no los toqué. Agrega esta línea a ${target.file}${target.place ?? ''}:\n  ${target.line}` };
  }
  const content = read(root, `${FOLDER}/pre-commit`);
  if (content === null) return { done: false, text: `Commit: falta ${FOLDER}/pre-commit; ${SYNC}.` };
  if (!content.includes(COMMIT)) return { done: false, text: `Commit: agrega esta línea a ${FOLDER}/pre-commit y repite:\n  ${COMMIT}` };
  // En macOS y Linux, Git ignora sin fallar un hook que no es ejecutable.
  chmodSync(script, 0o755);
  if (own) return { done: true, text: 'Commit: la compuerta ya estaba activa.' };
  git(['config', 'core.hooksPath', FOLDER]);
  return { changed: true, done: true, text: 'Commit: desde ahora cada commit pasa por la compuerta. Para quitarla: git config --unset core.hooksPath' };
}

const isObject = (value) => Object.prototype.toString.call(value) === '[object Object]';

// Suma lo nuestro sin tocar lo ajeno. Si un campo existe con otra forma, no adivina.
function merge(current, ours) {
  if (current === undefined) return ours;
  if (Array.isArray(current) && Array.isArray(ours)) return [...current, ...ours];
  if (!isObject(current) || !isObject(ours)) throw new Error('forma inesperada');
  return Object.fromEntries([...Object.entries(current), ...Object.entries(ours).map(([key, value]) => [key, merge(current[key], value)])]);
}

function completeSession(root, managed, file, source) {
  const current = read(root, file);
  const seed = readFileSync(path.join(DEFAULT_BLUEPRINT_ROOT, 'core', 'harness', source), 'utf8');
  if (current?.includes(SESSION)) return { done: true, text: `Sesión: ${file} ya entrega el pedido al agente.` };
  // Un archivo que PEOS gestiona y nadie editó se completa con sync; escribirlo aquí lo volvería un conflicto.
  const { hash, owner } = managed[file] ?? {};
  const intact = current === null ? owner !== 'project' : owner === 'constructor' && matchesInstalledHash(Buffer.from(current), hash);
  if (intact) return { done: false, text: `Sesión: falta el hook en ${file}; ${SYNC}.` };
  try {
    writeFileSync(path.join(root, file), `${JSON.stringify(merge(current === null ? undefined : JSON.parse(current), JSON.parse(seed)), null, 2)}\n`);
    return { changed: true, done: true, text: `Sesión: agregué el hook a ${file} y conservé lo demás.` };
  } catch {
    // No es JSON o usa otra forma: se dice qué agregar.
    return { done: false, text: `Sesión: agrega esto a ${file}:\n${seed.trimEnd().replace(/^/gm, '  ')}` };
  }
}

export function runHooks({ json = false, targetRoot }) {
  const repository = openRepository(targetRoot);
  const { root } = repository;
  if (read(root, RUNNER) === null) {
    throw new ConstructorError('HOOKS_RUNNER_MISSING', `Falta ${RUNNER}, que es lo que corren los hooks.`, {
      remediation: 'Actualiza el proyecto: esta misma orden con `upgrade --target . --apply` en lugar de `hooks`. Después repite.',
    });
  }
  const managed = JSON.parse(read(root, STATE_RELATIVE_PATH) ?? '{}').files ?? {};
  const steps = [
    activateCommit(repository),
    completeSession(root, managed, '.claude/settings.json', 'claude/settings.json'),
    completeSession(root, managed, '.codex/hooks.json', 'claude/settings.json'),
    completeSession(root, managed, '.agents/hooks.json', 'antigravity/hooks.json'),
  ];
  const result = {
    command: 'hooks',
    exitCode: steps.every(({ done }) => done) ? 0 : 1,
    mutationPerformed: steps.some(({ changed }) => changed === true),
    pasos: steps.map(({ done, text }) => ({ listo: done, texto: text })),
  };
  return json ? result : { ...result, output: `${steps.map(({ text }) => text).join('\n')}\n` };
}
