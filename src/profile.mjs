import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { runBootstrapOrSync } from './commands.mjs';
import { CONFIG_RELATIVE_PATH, EXIT_CODES } from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { readJsonFile, stableStringify } from './json.mjs';
import { assertNoSymlinkEscape, resolveInside } from './paths.mjs';

const CATALOG_RELATIVE_PATH = '.project-os/profiles.json';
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

  const toggle = (list = []) => (
    active ? [...new Set([...list, id])] : list.filter((entry) => entry !== id)
  );
  config.value.activeProfiles = toggle(config.value.activeProfiles ?? catalog.value.active);
  catalog.value.active = toggle(catalog.value.active);
  profile.active = active;
  const decision = `project-os profile enable ${id}`;
  if (active) profile.activationDecision ??= decision;
  else if (profile.activationDecision === decision) delete profile.activationDecision;

  const changed = [config, catalog].filter(({ raw, value }) => (
    JSON.stringify(JSON.parse(raw)) !== JSON.stringify(value)
  ));
  try {
    for (const { absolute, value } of changed) {
      await writeFile(absolute, `${JSON.stringify(value, null, 2)}\n`);
    }
    const sync = await runBootstrapOrSync({ command: 'sync', targetRoot: root });
    return {
      command: `profile ${active ? 'enable' : 'disable'}`,
      created: sync.plan.operations.filter((item) => item.operation === 'create').map((item) => item.target),
      profile: id,
      status: changed.length > 0 || sync.mutationPerformed ? 'APPLIED' : 'IN_SYNC',
      transaction: sync.transaction.transactionId,
    };
  } catch (error) {
    for (const { absolute, raw } of changed) await writeFile(absolute, raw);
    throw error;
  }
}

function profileText({ command, created, profile, status }) {
  const lines = [`[${status}] ${command} ${profile}`, ...created.map((target) => `Creado: ${target}`)];
  if (command === 'profile enable') {
    lines.push('Comprueba el resultado con project-os doctor.');
    if (profile === 'ui') {
      lines.push('Opcional: declara tus rutas en .project-os/web-check.mjs y, con la web en marcha, ejecuta node .project-os/web-check.mjs');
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
