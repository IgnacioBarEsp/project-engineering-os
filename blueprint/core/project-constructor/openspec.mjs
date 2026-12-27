#!/usr/bin/env node

import { accessSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { spawnSync } from 'node:child_process';
import { run } from './run.mjs';
import { programEnvironment, quoted, resolvePinnedOpenSpec } from './toolchain.mjs';

const SEEDED = /^TBD - created by archiving change .*$/m;
const MARK = 'cierre: comprobado';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function openspecEnvironment(environment = process.env) {
  const next = { ...environment };
  if (!Object.prototype.hasOwnProperty.call(environment, 'OPENSPEC_TELEMETRY')) {
    next.OPENSPEC_TELEMETRY = '0';
  }
  return next;
}

export function resolveOpenSpecBinary(moduleUrl = import.meta.url) {
  const projectRoot = path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..');
  return resolvePinnedOpenSpec(projectRoot);
}

const at = (file) => path.join(ROOT, file);
const titles = (text) => text.split('\n').filter((line) => line.startsWith('### Requirement:')).map((line) => line.slice(16).trim());
const bytes = (file) => (existsSync(file) ? readFileSync(file) : null);
const read = (file) => bytes(file)?.toString('utf8') ?? null;

function locked(file) {
  try {
    accessSync(at(file), constants.W_OK);
    return false;
  } catch (error) {
    return error.code !== 'ENOENT';
  }
}

// Copia el contenido y no los permisos: lo copiado siempre se puede escribir y borrar. Un enlace roto no tiene contenido.
function copy(from, to, wanted) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const [file, next] = [from, to].map((folder) => path.join(folder, name));
    if (!wanted(file) || !existsSync(file)) continue;
    if (statSync(file).isDirectory()) copy(file, next, wanted);
    else writeFileSync(next, readFileSync(file));
  }
}

// Si cada archivo de `from` está igual en `to`.
const holds = (to, from) => readdirSync(from, { recursive: true }).every((name) => {
  const [old, now] = [from, to].map((folder) => path.join(folder, name));
  return statSync(old, { throwIfNoEntry: false })?.isDirectory() || isDeepStrictEqual(bytes(now), bytes(old));
});

// Copia lo que falte, con sus permisos, y solo borra el origen si la copia quedó igual. El `filter` no filtra nada: sin él,
// cpSync tumba Node 22 en Windows, o no copia, si la ruta lleva una tilde (nodejs/node#61878).
function transfer(from, to) {
  cpSync(from, to, { filter: () => true, force: false, recursive: true });
  if (!holds(to, from)) throw new Error(`la copia de ${from} no quedó igual`);
  rmSync(from, { maxRetries: 3, recursive: true });
}

// Windows no mueve una carpeta que otro programa vigila, como un servidor de desarrollo, pero sí deja copiarla y borrarla.
function move(from, to, undo) {
  try {
    renameSync(from, to);
    undo.push(() => move(to, from, []));
    return;
  } catch (error) {
    if (!['EPERM', 'EXDEV'].includes(error.code)) throw error;
  }
  mkdirSync(to, { mode: statSync(from).mode }); // Falla si ya existe: nunca mezcla dos carpetas.
  undo.push(() => transfer(to, from));
  transfer(from, to);
}

// Mueve la carpeta, publica las specs y deja la marca. Cada paso anota cómo deshacerse: si algo falla, no toca lo de nadie más.
function apply({ before, source, specs, target }) {
  const undo = [];
  const folder = (name) => {
    const made = mkdirSync(at(name), { recursive: true });
    if (made) undo.push(() => rmdirSync(made));
  };
  let start = 0;
  try {
    folder('openspec/changes/archive');
    start = undo.length;
    move(at(source), at(target), undo);
    for (const { file, next, old } of specs) {
      folder('openspec/specs');
      folder(path.dirname(file));
      undo.push(() => {
        if (read(at(file)) === next) old === null ? rmSync(at(file)) : writeFileSync(at(file), old);
      });
      writeFileSync(at(file), next);
    }
    const settings = at(`${target}/.openspec.yaml`);
    writeFileSync(settings, `${(read(settings) ?? '').replaceAll(/^cierre: .*\n?/gm, '').trimEnd()}\n${MARK}\n`.trimStart());
    return null;
  } catch (error) {
    const moved = undo.length > start;
    for (const step of undo.reverse()) {
      try { step(); } catch { /* Se ve al comparar. */ }
    }
    // Lo que no se deja leer cuenta como cambiado.
    const differs = (check) => { try { return !check(); } catch { return true; } };
    const changed = specs.filter(({ file, old }) => differs(() => isDeepStrictEqual(bytes(at(file)), old)));
    const back = [...(differs(() => holds(at(source), path.join(before, source))) ? [source] : []), ...changed.filter(({ old }) => old !== null).map(({ file }) => file)];
    const drop = [...(existsSync(at(target)) ? [target] : []), ...changed.filter(({ old }) => old === null).map(({ file }) => path.posix.dirname(file))];
    return { back, drop, error, whole: !moved || back.length + drop.length === 0 };
  }
}

