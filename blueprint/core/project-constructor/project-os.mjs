#!/usr/bin/env node
// Corre el PEOS instalado en este proyecto, sin red. Lo llaman el pre-commit, la CI y, con `session-start`,
// el inicio de sesión de cada agente: ahí informa y nunca bloquea.

/* global Buffer, process */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { text as readAll } from 'node:stream/consumers';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { resolveLocalToolchain } from './toolchain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHANGES = 'openspec/changes';
const STATUS_LIMIT_MS = 8000;
const MAX_BYTES = 2048;
const MAX_CHANGES = 6;
// Cada agente se reconoce por un campo que solo él envía. Claude Code y Codex leen texto sin formato.
const ANSWERS = [
  ['cursor_version', (text) => ({ additional_context: text })],
  ['workspacePaths', (text) => ({ injectSteps: [{ systemMessage: { systemMessage: text } }] })], // Antigravity
  ['timestamp', (text) => ({ additionalContext: text })], // Copilot
];

// Lo mismo que quita `status`, línea por línea. Va repetido porque aquí PEOS puede no estar instalado.
const clean = (text) => text.split(/\r?\n/).map((line) => line.replace(/[\s\p{Cc}]+/gu, ' ')
  .replace(/(\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*\u200D(?=\p{Extended_Pictographic}))|\p{Cf}/gu, '$1').trimEnd()).join('\n');
const cut = (text, bytes) => Buffer.from(text).subarray(0, bytes).toString('utf8').replace(/\uFFFD$/, '');

function projectOs(args, options) {
  const { directory, isolated, relative } = resolveLocalToolchain(ROOT);
  const binary = path.join(directory, 'node_modules', 'create-project-engineering-os', 'bin', 'project-os.mjs');
  if (!existsSync(binary)) {
    throw new Error(isolated
      ? `PEOS no está instalado en ${relative}; ejecuta \`npm ci --ignore-scripts --prefix "${relative}"\`.`
      : 'PEOS no está instalado en esta carpeta; ejecuta `npm install`.');
  }
  const result = spawnSync(process.execPath, [binary, ...args], { cwd: ROOT, windowsHide: true, ...options });
  if (result.error) throw result.error;
  return result;
}

const read = (file) => clean(readFileSync(path.join(ROOT, file), 'utf8'));

// Las reglas nuevas están al final de cada lista: si no caben, faltan las más viejas.
function rawRules() {
  let text;
  try {
    text = read('DECISIONES.md').replace(/<!--[\s\S]*?-->/g, '');
  } catch {
    return [];
  }
  return text.split(/^(?=## )/m).map((list) => list.split('\n').filter((line) => line.trim()))
    .filter((list) => list[0]?.startsWith('## ') && list.length > 1).map(([title, ...rules]) => {
    const { length } = rules;
    while (rules.length > 1 && Buffer.byteLength(rules.join('\n')) > 400) rules.shift();
    if (rules.length < length) rules.push(`Hay ${length - rules.length} línea(s) más viejas: lee DECISIONES.md completo antes de seguir.`);
    return [title, ...rules].join('\n');
  });
}

// Sin PEOS no se puede calcular qué falta, pero las reglas y el pedido están escritos: se copian tal cual.
function rawRequests(reason) {
  const folder = path.join(ROOT, CHANGES);
  const files = (existsSync(folder) ? readdirSync(folder) : []).filter((id) => id !== 'archive')
    .map((id) => `${CHANGES}/${id}/proposal.md`).filter((file) => existsSync(path.join(ROOT, file)));
  const shown = files.slice(0, MAX_CHANGES);
  const rules = rawRules();
  const parts = shown.map((file) => {
    let proposal;
    try {
      proposal = read(file);
    } catch (error) {
      return `No puedo leer ${file} (${error.code}).`;
    }
    const request = proposal.slice(Math.max(0, proposal.search(/^## Pedido/m))).trimEnd();
    const part = cut(request, Math.max(40, Math.floor((1700 - Buffer.byteLength(rules.join(''))) / shown.length) - 2 * Buffer.byteLength(file) - 60));
    return `${file} dice:\n${part === request ? part : `${part}…\nTexto cortado: lee ${file} completo antes de seguir.`}`;
  });
  return `${cut([
    clean(`No pude calcular qué falta: ${reason}`),
    `Lee completo el cambio que toque${files.length > shown.length ? ` (hay ${files.length - shown.length} más en ${CHANGES}/)` : ''}, y DECISIONES.md.`,
    ...rules,
    ...parts,
  ].join('\n\n'), MAX_BYTES - 1)}\n`;
}

function sessionText() {
  try {
    const { status, stderr, stdout } = projectOs(['status', '--sesion'], { encoding: 'utf8', timeout: STATUS_LIMIT_MS });
    if (status === 0 && stdout) return stdout;
    return rawRequests(stderr.trim().split('\n')[0] || `project-os status terminó con ${status}.`);
  } catch (error) {
    return rawRequests(error.code === 'ETIMEDOUT' ? `project-os status tardó más de ${STATUS_LIMIT_MS / 1000} s.` : error.message);
  }
}

async function sessionStart() {
  // Apagarlo en la configuración de Git no cambia ningún archivo: `sync --check` sigue en orden.
  const setting = spawnSync('git', ['config', '--type=bool', '--get', 'project-os.sesion'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  if (setting.stdout?.trim() === 'false') process.exit(0);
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

const args = process.argv.slice(2);
if (args[0] === 'session-start') {
  await sessionStart();
} else {
  try {
    process.exitCode = projectOs(args, { stdio: 'inherit' }).status ?? 1;
  } catch (error) {
    // Un worktree nuevo no tiene node_modules: ahí el commit no se detiene. En la CI sí falla.
    const commit = args.includes('--staged');
    process.stderr.write(commit ? `AVISO Este commit no se revisó; lo hará la CI. ${error.message}\n` : `FALLA ${error.message}\n`);
    process.exitCode = commit ? 0 : 1;
  }
}
