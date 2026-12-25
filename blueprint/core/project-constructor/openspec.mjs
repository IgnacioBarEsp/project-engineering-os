#!/usr/bin/env node

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { run } from './run.mjs';
import { resolvePinnedOpenSpec } from './toolchain.mjs';

const SEEDED = /^TBD - created by archiving change .*$/m;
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

// Archivar es cerrar: OpenSpec solo entra si pasa el cierre, y lo que él descarta de una spec nueva se escribe después.
function archiveChange(args, id = '<id>', { binary, env, writeError }) {
  const stop = (reason) => {
    writeError(`No archivé «${id}». ${reason}\n`);
    return 1;
  };
  if (id === '<id>') return stop('Falta decir qué cambio: usa el nombre de su carpeta en openspec/changes.');
  // OpenSpec lo mira después de publicar las specs.
  const target = `openspec/changes/archive/${new Date().toISOString().slice(0, 10)}-${id}`;
  if (existsSync(path.join(ROOT, target))) return stop(`No cambié nada: ya existe ${target}. Cambia el nombre de la carpeta del cambio y repite.`);
  const closing = [path.join(ROOT, '.project-constructor/project-os.mjs'), 'readiness-check', '--phase', 'archive', '--change', id];
  if (spawnSync(process.execPath, closing, { cwd: ROOT, stdio: 'inherit', windowsHide: true }).status !== 0) return stop('No cambié nada: haz lo que se indica arriba y repite.');
  // Con --json no pide un «## Why» que la guía no pide, y dice dónde quedó.
  const { stderr, stdout } = run(process.execPath, [binary, ...args, '--yes', '--json'], { cwd: ROOT, env });
  const { archive, status: problems } = stdout.startsWith('{') ? JSON.parse(stdout) : {};
  if (!archive) return stop(`Mira con «git status» si algo quedó a medias. OpenSpec dice: ${problems?.map(({ message }) => message).join(' ') ?? `${stdout}${stderr}`}`);
  appendFileSync(path.join(archive.path, '.openspec.yaml'), '\ncierre: comprobado\n');
  for (const capability of readdirSync(path.join(archive.path, 'specs'))) {
    const published = path.join(ROOT, 'openspec/specs', capability, 'spec.md');
    const text = existsSync(published) ? readFileSync(published, 'utf8') : '';
    if (!SEEDED.test(text)) continue;
    const sections = readFileSync(path.join(archive.path, 'specs', capability, 'spec.md'), 'utf8').replaceAll('\r\n', '\n').split(/^##\s+/m);
    writeFileSync(published, text.replace(SEEDED, () => `${sections.find((section) => /^Purpose\s*\n/.test(section)).slice(7).trim()}\n`));
  }
  process.stdout.write(`«${id}» quedó cerrado y archivado en openspec/changes/archive/${archive.archivedAs}.${archive.specsUpdated ? ' Sus specs ya están en openspec/specs.' : ''}\n`);
  return 0;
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