// Archivar es cerrar: OpenSpec solo entra si pasa el cierre, y trabaja sobre una copia. Publica las specs antes de mover la
// carpeta, así que un corte lo dejaría a medias; y descarta el propósito de una spec nueva, que se escribe aquí.
function archiveChange(args, id = '<id>', { binary, env, writeError }) {
  const stop = (reason) => {
    writeError(`No archivé «${id}». ${reason}\n`);
    return 1;
  };
  if (id === '<id>') return stop('Falta decir qué cambio: usa el nombre de su carpeta en openspec/changes.');
  const source = `openspec/changes/${id}`;
  const target = `openspec/changes/archive/${new Date().toISOString().slice(0, 10)}-${id}`;
  if (existsSync(at(source)) && existsSync(at(target))) {
    return stop(read(at(`${target}/.openspec.yaml`))?.includes(MARK) ? `No cambié nada: ya existe ${target}. Cambia el nombre de la carpeta del cambio y repite.`
      : `No cambié nada: ya existe ${target}, sin terminar de cerrar. Si es este mismo cambio, porque algo cortó el cierre, copia a ${source} lo que solo esté ahí, borra ${target} y repite. Si es otro, cambia el nombre de ${source} y repite.`);
  }
  const closing = [at('.project-constructor/project-os.mjs'), 'readiness-check', '--phase', 'archive', '--change', id];
  if (spawnSync(process.execPath, closing, { stdio: 'inherit', windowsHide: true }).status !== 0) return stop('No cambié nada: haz lo que se indica arriba y repite.');
  const copies = mkdtempSync(path.join(tmpdir(), 'project-os-archivo-'));
  const [before, after] = ['antes', 'despues'].map((name) => path.join(copies, name));
  let keep = false;
  try {
    const wanted = (file) => path.dirname(file) !== at('openspec/changes') || file === at(source);
    for (const folder of [before, after]) copy(at('openspec'), path.join(folder, 'openspec'), wanted);
    // Con --json no pide un «## Why» que la guía no pide. Sin --skip-specs primero: si puede publicar algo, faltaba.
    const skip = args.includes('--skip-specs');
    let result = {};
    for (const extra of skip ? [[], ['--skip-specs']] : [[]]) {
      if (result.archive) break;
      const { stderr, stdout } = run(process.execPath, [binary, 'archive', id, '--yes', '--json', ...extra], { cwd: after, env });
      const [json] = /^\{[^]*^\}/m.exec(stdout) ?? [];
      result = json ? JSON.parse(json) : { status: [{ message: `${stdout}${stderr}` }] };
    }
    if (!result.archive) return stop(`No cambié nada. OpenSpec dice: ${result.status.map(({ message }) => message).join(' ')}`);
    const written = path.join(after, 'openspec/changes/archive', result.archive.archivedAs, 'specs');
    const specs = readdirSync(written).map((capability) => {
      const file = `openspec/specs/${capability}/spec.md`;
      const [old, published] = [bytes(path.join(before, file)), read(path.join(after, file))];
      const sections = (read(path.join(written, capability, 'spec.md')) ?? '').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').split(/^##\s+/m);
      const purpose = () => sections.find((section) => /^Purpose\s*\n/.test(section)).slice(7).trim();
      const lost = sections.filter((section) => section.startsWith('ADDED')).flatMap(titles).find((title) => !titles(published ?? '').includes(title));
      return { file, lost, next: SEEDED.test(published ?? '') ? published.replace(SEEDED, () => `${purpose()}\n`) : published, old };
    });
    const unpublished = specs.find(({ lost }) => lost);
    if (skip && unpublished) return stop(`No cambié nada: «${unpublished.lost}» no está en ${unpublished.file}, y así se perdería. Cópialo ahí desde el cambio y repite.`);
    const changed = specs.filter(({ next, old }) => next !== (old?.toString('utf8') ?? null));
    if (skip && changed.length > 0) return stop('No cambié nada: sus specs no están en openspec/specs, y así se quedarían sin publicar. Repite sin --skip-specs.');
    const edited = holds(at(source), path.join(before, source)) ? changed.find(({ file, old }) => !isDeepStrictEqual(bytes(at(file)), old))?.file : source;
    if (edited) return stop(`No cambié nada: ${edited} cambió mientras archivaba. Repite.`);
    const failure = apply({ before, source, specs: changed, target });
    keep = failure !== null && !failure.whole;
    if (keep) {
      const steps = [['copia de ahí, encima de lo que haya,', failure.back], ['borra', failure.drop]].filter(([, names]) => names.length > 0).map(([what, names]) => `${what} ${names.join(', ')}`);
      return stop(`Quedó a medias (${failure.error.message}). Todo lo de antes está en ${before}. Si escribiste algo mientras tanto, guárdalo aparte. Después ${steps.join('; ')}; y repite.`);
    }
    if (failure && existsSync(at(target))) return stop('No cambié nada: otra orden archivó algo con ese nombre mientras tanto. Repite y te digo cómo quedó.');
    const shut = failure && [source, `${source}/.openspec.yaml`, 'openspec/changes', 'openspec/changes/archive', ...changed.flatMap(({ file }) => [file, path.posix.dirname(file)]), 'openspec/specs', 'openspec'].find(locked);
    if (shut) {
      // Vale también en Git Bash, que convertiría un `/S` en una ruta.
      const order = process.platform === 'win32' ? `attrib -R ${quoted(shut, '<archivo>').replaceAll('/', '\\')}` : 'chmod -R u+w openspec';
      return stop(`No cambié nada: no tienes permiso para escribir en ${shut}. Dátelo con \`${order}\` y repite. (${failure.error.message})`);
    }
    if (failure) return stop(`No cambié nada: no pude mover ${source} o escribir sus specs. Suele ser una terminal parada en esa carpeta o un archivo suyo abierto en otro programa: ciérralo y repite. (${failure.error.message})`);
    process.stdout.write(`«${id}» quedó cerrado y archivado en ${target}.${result.archive.specsUpdated ? ' Sus specs ya están en openspec/specs.' : ''}\n`);
    return 0;
  } catch (error) {
    return stop(`No cambié nada: algo falló al prepararlo. Cierra lo que use la carpeta openspec, comprueba que puedes leerla y repite. (${error.message})`);
  } finally {
    try {
      if (!keep) rmSync(copies, { force: true, maxRetries: 3, recursive: true });
    } catch { /* Un antivirus puede retenerla: es temporal. */ }
  }
}

