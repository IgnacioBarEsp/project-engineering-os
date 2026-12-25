#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { run } from './run.mjs';
import { resolvePinnedOpenSpec } from './toolchain.mjs';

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
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);

// Windows no mueve una carpeta que otro programa vigila, como un servidor de desarrollo, pero sí deja copiarla y borrarla.
function move(from, to) {
  mkdirSync(path.dirname(to), { recursive: true });
  try {
    return renameSync(from, to);
  } catch (error) {
    if (!['EPERM', 'EXDEV'].includes(error.code)) throw error;
  }
  try {
    cpSync(from, to, { recursive: true });
    return rmSync(from, { maxRetries: 3, recursive: true });
  } catch (error) {
    cpSync(to, from, { force: false, recursive: true });
    rmSync(to, { recursive: true });
    throw error;
  }
}

// Mueve la carpeta, publica las specs y deja la marca. Si algo falla, deshace solo lo que escribió.
function apply({ before, source, specs, target }) {
  try {
    move(at(source), at(target));
    for (const spec of specs) {
      mkdirSync(path.dirname(at(spec.file)), { recursive: true });
      writeFileSync(at(spec.file), spec.next);
    }
    const settings = at(`${target}/.openspec.yaml`);
    writeFileSync(settings, `${(read(settings) ?? '').replaceAll(/^cierre: .*\n?/gm, '').trimEnd()}\n${MARK}\n`.trimStart());
    return null;
  } catch (error) {
    try {
      for (const { file, next, old } of specs) {
        const folder = path.dirname(at(file));
        if (read(at(file)) === next) old === null ? rmSync(at(file)) : writeFileSync(at(file), old);
        if (existsSync(folder) && readdirSync(folder).length === 0) rmdirSync(folder);
      }
      if (!existsSync(at(source))) move(at(target), at(source));
    } catch { /* Se ve al comparar. */ }
    const whole = !existsSync(at(target)) && specs.every(({ file, old }) => read(at(file)) === old)
      && readdirSync(path.join(before, source), { recursive: true }).every((name) => existsSync(path.join(at(source), name)));
    return { error, whole };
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
  if (existsSync(at(source)) && existsSync(at(target))) return stop(`No cambié nada: ya existe ${target}. Cambia el nombre de la carpeta del cambio y repite.`);
  const closing = [at('.project-constructor/project-os.mjs'), 'readiness-check', '--phase', 'archive', '--change', id];
  if (spawnSync(process.execPath, closing, { stdio: 'inherit', windowsHide: true }).status !== 0) return stop('No cambié nada: haz lo que se indica arriba y repite.');
  const copies = mkdtempSync(path.join(tmpdir(), 'project-os-archivo-'));
  const [before, after] = ['antes', 'despues'].map((name) => path.join(copies, name));
  let keep = false;
  try {
    const wanted = (file) => path.dirname(file) !== at('openspec/changes') || file === at(source);
    for (const copy of [before, after]) cpSync(at('openspec'), path.join(copy, 'openspec'), { filter: wanted, recursive: true });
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
      const [old, published] = [before, after].map((copy) => read(path.join(copy, file)));
      const purpose = () => read(path.join(written, capability, 'spec.md')).replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').split(/^##\s+/m)
        .find((section) => /^Purpose\s*\n/.test(section)).slice(7).trim();
      return { file, next: SEEDED.test(published ?? '') ? published.replace(SEEDED, () => `${purpose()}\n`) : published, old };
    }).filter(({ next, old }) => next !== old);
    if (skip && specs.length > 0) return stop('No cambié nada: sus specs no están en openspec/specs, y así se quedarían sin publicar. Repite sin --skip-specs.');
    const edited = specs.find(({ file, old }) => read(at(file)) !== old);
    if (edited) return stop(`No cambié nada: ${edited.file} cambió mientras archivaba. Repite.`);
    const failure = apply({ before, source, specs, target });
    keep = failure !== null && !failure.whole;
    if (keep) return stop(`Quedó a medias (${failure.error.message}). Todo lo de antes está en ${before}. Compáralo con tu carpeta openspec, devuelve lo que falte y repite.`);
    if (failure) return stop(`No cambié nada: no pude mover ${source} o escribir sus specs. Suele ser una terminal parada en esa carpeta o un archivo suyo abierto en otro programa: ciérralo y repite. (${failure.error.message})`);
    process.stdout.write(`«${id}» quedó cerrado y archivado en ${target}.${result.archive.specsUpdated ? ' Sus specs ya están en openspec/specs.' : ''}\n`);
    return 0;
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
  const env = openspecEnvironment(environment);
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
