import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { CLI } from '../blueprint/core/project-constructor/status-text.mjs';
import { DEFAULT_BLUEPRINT_ROOT, STATE_RELATIVE_PATH } from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { openRepository } from './gate-git.mjs';
import { order } from './order.mjs';
import { assertNoSymlinkEscape } from './paths.mjs';
import { matchesInstalledHash } from './state.mjs';

// `project-os hooks`: activa el pre-commit y completa el hook de inicio de sesión. Es un comando aparte porque
// cambia la configuración local de Git. No le quita a nadie los hooks que ya usa: en ese caso dice qué agregar.

const FOLDER = '.githooks';
const RUNNER = '.project-constructor/project-os.mjs';
const COMMIT = `${CLI} gate --staged`;
const SESSION = `${RUNNER} session-start`;
// Configuración de otros gestores de hooks. Lo que generan no se edita y con core.hooksPath dejan de funcionar.
const MANAGER = /^\.?(?:husky(?:rc.*)?|lefthook\..+|simple-git-hooks\..+|pre-commit-config\.yaml)$/;
const MANAGER_IN_MANIFEST = /"(?:husky|simple-git-hooks)"\s*:\s*\{/;

function read(root, file) {
  try {
    return readFileSync(path.resolve(root, file), 'utf8');
  } catch {
    return null;
  }
}

const filesIn = (folder) => (existsSync(folder) ? readdirSync(folder) : []);
const callsGate = (text) => (text ?? '').split('\n').some((line) => line.includes(COMMIT) && !/^\s*(?:#|\/\/)/.test(line));

// Dónde corre Git el pre-commit de este clon y si ahí ya se llama a la compuerta.
function commitGuard({ git, hooks, root }) {
  const [folder, common] = hooks ?? git(['rev-parse', '--git-path', 'hooks', '--git-common-dir']).toString('utf8').trim().split('\n');
  const absolute = path.resolve(root, folder);
  const standard = absolute === path.resolve(root, common, 'hooks');
  const configs = [...filesIn(root), ...filesIn(path.join(root, '.config')).map((name) => `.config/${name}`)].filter((name) => MANAGER.test(path.basename(name)));
  const managed = configs.length > 0 || /\.husky\b/.test(folder) || MANAGER_IN_MANIFEST.test(read(root, 'package.json'));
  return {
    // husky genera `_` dentro de la carpeta que se edita.
    active: [`${folder}/pre-commit`, `${path.dirname(folder)}/pre-commit`, '.husky/pre-commit', 'package.json', ...configs].some((file) => callsGate(read(root, file))),
    // core.hooksPath deja de correr todo lo que haya en .git/hooks, no solo su pre-commit.
    free: standard && !managed && !filesIn(absolute).some((name) => /^[a-z-]+$/.test(name)),
    own: absolute === path.join(root, FOLDER),
    where: managed ? 'tu pre-commit' : `${folder}/pre-commit`,
  };
}

// Quien borró el pre-commit sembrado ya decidió: no se le recuerda más.
export const needsActivation = (repository) => existsSync(path.join(repository.root, FOLDER, 'pre-commit')) && !commitGuard(repository).active;

async function activateCommit(repository) {
  const { git, root } = repository;
  const { active, free, own, where } = commitGuard(repository);
  const script = path.join(root, FOLDER, 'pre-commit');
  if (active && !own) return { done: true, text: 'Commit: tus hooks ya llaman a la compuerta.' };
  if (!own && !free) {
    // Ahí puede haber ramas o proyectos sin PEOS: en ellos la línea no hace nada.
    return { done: false, text: `Commit: ya usas otros hooks y no los toqué. Agrega esta línea a ${where}:\n  test ! -f ${RUNNER} || ${COMMIT} || exit 1` };
  }
  await assertNoSymlinkEscape(root, `${FOLDER}/pre-commit`);
  if (!existsSync(script)) {
    mkdirSync(path.dirname(script), { recursive: true });
    writeFileSync(script, seedOf('githooks/pre-commit'));
  }
  if (!callsGate(read(root, script))) return { done: false, text: `Commit: agrega esta línea a ${FOLDER}/pre-commit y repite:\n  ${COMMIT} || exit 1` };
  // En macOS y Linux, Git ignora sin fallar un hook que no es ejecutable.
  chmodSync(script, 0o755);
  if (own) return { done: true, text: 'Commit: la compuerta ya estaba activa.' };
  git(['config', 'core.hooksPath', FOLDER]);
  return { done: true, text: 'Commit: desde ahora cada commit pasa por la compuerta. Para quitarla: git config --unset core.hooksPath' };
}

// Al deshacer la instalación, Git seguiría buscando los hooks en una carpeta que ya no existe.
export function releaseHooks(targetRoot) {
  const { git, root } = openRepository(targetRoot);
  const current = git(['config', '--local', '--get', 'core.hooksPath'], { allowed: [0, 1] }).toString('utf8').trim();
  if (current !== FOLDER || filesIn(path.join(root, FOLDER)).length > 0) return false;
  git(['config', '--local', '--unset', 'core.hooksPath']);
  return true;
}

const isObject = (value) => Object.prototype.toString.call(value) === '[object Object]';

// Suma lo nuestro sin tocar lo ajeno. Si un campo existe con otra forma, no adivina.
function merge(current, ours) {
  if (current === undefined) return ours;
  if (Array.isArray(current) && Array.isArray(ours)) return [...current, ...ours];
  if (!isObject(current) || !isObject(ours)) throw new Error('forma inesperada');
  return Object.fromEntries([...Object.entries(current), ...Object.entries(ours).map(([key, value]) => [key, merge(current[key], value)])]);
}

const seedOf = (source) => readFileSync(path.join(DEFAULT_BLUEPRINT_ROOT, 'core', source), 'utf8');

async function completeSession(root, managed, file, source) {
  const current = read(root, file);
  const seed = seedOf(`harness/${source}`);
  if (current?.includes(SESSION)) return { done: true, text: `Sesión: ${file} ya entrega el pedido al agente.` };
  // Un archivo que PEOS gestiona y nadie editó se completa con sync; escribirlo aquí lo volvería un conflicto.
  const { hash, owner } = managed[file] ?? {};
  const intact = current === null ? owner !== 'project' : owner === 'constructor' && matchesInstalledHash(Buffer.from(current), hash);
  if (intact) return { done: false, text: `Sesión: falta el hook en ${file}; ejecuta \`${order('sync', root)}\`.` };
  try {
    await assertNoSymlinkEscape(root, file);
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), `${JSON.stringify(merge(current === null ? undefined : JSON.parse(current), JSON.parse(seed)), null, 2)}\n`);
    return { done: true, text: `Sesión: agregué el hook a ${file} y conservé lo demás.` };
  } catch {
    // No es JSON, usa otra forma o está fuera del proyecto por un enlace: se dice qué agregar.
    return { done: false, text: `Sesión: agrega esto a ${file}:\n${seed.trimEnd().replace(/^/gm, '  ')}` };
  }
}

export async function runHooks({ targetRoot }) {
  const repository = openRepository(targetRoot);
  const { root } = repository;
  if (read(root, RUNNER) === null) {
    throw new ConstructorError('HOOKS_RUNNER_MISSING', `Falta ${RUNNER}, que es lo que corren los hooks.`, {
      remediation: `Actualiza el proyecto con \`${order('upgrade --apply', root)}\` y repite.`,
    });
  }
  const managed = JSON.parse(read(root, STATE_RELATIVE_PATH) ?? '{}').files ?? {};
  const steps = [
    await activateCommit(repository),
    await completeSession(root, managed, '.claude/settings.json', 'claude/settings.json'),
    await completeSession(root, managed, '.codex/hooks.json', 'claude/settings.json'),
    await completeSession(root, managed, '.agents/hooks.json', 'antigravity/hooks.json'),
  ];
  return { exitCode: steps.every(({ done }) => done) ? 0 : 1, output: `${steps.map(({ text }) => text).join('\n')}\n` };
}
