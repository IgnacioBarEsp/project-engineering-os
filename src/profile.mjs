import { access, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { runBootstrapOrSync } from './commands.mjs';
import { CONFIG_RELATIVE_PATH, DEFAULT_BLUEPRINT_ROOT, EXIT_CODES } from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { readJsonFile, stableStringify } from './json.mjs';
import { assertNoSymlinkEscape, resolveInside } from './paths.mjs';

const CATALOG_RELATIVE_PATH = '.project-os/profiles.json';
const WEB_CHECK_RELATIVE_PATH = '.project-os/web-check.mjs';
const CORE_PROFILES = ['documentation', 'harness-tooling'];
const USAGE = 'project-os profile <enable|disable> <perfil> [--target <ruta>] [--json]';

async function readProjectJson(root, relative) {
  await assertNoSymlinkEscape(root, relative);
  const absolute = resolveInside(root, relative);
  const value = await readJsonFile(absolute, { label: relative, optional: true });
  if (value === null) {
    throw new ConstructorError('PROFILE_PROJECT_NOT_READY', `Falta ${relative} en ${root}.`, {
      remediation: 'Prepara primero la carpeta con project-os bootstrap --target <ruta>.',
    });
  }
  return { absolute, relative, raw: await readFile(absolute), value };
}

/** Escribe el JSON con la sangría, los fines de línea y el final que ya tenía el archivo. */
function formatLike(raw, value) {
  const text = raw.toString('utf8');
  const indent = text.match(/^[ \t]+(?=")/m)?.[0] ?? '';
  const json = JSON.stringify(value, null, indent) + (text.endsWith('\n') ? '\n' : '');
  return text.includes('\r\n') ? json.replaceAll('\n', '\r\n') : json;
}

/** Cambia los dos archivos que declaran perfiles y sincroniza; si sync no puede aplicar, los deja como estaban. */
export async function runProfile({ active, id, targetRoot = process.cwd() }) {
  const root = resolve(targetRoot);
  if (CORE_PROFILES.includes(id)) {
    throw new ConstructorError('PROFILE_CORE', `${id} es parte del núcleo y siempre está activo.`);
  }
  const config = await readProjectJson(root, CONFIG_RELATIVE_PATH);
  const catalog = await readProjectJson(root, CATALOG_RELATIVE_PATH);
  const profiles = catalog.value.profiles ?? [];
  const profile = profiles.find((entry) => entry.id === id);
  if (!profile) {
    throw new ConstructorError('PROFILE_UNKNOWN', `No existe el perfil ${id}.`, {
      remediation: `Usa uno de estos: ${profiles.map((entry) => entry.id).filter((entry) => !CORE_PROFILES.includes(entry)).join(', ')}.`,
    });
  }

  // Un perfil declarado en un solo archivo cuenta como activo: así un comando basta aunque haya varios a medias.
  const selected = new Set([...config.value.activeProfiles ?? [], ...catalog.value.active ?? []]);
  if (active) selected.add(id);
  else selected.delete(id);
  config.value.activeProfiles = [...selected];
  catalog.value.active = [...selected];
  for (const entry of profiles) {
    const decision = `project-os profile enable ${entry.id}`;
    entry.active = selected.has(entry.id);
    if (entry.active && !CORE_PROFILES.includes(entry.id)) entry.activationDecision ??= decision;
    else if (entry.activationDecision === decision) delete entry.activationDecision;
  }

  const changed = [config, catalog].filter(({ raw, value }) => (
    JSON.stringify(JSON.parse(raw)) !== JSON.stringify(value)
  ));
  try {
    for (const { absolute, raw, value } of changed) await writeFile(absolute, formatLike(raw, value));
    const sync = await runBootstrapOrSync({ command: 'sync', targetRoot: root });
    const targets = (operation) => (
      sync.plan.operations.filter((item) => item.operation === operation).map((item) => item.target)
    );
    return {
      command: `profile ${active ? 'enable' : 'disable'}`,
      created: targets('create'),
      profile: id,
      status: changed.length > 0 || sync.mutationPerformed ? 'APPLIED' : 'IN_SYNC',
      transaction: sync.transaction.transactionId,
      updated: [...changed.map(({ relative }) => relative), ...targets('update')],
      webCheck: await access(join(root, WEB_CHECK_RELATIVE_PATH)).then(() => true, () => false),
    };
  } catch (error) {
    for (const { absolute, raw } of changed) await writeFile(absolute, raw);
    throw error;
  }
}

function profileText({ command, created, profile, status, updated, webCheck }) {
  const lines = [
    `[${status}] ${command} ${profile}`,
    ...created.map((target) => `Creado: ${target}`),
    ...updated.map((target) => `Actualizado: ${target}`),
  ];
  if (command === 'profile enable') {
    lines.push('Comprueba el resultado con project-os doctor.');
    if (profile === 'ui' && webCheck) {
      lines.push(`Opcional: con la web en marcha, ejecuta node ${WEB_CHECK_RELATIVE_PATH} http://localhost:3000 con tu dirección.`);
    } else if (profile === 'ui') {
      lines.push(
        `No está ${WEB_CHECK_RELATIVE_PATH}: el proyecto lo quitó y sync no lo repone. Si lo quieres, cópialo de`,
        `  ${join(DEFAULT_BLUEPRINT_ROOT, 'core', 'project-os', 'web-check.mjs')}`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

export async function runProfileCli(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      args: argv,
      options: { json: { type: 'boolean' }, target: { type: 'string' } },
    });
  } catch (error) {
    throw new ConstructorError('PROFILE_USAGE', error.message, { remediation: USAGE, cause: error });
  }
  const { positionals: [action, id, ...rest], values } = parsed;
  if (!['enable', 'disable'].includes(action) || !id || rest.length > 0) {
    throw new ConstructorError('PROFILE_USAGE', 'Indica enable o disable y un solo perfil.', { remediation: USAGE });
  }
  const result = await runProfile({ active: action === 'enable', id, targetRoot: values.target });
  process.stdout.write(values.json ? stableStringify(result) : profileText(result));
  return EXIT_CODES.success;
}
