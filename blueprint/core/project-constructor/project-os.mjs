#!/usr/bin/env node
// Corre el PEOS instalado en este proyecto, sin red. Lo llaman el pre-commit, la CI y, con `session-start`,
// el inicio de sesión de cada agente: ahí informa y nunca bloquea.

/* global process */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { text as readAll } from 'node:stream/consumers';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { run } from './run.mjs';
import { openChanges, statusText } from './status-text.mjs';
import { inspectTools, resolveLocalToolchain } from './toolchain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATUS_LIMIT_MS = 8000;
// Cada agente se reconoce por un campo que solo él envía. Claude Code y Codex leen texto sin formato.
const ANSWERS = [
  ['cursor_version', (text) => ({ additional_context: text })],
  ['workspacePaths', (text) => ({ injectSteps: [{ systemMessage: { systemMessage: text } }] })], // Antigravity
  ['timestamp', (text) => ({ additionalContext: text })], // Copilot
];

// Un PEOS anterior al que sembró el proyecto contesta «Comando desconocido»: falta decir cómo ponerlo al día.
function updateAdvice() {
  const { command, installed, outdated, version } = inspectTools(resolveLocalToolchain(ROOT));
  return outdated ? `PEOS ${installed} está instalado y este proyecto usa ${version}; ejecuta \`${command}\`.` : null;
}

function projectOs(args, options) {
  const toolchain = resolveLocalToolchain(ROOT);
  const { directory, isolated, relative } = toolchain;
  const binary = path.join(directory, 'node_modules', 'create-project-engineering-os', 'bin', 'project-os.mjs');
  if (!existsSync(binary)) {
    throw new Error(`PEOS no está instalado en ${isolated ? relative : 'esta carpeta'}; ejecuta \`${inspectTools(toolchain).command}\`.`);
  }
  const result = run(process.execPath, [binary, ...args], { cwd: ROOT, ...options });
  if (result.error) throw result.error;
  return result;
}

// Sin PEOS no se puede calcular qué falta, pero las reglas y el pedido están escritos.
const written = (reason, tope) => statusText(ROOT, { cambios: openChanges(ROOT), estado: `No pude calcular qué falta: ${reason}`, tope });

function sessionText() {
  try {
    const { status, stderr, stdout } = projectOs(['status', '--sesion'], { timeout: STATUS_LIMIT_MS });
    if (status === 0 && stdout) return stdout;
    return written(updateAdvice() ?? (stderr.trim().split('\n')[0] || `project-os status terminó con ${status}.`));
  } catch (error) {
    // Si lo que tardó fue leer un archivo enorme, aquí tardaría lo mismo: al agente le queda poco tiempo de espera.
    return error.code === 'ETIMEDOUT' ? written(`project-os status tardó más de ${STATUS_LIMIT_MS / 1000} s.`, 32_768) : written(error.message);
  }
}

async function sessionStart() {
  // Apagarlo en la configuración de Git no cambia ningún archivo: `sync --check` sigue en orden.
  const setting = run('git', ['config', '--type=bool', '--get', 'project-os.sesion'], { cwd: ROOT });
  if (setting.stdout.trim() === 'false') process.exit(0);
  const received = process.stdin.isTTY ? '' : await Promise.race([readAll(process.stdin), wait(1000, '')]);
  let input = {};
  try {
    input = Object(JSON.parse(received));
  } catch {
    // Sin datos del agente se contesta con texto sin formato.
  }
  const text = sessionText();
  const answer = ANSWERS.find(([field]) => field in input)?.[1];
  process.stdout.write(answer ? `${JSON.stringify(answer(text))}\n` : text, () => process.exit(0));
}

// Solo lo que la compuerta rechaza detiene un commit. Si no pudo revisarlo, se dice qué arreglar y pasa: lo verá la CI.
function reviewCommit(args) {
  const { status, stderr, stdout } = projectOs(args);
  if (status === 2) {
    const [, reason, advice] = stdout.match(/^FALLA (.*)\n +Qué hacer: (.*)$/m) ?? [];
    throw new Error(reason
      ? `${reason} ${advice.replace(/ Por esta vez, usa --base .*/, '')}`
      : updateAdvice() ?? stderr.trim().split('\n')[0]);
  }
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  return status;
}

const args = process.argv.slice(2);
const commit = args.includes('--staged');
if (args[0] === 'session-start') {
  await sessionStart();
} else {
  try {
    process.exitCode = (commit ? reviewCommit(args) : projectOs(args, { stdio: 'inherit' }).status) ?? 1;
    const advice = process.exitCode === 2 && updateAdvice();
    if (advice) process.stderr.write(`${advice}\n`);
  } catch (error) {
    // Un worktree nuevo no tiene node_modules: ahí el commit no se detiene. En la CI sí falla.
    process.stderr.write(commit ? `AVISO Este commit no se revisó; lo hará la CI. ${error.message}\n` : `FALLA ${error.message}\n`);
    process.exitCode = commit ? 0 : 1;
  }
}