export function runOpenSpec(args, {
  binary = null,
  environment = process.env,
  exists = existsSync,
  spawn = spawnSync,
  writeError = (message) => process.stderr.write(message),
} = {}) {
  if (binary === null) {
    try { binary = resolveOpenSpecBinary(); }
    catch (error) {
      writeError(`FAIL OpenSpec local: ${error.message}\n${error.remediation ?? 'Revisa la configuración y restaura la instalación local fijada.'}\n`);
      return 1;
    }
  }
  if (!exists(binary)) {
    writeError('FAIL OpenSpec local no está instalado; ejecuta npm ci --ignore-scripts.\n');
    return 1;
  }
  const generation = ['init', 'update'].includes(args[0]);
  const temporary = generation ? mkdtempSync(path.join(tmpdir(), 'project-os-openspec-')) : null;
  const env = programEnvironment(openspecEnvironment(environment));
  const [command, id] = args.filter((arg) => !arg.startsWith('-'));
  if (command === 'archive' && !args.some((arg) => ['--help', '-h'].includes(arg))) return archiveChange(args, id, { binary, env, writeError });
  if (temporary) {
    env.XDG_CONFIG_HOME = path.join(temporary, 'config');
    env.CODEX_HOME = path.join(temporary, 'codex');
    if (args[0] === 'init') {
      // Sin perfil, OpenSpec solo rehace los comandos que ya encuentra y faltan los que PEOS completa. En `update` no se
      // fija: borraría los que sobran.
      mkdirSync(path.join(env.XDG_CONFIG_HOME, 'openspec'), { recursive: true });
      writeFileSync(path.join(env.XDG_CONFIG_HOME, 'openspec', 'config.json'), '{"profile":"core","delivery":"both"}\n');
    }
  }
  let execution;
  try {
    execution = spawn(process.execPath, [binary, ...args], {
      env,
      shell: false,
      stdio: 'inherit',
      windowsHide: true,
    });
  } finally {
    if (temporary && path.dirname(path.resolve(temporary)) === path.resolve(tmpdir())) {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
  if (execution.error) {
    writeError(`FAIL OpenSpec local: ${execution.error.message}\n`);
    return 1;
  }
  if (Number.isInteger(execution.status)) return execution.status;
  writeError(`FAIL OpenSpec local terminó sin status (${execution.signal ?? 'sin señal'}).\n`);
  return 1;
}

if (process.argv[1] && existsSync(process.argv[1])
  && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = runOpenSpec(process.argv.slice(2));
}
