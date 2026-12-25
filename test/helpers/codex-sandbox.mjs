// Precarga (`node --import`) que imita en cualquier sistema el entorno cerrado de Codex en Windows: las tuberías dan
// EPERM antes de lanzar nada, `taskkill` no está permitido y `.git` se puede leer pero no escribir. Con
// PROJECT_OS_TEST_BLOCK_ALL, ni con archivos se puede.
import childProcess from 'node:child_process';
import { writeSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const { spawn, spawnSync } = childProcess;
const system = process.platform;
const pretend = (value) => Object.defineProperty(process, 'platform', { value });
const denied = (syscall) => Object.assign(new Error(`${syscall} EPERM`), { code: 'EPERM', errno: -4048, syscall });
const refuses = ({ stdio = 'pipe' } = {}) => process.env.PROJECT_OS_TEST_BLOCK_ALL === '1' || [stdio].flat().includes('pipe');
// Node elige el intérprete de comandos según el sistema: al lanzar de verdad tiene que ver el real.
const real = (launch, args) => {
  pretend(system);
  try {
    return launch(...args);
  } finally {
    pretend('win32');
  }
};

childProcess.spawn = (command, args, options) => {
  if (refuses(options)) throw denied('spawn');
  return real(spawn, [command, args, options]);
};
childProcess.spawnSync = (command, args, options) => {
  if (command === 'taskkill') return { error: undefined, pid: 1, status: 1 };
  if (refuses(options)) return { error: denied(`spawnSync ${command}`), pid: 0, status: null, stderr: null, stdout: null };
  if (command === 'git' && args.includes('core.hooksPath') && !args.includes('--get')) {
    writeSync(options.stdio[2], 'error: could not lock config file .git/config: Permission denied\n');
    return { error: undefined, pid: 1, status: 255 };
  }
  return real(spawnSync, [command, args, options]);
};
pretend('win32');
syncBuiltinESMExports();
