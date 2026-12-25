import { readFile } from 'node:fs/promises';

import { ConstructorError } from './errors.mjs';

export function sortJson(value) {
  if (Array.isArray(value)) {
    return value.map(sortJson);
  }

  if (value && typeof value === 'object' && value.constructor === Object) {
    return Object.fromEntries(
      Object.keys(value)
        .sort((left, right) => left.localeCompare(right))
        .map((key) => [key, sortJson(value[key])]),
    );
  }

  return value;
}

export function stableStringify(value, indentation = 2) {
  return `${JSON.stringify(sortJson(value), null, indentation)}\n`;
}

/** Escribe el JSON con la sangría, los fines de línea y el final que ya tenía el archivo. */
export function formatLike(raw, value) {
  const text = raw.toString('utf8');
  const indent = text.match(/^[ \t]+(?=")/m)?.[0] ?? '';
  const json = JSON.stringify(value, null, indent) + (text.endsWith('\n') ? '\n' : '');
  return text.includes('\r\n') ? json.replaceAll('\n', '\r\n') : json;
}

export async function readJsonFile(path, { optional = false, label = path } = {}) {
  let raw;

  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (optional && error?.code === 'ENOENT') {
      return null;
    }

    throw new ConstructorError('JSON_READ_FAILED', `No se pudo leer ${label}.`, {
      details: error?.code ?? error?.message,
      remediation: `Compruebe que ${label} exista y sea legible.`,
      cause: error,
    });
  }

  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new ConstructorError('JSON_INVALID', `${label} no contiene JSON válido.`, {
      details: error.message,
      remediation: `Corrige ${label}: si dentro ves \`<<<<<<<\`, quedó una mezcla de Git a medias. Guárdalo en UTF-8 sin BOM y repite el comando.`,
      cause: error,
    });
  }
}
