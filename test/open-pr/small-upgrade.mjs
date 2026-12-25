import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { CONSTRUCTOR_VERSION, STATE_RELATIVE_PATH } from '../../src/constants.mjs';

export const OPSX_FILE = '.claude/commands/opsx/apply.md';
/** Lo que cambia: agrega un archivo en una carpeta nueva, renueva dos y quita uno. */
export const CHANGES = { '.githooks/pre-commit': '#!/bin/sh\n', 'CLAUDE.md': 'versión nueva\n', 'OPENCODE.md': null, 'docs/PEOS.md': 'nuevo\n' };

/**
 * `upgrade` en pequeño, para lo que solo depende de Git y de `gh`. Como el de verdad, adapta los comandos de OpenSpec solo si
 * está instalado en la carpeta de la persona. El de verdad se prueba en `git-upgrade-pr.test.mjs` y en `by-hand.test.mjs`.
 */
export async function smallUpgrade(copy, toolsRoot = copy) {
  const adapted = existsSync(path.join(toolsRoot, 'node_modules/@fission-ai/openspec')) ? { [OPSX_FILE]: 'adaptado\n' } : {};
  const state = JSON.parse(await readFile(path.join(copy, STATE_RELATIVE_PATH), 'utf8'));
  const changes = { ...CHANGES, ...adapted };
  for (const [file, text] of Object.entries({ ...changes, [STATE_RELATIVE_PATH]: JSON.stringify({ ...state, packageVersion: CONSTRUCTOR_VERSION }) })) {
    const target = path.join(copy, file);
    await mkdir(path.dirname(target), { recursive: true });
    await (text === null ? rm(target, { force: true }) : writeFile(target, text));
  }
  return { notices: [], plan: { operations: Object.keys(changes).map((target) => ({ operation: 'update', target })) }, transaction: {} };
}
