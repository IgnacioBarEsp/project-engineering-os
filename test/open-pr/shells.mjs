import { spawnSync } from 'node:child_process';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { run } from '../../blueprint/core/project-constructor/run.mjs';

const WINDOWS = process.platform === 'win32';
export const SHELLS = WINDOWS ? ['bash', 'powershell'] : ['bash'];
/** La orden que imprime, tal como se copia. */
export const order = (remediation) => remediation.split('no sigue:\n  ')[1].split('\n')[0];

/** Corre lo que hace falta con esa terminal: el CLI escribe la orden para la que lo ejecutó. */
export async function within(shell, work) {
  const was = process.env.MSYSTEM;
  if (shell === 'bash') process.env.MSYSTEM = 'MINGW64';
  else delete process.env.MSYSTEM;
  try {
    return await work();
  } finally {
    if (was === undefined) delete process.env.MSYSTEM;
    else process.env.MSYSTEM = was;
  }
}

// El bash de Git, y no el de WSL que Windows trae en System32.
export const bash = () => (WINDOWS ? path.join(run('git', ['--exec-path'], {}).stdout.trim(), '../../../bin/bash.exe') : 'bash');
const NPX = (real) => `
import { appendFileSync } from 'node:fs';
if (process.env.NPX_FALLA) { console.error('npx no pudo'); process.exit(1); }
appendFileSync(new URL('npx.txt', import.meta.url), process.argv.slice(2).join(' ') + '\\n');
${real ? `process.argv.splice(2, 2); await import(${JSON.stringify(new URL('../../bin/project-os.mjs', import.meta.url).href)});`
    : `await (await import(${JSON.stringify(new URL('small-upgrade.mjs', import.meta.url).href)})).smallUpgrade(process.cwd());`}
`;

/** Pega ese texto en una terminal de verdad, abierta en la carpeta. Solo `gh` y `npx` son simulados: nada sale de esta máquina. */
export async function paste({ root }, text, { env = {}, real = false, shell }) {
  const bin = `${root} bin`;
  await rm(bin, { force: true, recursive: true });
  await mkdir(bin);
  const files = {
    gh: '#!/bin/sh\necho "$*" >> "$(dirname "$0")/gh.txt"\n', 'gh.cmd': '@echo %*>>"%~dp0gh.txt"\r\n', 'npx.mjs': NPX(real),
    // Como los que instala npm: en PowerShell, `npx` es un `.ps1`.
    npx: '#!/bin/sh\nexec node "$(dirname "$0")/npx.mjs" "$@"\n', 'npx.ps1': '& node "$PSScriptRoot/npx.mjs" $args\nexit $LASTEXITCODE\n',
  };
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(bin, name), content);
  for (const name of ['gh', 'npx']) await chmod(path.join(bin, name), 0o755);
  const variable = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH');
  const [program, args] = shell === 'bash' ? [bash(), ['--norc', '-i']] : ['powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '-']];
  const { stderr, stdout } = spawnSync(program, args, {
    cwd: root, encoding: 'utf8', env: { ...process.env, [variable]: `${bin}${path.delimiter}${process.env[variable]}`, ...env }, input: `${text}\n`,
  });
  const said = async (name) => (await readFile(path.join(bin, name), 'utf8').catch(() => '')).split(/\r?\n/).filter(Boolean);
  return { gh: await said('gh.txt'), npx: await said('npx.txt'), output: `${stdout}\n${stderr}` };
}
