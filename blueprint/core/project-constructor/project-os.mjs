#!/usr/bin/env node
// Corre el PEOS instalado en este proyecto, sin red. Lo llaman el pre-commit, la CI y, con `session-start`,
// el inicio de sesión de cada agente: ahí informa y nunca bloquea.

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
// Cada agente se reconoce por un campo que solo él envía. Claude Code y Codex leen texto sin formato.
const ANSWERS = [
  ['cursor_version', (text) => ({ additional_context: text })],
  ['workspacePaths', (text) => ({ injectSteps: [{ systemMessage: { systemMessage: text } }] })], // Antigravity
  ['timestamp', (text) => ({ additionalContext: text })], // Copilot
];

function projectOs(args, options) {
  const { directory } = resolveLocalToolchain(ROOT);
  const binary = path.join(directory, 'node_modules', 'create-project-engineering-os', 'bin', 'project-os.mjs');
  if (!existsSync(binary)) throw new Error('PEOS no está instalado en esta carpeta; ejecuta `npm install`.');
  const result = spawnSync(process.execPath, [binary, ...args], { cwd: ROOT, windowsHide: true, ...options });
  if (result.error) throw result.error;
  return result;
}

// Sin PEOS no se puede calcular qué falta, pero el pedido está escrito: se copia tal cual.
function rawRequests(reason) {
  const folder = path.join(ROOT, CHANGES);
  const files = (existsSync(folder) ? readdirSync(folder) : []).filter((id) => id !== 'archive')
    .map((id) => `${CHANGES}/${id}/proposal.md`).filter((file) => existsSync(path.join(ROOT, file)));
  const parts = files.map((file) => {
    const proposal = readFileSync(path.join(ROOT, file), 'utf8');
    return `${file} dice:\n${proposal.slice(Math.max(0, proposal.search(/^## Pedido/m))).slice(0, Math.floor(1500 / files.length))}`;
  });
  const text = [`No pude calcular qué falta: ${reason}`, ...parts, 'Lee completo el cambio que toque, y DECISIONES.md.'].join('\n\n');
  return `${Buffer.from(text).subarray(0, MAX_BYTES - 4).toString('utf8').replace(/\uFFFD$/, '')}\n`;
}

function sessionText() {
  try {
    const { status, stderr, stdout } = projectOs(['status'], { encoding: 'utf8', timeout: STATUS_LIMIT_MS });
    if (status === 0 && stdout) return stdout;
    return rawRequests(stderr.trim().split('\n')[0] || `project-os status terminó con ${status}.`);
  } catch (error) {
    return rawRequests(error.code === 'ETIMEDOUT' ? `project-os status tardó más de ${STATUS_LIMIT_MS / 1000} s.` : error.message);
  }
}

async function sessionStart() {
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
    process.stderr.write(`FALLA ${error.message}\n`);
    process.exitCode = 1;
  }
}
