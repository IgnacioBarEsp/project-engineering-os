/* global process */

import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import { programEnvironment } from './toolchain.mjs';

// El único sitio que lanza un programa y lee su salida, en el CLI y en los scripts que quedan en cada proyecto.
//
// En el entorno cerrado de Codex en Windows (`windows.sandbox = "unelevated"`) Node no puede abrir las tuberías con sus
// hijos y da EPERM antes de lanzarlos (openai/codex#57122, libuv/libuv#5464). Con archivos sí puede. Se repite así solo
// si el programa no llegó a empezar; si con archivos también da EPERM, el bloqueo es otro y se devuelve ese error.

export const ASK_OUTSIDE = 'Si estás en un entorno cerrado, como el de Codex, pide permiso para correr este mismo comando fuera y repite.';
export const BLOCKED_ADVICE = `${ASK_OUTSIDE} Si no, mira si el antivirus bloquea ese programa.`;

// Los archivos pueden llevar contenido del repositorio: van en una carpeta propia, que se borra al terminar.
function openFiles(input) {
  const folder = mkdtempSync(path.join(tmpdir(), 'project-os-salida-'));
  const [stdin, ...outputs] = ['entrada', 'salida', 'errores'].map((name) => path.join(folder, name));
  if (input !== undefined) writeFileSync(stdin, input);
  const opened = [...(input === undefined ? [] : [openSync(stdin, 'r')]), ...outputs.map((file) => openSync(file, 'w'))];
  return {
    close() {
      opened.forEach((descriptor) => closeSync(descriptor));
      try {
        rmSync(folder, { force: true, maxRetries: 3, recursive: true });
      } catch { /* Un proceso que sigue vivo los retiene. */ }
    },
    // Por trozos: una salida enorme no cabe en un solo texto.
    each(onText) {
      const buffer = Buffer.alloc(2 ** 16);
      outputs.forEach((file, index) => {
        const [decoder, from] = [new StringDecoder('utf8'), openSync(file, 'r')];
        try {
          let left = fstatSync(from).size; // Lo que siga vivo puede escribir sin parar: se lee hasta donde iba.
          for (let size = 1; left > 0 && size > 0; left -= size) {
            size = readSync(from, buffer, 0, Math.min(left, buffer.length), null);
            onText(index, decoder.write(buffer.subarray(0, size)));
          }
          onText(index, decoder.end());
        } finally {
          closeSync(from);
        }
      });
    },
    read: (encoding) => outputs.map((file) => readFileSync(file, encoding)),
    stdio: input === undefined ? ['ignore', ...opened] : opened,
  };
}

function filesInstead({ error, input, pid, platform, stdio }) {
  if (platform !== 'win32' || error?.code !== 'EPERM' || pid || stdio) return null;
  try {
    return openFiles(input);
  } catch {
    return null; // Tampoco hay dónde escribir: vale el error original.
  }
}

// Como `spawnSync`, en UTF-8 y con la salida nunca nula. Con `encoding: null` da los bytes. Con un `stdio`
// propio no hay tuberías que evitar y se lanza una sola vez.
export function run(command, args, options = {}, { launch = spawnSync, platform = process.platform } = {}) {
  const { input, ...settings } = { encoding: 'utf8', windowsHide: true, ...options, env: programEnvironment(options.env) };
  const text = (result) => ({ ...result, stderr: result.stderr ?? '', stdout: result.stdout ?? '' });
  const first = launch(command, args, { ...settings, input });
  const files = filesInstead({ error: first.error, input, pid: first.pid, platform, stdio: settings.stdio });
  if (files === null) return text(first);
  try {
    const second = launch(command, args, { ...settings, stdio: files.stdio });
    const [stdout, stderr] = files.read(settings.encoding);
    return { ...second, stderr, stdout };
  } finally {
    files.close();
  }
}

// Como `spawn`. `onText(index, text)` recibe la salida (0) y los errores (1): a trozos o, con archivos, todo en `close`.
export function start(command, args, options, onText, { launch = spawn, platform = process.platform } = {}) {
  const begin = (stdio) => launch(command, args, { windowsHide: true, ...options, env: programEnvironment(options.env), stdio });
  let files = null;
  let child;
  try {
    child = begin(['ignore', 'pipe', 'pipe']);
  } catch (error) {
    files = filesInstead({ error, platform });
    if (files === null) throw error;
    try {
      child = begin(files.stdio);
    } catch (second) {
      files.close();
      throw second;
    }
  }
  const streams = [child.stdout, child.stderr];
  streams.forEach((stream, index) => stream?.setEncoding('utf8').on('data', (text) => onText(index, text)));
  return {
    child,
    close() {
      streams.forEach((stream) => stream?.destroy());
      const ended = files;
      files = null;
      try {
        ended?.each(onText);
      } finally {
        ended?.close();
      }
    },
    throughFiles: files !== null,
  };
}
