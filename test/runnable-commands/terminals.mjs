import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { SHELLS, bash } from '../open-pr/shells.mjs';

export const TERMINALS = [...SHELLS, ...(process.platform === 'win32' ? ['cmd'] : [])];
/** Lo que un valor ajeno intentaría dejar en la carpeta. */
export const MARK = 'INYECTADO';

const PROGRAMS = ['gh', 'git', 'node', 'npm', 'npx', 'pnpm'];
const RECORD = `
import { appendFileSync } from 'node:fs';
appendFileSync(new URL('calls.txt', import.meta.url), JSON.stringify(process.argv.slice(2)) + '\\n');
`;

/** Pega cada orden, sola, en esa terminal. Los programas son simulados: solo anotan qué recibieron. */
export function pasteAll(shell, folder, orders) {
  const bin = path.join(path.dirname(folder), `${path.basename(folder)} bin`);
  rmSync(bin, { force: true, recursive: true });
  mkdirSync(bin);
  mkdirSync(folder, { recursive: true });
  const node = process.execPath.replaceAll('\\', '/');
  writeFileSync(path.join(bin, 'record.mjs'), RECORD);
  for (const name of PROGRAMS) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${node}" "$(dirname "$0")/record.mjs" ${name} "$@"\n`);
    chmodSync(path.join(bin, name), 0o755);
    // Como los que instala npm: en PowerShell, `npx` es un `.ps1`.
    writeFileSync(path.join(bin, `${name}.ps1`), `& "${node}" "$PSScriptRoot/record.mjs" ${name} $args\n`);
    writeFileSync(path.join(bin, `${name}.cmd`), `@"${node}" "%~dp0record.mjs" ${name} %*\r\n`);
  }
  const variable = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH');
  const options = { cwd: folder, encoding: 'utf8', env: { ...process.env, [variable]: `${bin}${path.delimiter}${process.env[variable]}` }, windowsHide: true };
  const before = readdirSync(folder);
  let output = '';
  const start = (program, args, more) => {
    const { error, stderr, stdout } = spawnSync(program, args, { ...options, ...more });
    assert.ifError(error);
    output += `${stdout}\n${stderr}`;
  };
  if (shell === 'bash') start(bash(), ['--norc', '-i'], { input: `${orders.join('\n')}\n` });
  if (shell === 'cmd') for (const order of orders) start(order, [], { shell: true });
  if (shell === 'powershell') {
    // PowerShell 5.1 no lee la entrada en UTF-8. `Invoke-Expression` lee cada orden igual que la terminal.
    writeFileSync(path.join(bin, 'orders.json'), JSON.stringify(orders));
    start('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      `foreach ($o in (Get-Content -Raw -Encoding UTF8 '${path.join(bin, 'orders.json').replaceAll("'", "''")}' | ConvertFrom-Json)) { try { Invoke-Expression $o } catch { "$_" } }`]);
  }
  const calls = path.join(bin, 'calls.txt');
  return {
    calls: existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [],
    created: readdirSync(folder).filter((name) => !before.includes(name)),
    output,
  };
}
