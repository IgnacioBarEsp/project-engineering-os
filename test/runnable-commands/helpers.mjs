import assert from 'node:assert/strict';

import { NEW, PEOS, execute, git, peos } from '../upgrade-existing/helpers.mjs';

export const NODE = 'node .project-constructor/project-os.mjs';
export const NPX = `npx --yes ${PEOS}@${NEW}`;

// Lo que se copia: hasta la comilla, el salto de línea o el final.
const ORDER = /\b(?:node (?:"[^"\n]*|[^\s"]*)\.project-constructor\/project-os\.mjs"?|npx --yes create-project-engineering-os@\S+) [^`»\n]+/g;
// La lista «Falta: 1) … 2) …» tiene sus propias pruebas.
export const orders = (text) => text.replace(/^(?:Falta:|En la carpeta del proyecto: falta) 1\).*$/m, '').match(ORDER) ?? [];
// `diff` es el contenido de los archivos, no un mensaje.
const texts = (value, ...skip) => (typeof value === 'string' ? [value]
  : Object.entries(value ?? {}).flatMap(([key, item]) => (key === 'diff' || skip.includes(key) ? [] : texts(item, ...skip))));
const unique = (list) => [...new Set(list)].sort();

// Así contesta PEOS, npm o la terminal cuando una orden está mal escrita o no existe.
const REJECTED = /CLI_|_USAGE|CODE E404|Cannot find module|command not found|not recognized|no se reconoce|Opcion desconocida|Argumento inesperado|(?:exige|requiere) (?:--|un valor)|no está instalado en|^Uso: /m;
export function accepted({ out }, order) {
  assert.doesNotMatch(out, REJECTED, order);
}

/** Corre `args`, exige que el texto y `--json` manden las mismas órdenes, ninguna a secas, y las devuelve. `said` es todo lo que dijeron. */
export async function printed(root, args) {
  const text = (await peos(root, ...args)).out;
  const json = (await peos(root, ...args, '--json')).out;
  const said = texts(JSON.parse(json));
  const found = unique(texts(JSON.parse(json), 'externalOwnership').flatMap(orders));
  // Solo en --json salen los comandos de OpenSpec que declara el contrato y lo que un control da por bueno.
  const shown = JSON.parse(json, (key, value) => (['checks', 'results'].includes(key) ? value.filter(({ status }) => /FAIL|WARN/.test(status)) : value));
  assert.deepEqual(unique(texts(shown, 'externalOwnership').flatMap(orders)), unique(orders(text)), `${args.join(' ')}\n${text}\n${json}`);
  // `project-os debt check: PASS` es el título de un informe.
  for (const item of [text, ...said]) assert.doesNotMatch(item, /(?<![\w./@-])project-os (?!debt \w+: )[a-z]/, args.join(' '));
  return { found, said: [text, ...said], text };
}

/** Lo pega en la terminal, desde la misma carpeta. */
export async function paste(root, order, code) {
  const result = await execute(root, order, [], { shell: true });
  accepted(result, order);
  if (code !== undefined) assert.equal(result.code, code, `${order}\n${result.out}`);
  return result.out;
}

export async function restore(root) {
  await git(root, 'reset', '-q', '--hard');
  await git(root, 'clean', '-qfd');
}
