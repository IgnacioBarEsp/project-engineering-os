#!/usr/bin/env node

import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONSTRUCTOR_VERSION, PACKAGE_NAME } from '../src/constants.mjs';
import { inspectSpecPurposes, specPurposeRecovery } from '../src/spec-purpose.mjs';
import { documentedVersionFailures, versionedDocuments } from './documented-versions.mjs';
import { inspectPublicGuidance } from './public-guidance.mjs';
import { inspectScreenshotProvenance } from './screenshot-provenance.mjs';
import {
  extractPromptContract,
  routerContractFailures,
  routerParityFailures,
  stagePromptFailures,
} from './prompt-contract.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readme = await readFile(path.join(root, 'README.md'), 'utf8');
const failures = [];
failures.push(...await inspectPublicGuidance(root));
failures.push(...await inspectScreenshotProvenance(root));
const links = [...readme.matchAll(/\[[^\]]+\]\(([^)#]+)(?:#[^)]+)?\)/g)]
  .map((match) => match[1])
  .filter((href) => !/^[a-z]+:/i.test(href));
for (const href of links) {
  try {
    await access(path.resolve(root, href));
  } catch {
    failures.push(`link ${href}`);
  }
}
// La versión del comando documentado se deriva del paquete. Hardcodearla obliga a recordarla en cada bump
// y convierte al check en una segunda fuente de verdad capaz de desalinearse.
for (const command of [
  `npx --yes ${PACKAGE_NAME}@${CONSTRUCTOR_VERSION} bootstrap --target .`,
  'node .project-constructor/project-os.mjs upgrade --target . --check',
  'node .project-constructor/project-os.mjs debt check --root .',
  'node .project-constructor/project-os.mjs rollback --target . --transaction <id>',
]) {
  if (!readme.includes(command)) failures.push(`command ${command}`);
}

// Una versión anterior citada como comando ejecutable envejece en silencio: el lector la copiaría creyendo
// que instala lo que el documento describe.
failures.push(...documentedVersionFailures(
  await versionedDocuments(root), CONSTRUCTOR_VERSION, await readFile(path.join(root, 'CHANGELOG.md'), 'utf8'),
));
for (const required of [
  'docs/USER_GUIDE.md',
  'docs/RECOVERY.md',
  'docs/prompts/PROMPT_ROUTER_INICIO.md',
  'docs/prompts/PROMPT_00_BOOTSTRAP_ENTORNO.md',
  'docs/prompts/PROMPT_01_DISCOVERY_PROYECTO.md',
  'docs/GUIA_MANUAL_USUARIO.md',
]) {
  try {
    await access(path.join(root, required));
  } catch {
    failures.push(`missing ${required}`);
  }
}

const routerSources = {
  root: 'docs/prompts/PROMPT_ROUTER_INICIO.md',
  blueprint: 'blueprint/core/docs/engineering/PROMPT_ROUTER_INICIO.md',
};
const routerContracts = {};
for (const [label, relative] of Object.entries(routerSources)) {
  try {
    routerContracts[label] = extractPromptContract(await readFile(path.join(root, relative), 'utf8'));
  } catch {
    failures.push(`unreadable ${relative}`);
  }
}
for (const [label, contract] of Object.entries(routerContracts)) {
  for (const failure of routerContractFailures(contract)) {
    failures.push(`router ${label}: ${failure}`);
  }
}
if (routerContracts.root && routerContracts.blueprint) {
  for (const failure of routerParityFailures(routerContracts.root, routerContracts.blueprint)) {
    failures.push(`router parity: ${failure}`);
  }
}
for (const [kind, relative] of [
  ['prompt-00', 'docs/prompts/PROMPT_00_BOOTSTRAP_ENTORNO.md'],
  ['prompt-00', 'blueprint/core/docs/engineering/PROMPT_00_BOOTSTRAP_ENTORNO.md'],
  ['prompt-01', 'docs/prompts/PROMPT_01_DISCOVERY_PROYECTO.md'],
  ['prompt-01', 'blueprint/core/docs/engineering/PROMPT_01_DISCOVERY_PROYECTO.md'],
]) {
  try {
    for (const failure of stagePromptFailures(kind, await readFile(path.join(root, relative), 'utf8'))) {
      failures.push(`${relative}: ${failure}`);
    }
  } catch {
    failures.push(`unreadable ${relative}`);
  }
}

// Un Purpose con el texto que siembra el archive pasa `validate --all --strict`, porque OpenSpec solo exige
// que la sección exista. El mismo módulo publicado alimenta `opsx-check`, así que upstream y consumidores
// comparten un único veredicto en vez de dos copias que pueden divergir.
const specPurposes = await inspectSpecPurposes(root);
for (const failure of specPurposes.failures) {
  failures.push(`spec ${failure.capability}: ${failure.kind}. ${specPurposeRecovery(failure)}`);
}

if (failures.length > 0) {
  process.stderr.write(`FAIL docs: ${failures.join(', ')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `PASS docs ${links.length} README links, prompt contract and ${specPurposes.capabilities.length} spec purposes\n`,
  );
}
