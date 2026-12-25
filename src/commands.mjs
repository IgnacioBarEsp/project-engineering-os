import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import {
  CONFIG_RELATIVE_PATH,
  CONSTRUCTOR_VERSION,
  DEFAULT_BLUEPRINT_ROOT,
  EXIT_CODES,
  OPSX_TRANSACTIONS_RELATIVE_PATH,
  PACKAGE_NAME,
  STATE_RELATIVE_PATH,
  TRANSACTIONS_RELATIVE_PATH,
} from './constants.mjs';
import { exactPackageEntry, loadBlueprint } from './blueprint.mjs';
import { ConstructorError } from './errors.mjs';
import { buildGithubPlan } from './github-plan.mjs';
import { materializeHarnessBlueprint } from './harness.mjs';
import { sha256 } from './hash.mjs';
import { formatLike, readJsonFile } from './json.mjs';
import { runOpsxAdapt } from './opsx-adapt.mjs';
import { runOpsxCheck } from './opsx-check.mjs';
import {
  assertPlanWritable,
  buildPlan,
  publicPlan,
} from './plan.mjs';
import { DOCS, isolateToolchain, npxCommand, projectManager, startAdoption, toolchainRecovery } from './adoption.mjs';
import { assertNoSymlinkEscape, resolveInside } from './paths.mjs';
import {
  assertCleanForAdoption,
  assertFoldersAvailable,
  gitIgnoredTargets,
  preflightTarget,
} from './preflight.mjs';
import { inspectPeos, pinsVersion, resolveLocalToolchain } from '../blueprint/core/project-constructor/toolchain.mjs';
import {
  readInstalledStateWithMigrations,
  stateNeedsWrite,
} from './state.mjs';
import { followOpsxContract, readOpsxContract, reviewSupersededSeeds } from './superseded-seeds.mjs';
import {
  atomicWrite,
  executePlan,
  findIncompleteTransaction,
  rollbackTransaction,
} from './transaction.mjs';

async function loadConfiguration(targetRoot) {
  try { return resolveLocalToolchain(targetRoot).configuration; }
  catch (error) {
    throw new ConstructorError(error.code ?? 'TOOLCHAIN_CONFIGURATION_INVALID', error.message, { cause: error, remediation: error.remediation });
  }
}

async function isDeclaredUpstream(targetRoot) {
  const governancePath = '.project-os/repository-governance.json';
  const packagePath = 'package.json';
  await Promise.all([
    assertNoSymlinkEscape(targetRoot, governancePath),
    assertNoSymlinkEscape(targetRoot, packagePath),
  ]);
  const governance = await readJsonFile(
    resolveInside(targetRoot, governancePath),
    { label: governancePath, optional: true },
  );
  const packageManifest = await readJsonFile(
    resolveInside(targetRoot, packagePath),
    { label: packagePath, optional: true },
  );
  return governance?.repositoryKind === 'upstream'
    && packageManifest?.name === PACKAGE_NAME;
}

function skippedConsumerCheck(command) {
  return {
    command,
    dryRun: true,
    exitCode: EXIT_CODES.success,
    mode: 'check',
    mutationPerformed: false,
    skipReason: 'El upstream no consume el layout gestionado; valida este check en un fixture consumidor.',
    status: 'SKIP',
  };
}

async function loadExternalOwnership(targetRoot, baseBlueprint) {
  const relative = '.project-os/openspec-ownership.json';
  let contract = await readJsonFile(
    resolveInside(targetRoot, relative),
    {
      label: relative,
      optional: true,
    },
  );
  if (contract === null) {
    const seed = baseBlueprint.entries.find((entry) => entry.target === relative);
    if (seed?.content) {
      try {
        contract = JSON.parse(seed.content.toString('utf8'));
      } catch (error) {
        throw new ConstructorError(
          'EXTERNAL_OWNERSHIP_SEED_INVALID',
          `La semilla ${seed.source} no contiene JSON válido.`,
          {
            cause: error,
            details: [error.message],
          },
        );
      }
    }
  }
  if (contract === null) {
    return null;
  }
  if (
    contract.owner !== 'external-openspec'
    || !Array.isArray(contract.generatedGlobs)
    || contract.generatedGlobs.some((glob) => typeof glob !== 'string' || glob === '')
  ) {
    throw new ConstructorError(
      'EXTERNAL_OWNERSHIP_INVALID',
      `${relative} no declara owner external-openspec y generatedGlobs válidos.`,
    );
  }
  const rawCommands = contract.commands ?? {
    update: contract.mutatingCommand,
  };
  const commands = Object.fromEntries(
    Object.entries(rawCommands)
      .filter(([, command]) => typeof command === 'string' && command !== '')
      .sort(([left], [right]) => left.localeCompare(right)),
  );
  return {
    commands,
    generatedGlobs: [...new Set(contract.generatedGlobs)]
      .sort((left, right) => left.localeCompare(right)),
    owner: contract.owner,
  };
}

async function loadBlueprintAndConfiguration({
  blueprintRoot,
  targetRoot,
}) {
  let configuration = await loadConfiguration(targetRoot);
  let baseBlueprint = await loadBlueprint({
    blueprintRoot,
    configuration,
  });

  if (configuration === null) {
    const configSeed = baseBlueprint.entries.find(
      (entry) => entry.target === CONFIG_RELATIVE_PATH,
    );
    if (configSeed?.content) {
      try {
        configuration = JSON.parse(configSeed.content.toString('utf8'));
      } catch (error) {
        throw new ConstructorError(
          'CONFIG_SEED_INVALID',
          `La semilla ${configSeed.source} no contiene JSON válido.`,
          {
            details: error.message,
            cause: error,
          },
        );
      }
      baseBlueprint = await loadBlueprint({
        blueprintRoot,
        configuration,
      });
    }
  }

  return {
    baseBlueprint,
    configuration,
  };
}

// Con herramientas de otra versión, lo que se siembra pide comandos que ellas no conocen.
function assertTools(location, accepts) {
  const tools = inspectPeos(location, CONSTRUCTOR_VERSION);
  if (accepts(tools)) return;
  throw new ConstructorError('TOOLCHAIN_OUTDATED', `${tools.installed ? `Está instalado PEOS ${tools.installed}` : 'PEOS no está instalado'} en ${
    location.isolated ? location.relative : 'este proyecto'}, y hace falta ${CONSTRUCTOR_VERSION}.`, {
    remediation: `Ejecuta \`${tools.command}\` y repite el comando. No se escribió nada.`,
  });
}

// `^x.y.z` y `x.y.z` de esta versión valen igual: se deja como lo escribió npm.
function pinDependency(owner) {
  const next = structuredClone(owner);
  if (next.dependencies?.[PACKAGE_NAME]) {
    delete next.dependencies[PACKAGE_NAME];
    if (Object.keys(next.dependencies).length === 0) delete next.dependencies;
  }
  if (!pinsVersion(next.devDependencies?.[PACKAGE_NAME], CONSTRUCTOR_VERSION)) {
    next.devDependencies = { ...next.devDependencies, [PACKAGE_NAME]: CONSTRUCTOR_VERSION };
  }
  return next;
}

/** package.json y package-lock.json de la raíz, solo si les falta fijar esta versión. */
async function pinRootIdentity({ location, previousState, targetRoot }) {
  const read = async (target) => {
    const raw = await readFile(resolveInside(targetRoot, target)).catch(() => null);
    if (raw === null) return null;
    try {
      return { raw, target, value: JSON.parse(raw.toString('utf8')) };
    } catch (error) {
      throw new ConstructorError('UPGRADE_IDENTITY_JSON_INVALID', `${target} no contiene JSON válido.`, { cause: error });
    }
  };
  const [manifest, lock] = [await read('package.json'), await read('package-lock.json')];
  const declared = manifest?.value.devDependencies?.[PACKAGE_NAME] ?? manifest?.value.dependencies?.[PACKAGE_NAME] ?? null;
  // Con las herramientas aparte, la raíz solo importa si también declara PEOS.
  if (location.isolated && (declared === null || (!lock && pinsVersion(declared, CONSTRUCTOR_VERSION)))) return [];
  if (!manifest) {
    throw new ConstructorError('UPGRADE_IDENTITY_FILE_MISSING', 'upgrade requiere package.json.', {
      remediation: 'Restaura package.json antes de reintentar; no se generará desde datos incompletos.',
    });
  }
  const pinAdvice = async () => {
    const manager = await projectManager(targetRoot);
    return manager === 'npm' || location.isolated
      ? `Ejecuta \`${manager === 'npm' ? 'npm install' : `${manager} add`} -D -E ${PACKAGE_NAME}@${CONSTRUCTOR_VERSION}\` y repite el comando. No se escribió nada.`
      : toolchainRecovery(targetRoot, location);
  };
  if (declared !== null && ![previousState.packageVersion, CONSTRUCTOR_VERSION].some((version) => pinsVersion(declared, version))) {
    throw new ConstructorError('UPGRADE_DEPENDENCY_COLLISION', `${PACKAGE_NAME} fue editado fuera de la release registrada.`, {
      details: `state=${previousState.packageVersion}, manifest=${declared}`,
      remediation: await pinAdvice(),
    });
  }
  if (!lock) {
    throw new ConstructorError('UPGRADE_IDENTITY_FILE_MISSING', 'upgrade requiere package-lock.json.', { remediation: await pinAdvice() });
  }
  const { packages } = lock.value;
  if (!packages?.['']) {
    throw new ConstructorError('UPGRADE_LOCKFILE_SHAPE', 'package-lock.json no usa el formato v3 soportado.', {
      remediation: 'Regenera y revisa un lockfile v3 con npm antes del upgrade.',
    });
  }
  const entry = `node_modules/${PACKAGE_NAME}`;
  const pinned = [
    [manifest, pinDependency(manifest.value)],
    [lock, {
      ...lock.value,
      packages: {
        ...packages,
        '': pinDependency(packages['']),
        [entry]: packages[entry]?.version === CONSTRUCTOR_VERSION ? packages[entry] : exactPackageEntry(),
      },
    }],
  ];
  // Reescribir lo que ya dice esta versión, o su `integrity`, sería deriva después de cada `npm install`.
  return pinned.filter(([{ value }, next]) => !isDeepStrictEqual(value, next))
    .map(([{ raw, target }, next]) => ({ content: Buffer.from(formatLike(raw, next), 'utf8'), raw, target }));
}

// El registro se ignora a sí mismo: ni un commit ni un rollback lo dejan a la vista de Git.
async function hideTransactions(targetRoot, folders = [TRANSACTIONS_RELATIVE_PATH, OPSX_TRANSACTIONS_RELATIVE_PATH]) {
  for (const folder of folders) await atomicWrite(resolveInside(targetRoot, `${folder}/.gitignore`), Buffer.from('*\n'));
}

const productRoot = (location) => ({ ...location, directory: location.projectRoot, isolated: false, relative: '.' });

// Revertir no cambia lo instalado: el lanzador seguiría con la versión nueva.
function reinstallAfterRollback(targetRoot) {
  let location;
  try { location = resolveLocalToolchain(targetRoot); } catch { return []; }
  const root = inspectPeos(productRoot(location));
  return [...(location.isolated ? [inspectPeos(location)] : []), ...(!location.isolated || root.pinned ? [root] : [])]
    .filter(({ installed, version }) => installed && version && installed !== version)
    // `npm install` cambiaría el lock recién devuelto.
    .map(({ command, installed, version }) => `está instalado PEOS ${installed} y el proyecto volvió a ${version}; ejecuta \`${command.replace(/^npm install$/, 'npm ci')}\`.`);
}

async function materializeUpgradeIdentity({
  blueprint,
  previousState,
  targetRoot,
}) {
  if (!previousState) {
    throw new ConstructorError(
      'UPGRADE_STATE_REQUIRED',
      'upgrade requiere un bootstrap previo con state verificable.',
      {
        remediation: `Este proyecto aún no tiene PEOS. Guarda tu trabajo con un commit y ejecuta \`${npxCommand('bootstrap', targetRoot)} --adopt\`.`,
      },
    );
  }
  const location = resolveLocalToolchain(targetRoot);
  if (location.isolated) assertTools(location, ({ ready }) => ready);
  const { intact, notices } = await reviewSupersededSeeds(blueprint.entries, targetRoot);
  const rewrites = [
    ...await pinRootIdentity({ location, previousState, targetRoot }),
    ...intact.filter((seed) => previousState.files?.[seed.target]),
  ];
  const targets = rewrites.map(({ target }) => target);
  const current = Object.fromEntries(rewrites.map(({ raw, target }) => [target, { raw }]));
  const desiredByTarget = Object.fromEntries(rewrites.map(({ content, target }) => [target, content]));
  const entries = blueprint.entries.map((entry) => (
    targets.includes(entry.target)
      ? {
          ...entry,
          content: desiredByTarget[entry.target],
          owner: 'constructor',
          source: `upgrade:${entry.target}#${PACKAGE_NAME}@${CONSTRUCTOR_VERSION}`,
          sourceHash: sha256(desiredByTarget[entry.target]),
        }
      : entry
  ));
  const state = structuredClone(previousState);
  const previousRecords = {};
  const projectRecords = {};
  for (const target of targets) {
    const projectEntry = blueprint.entries.find((entry) => entry.target === target);
    // Un lock creado después de adoptar no tiene registro: upgrade va a escribirlo y desde aquí lo tiene.
    const record = state.files?.[target] ?? (target === 'package-lock.json' && projectEntry
      ? { adopted: true, id: projectEntry.id, seeded: false }
      : null);
    if (!record) {
      throw new ConstructorError(
        'UPGRADE_IDENTITY_OWNER_MISSING',
        `${target} no tiene ownership registrado.`,
        {
          remediation: 'Ejecuta primero sync y revisa la adopción del archivo antes del upgrade.',
        },
      );
    }
    previousRecords[target] = structuredClone(record);
    if (!projectEntry) {
      throw new ConstructorError(
        'UPGRADE_IDENTITY_BLUEPRINT_MISSING',
        `${target} no existe en el blueprint destino.`,
      );
    }
    projectRecords[target] = {
      ...previousRecords[target],
      hash: sha256(desiredByTarget[target]),
      owner: 'project',
      source: projectEntry.source,
      sourceHash: projectEntry.sourceHash,
    };
    state.files[target] = {
      ...record,
      hash: sha256(current[target].raw),
      owner: 'constructor',
    };
  }
  return {
    blueprint: { ...blueprint, entries },
    notices,
    previousState: state,
    projectRecords,
    targets,
  };
}

async function preparePlan({
  adopt = false,
  adoptProjectSeeds = [],
  blueprintRoot,
  readOnly,
  targetRoot,
  upgradeIdentity = false,
}) {
  const preflight = await preflightTarget(targetRoot, {
    writable: !readOnly,
  });
  const loaded = await loadBlueprintAndConfiguration({
    blueprintRoot,
    targetRoot: preflight.target,
  });
  const { baseBlueprint } = loaded;
  let { configuration } = loaded;
  await assertFoldersAvailable(preflight.target, baseBlueprint.entries.map(({ target }) => target));
  let blueprint = await materializeHarnessBlueprint({
    baseBlueprint,
    targetRoot: preflight.target,
  });
  const externalOwnership = await loadExternalOwnership(
    preflight.target,
    baseBlueprint,
  );
  const stateResult = await readInstalledStateWithMigrations(preflight.target);
  let previousState = stateResult.state;
  let upgradeProjectRecords = {};
  let upgradeTargets = [];
  let notices = [];
  if (upgradeIdentity) {
    const upgrade = await materializeUpgradeIdentity({
      blueprint,
      previousState,
      targetRoot: preflight.target,
    });
    blueprint = upgrade.blueprint;
    previousState = upgrade.previousState;
    upgradeProjectRecords = upgrade.projectRecords;
    upgradeTargets = upgrade.targets;
    notices = upgrade.notices;
  }
  const incompleteTransaction = await findIncompleteTransaction(preflight.target);
  const adoption = adopt ? await startAdoption(preflight.target) : null;
  if (adoption?.pinned && adoption.manager === 'npm' && !previousState) {
    throw new ConstructorError('ADOPTION_VERSION_PINNED', `Tu package.json fija PEOS ${adoption.pinned} y hace falta ${CONSTRUCTOR_VERSION}.`, {
      remediation: `Ejecuta \`npm install -D -E ${PACKAGE_NAME}@${CONSTRUCTOR_VERSION}\`, guarda el cambio con un commit y repite el comando. No se escribió nada.`,
    });
  }
  if (adoption) {
    adoption.generatedGlobs = externalOwnership?.generatedGlobs ?? [];
    if (!previousState && adoption.manager !== 'npm') {
      const isolated = isolateToolchain(adoption, blueprint.entries, configuration);
      blueprint = { ...blueprint, entries: isolated.entries };
      configuration = isolated.configuration;
    }
    adoption.toolchainRoot = configuration?.toolchainRoot ?? null;
    if (adoption.toolchainRoot) adoption.next = `npm ci --ignore-scripts --prefix ${adoption.toolchainRoot}`;
  }
  const plan = await buildPlan({
    adoption,
    adoptProjectSeeds,
    blueprint,
    configuration,
    previousState,
    stateMigrations: stateResult.migrations,
    resumeJournal: incompleteTransaction,
    targetRoot: preflight.target,
  });
  for (const target of upgradeTargets) {
    const item = plan.items.find((candidate) => candidate.target === target);
    if (item) {
      item.entry.owner = 'project';
      if (item.stateRecord) {
        item.stateRecord = {
          ...upgradeProjectRecords[target],
          hash: item.afterHash,
        };
      }
    }
    if (plan.proposedState.files[target]) {
      plan.proposedState.files[target] = {
        ...upgradeProjectRecords[target],
        hash: item?.afterHash ?? plan.proposedState.files[target].hash,
      };
    }
  }
  if (upgradeTargets.length > 0) {
    plan.requiresStateWrite = stateNeedsWrite(stateResult.state, plan.proposedState);
    plan.summary.stateUpdate = plan.requiresStateWrite;
    plan.hasDrift = (
      plan.materialItems.length > 0
      || plan.requiresStateWrite
      || plan.conflicts.length > 0
    );
  }

  if (adoption) {
    const ignored = gitIgnoredTargets(preflight.target, [
      STATE_RELATIVE_PATH,
      ...plan.materialItems.filter((item) => item.operation === 'create').map((item) => item.target),
    ]);
    if (ignored.length > 0) {
      const roots = [...new Set(ignored.map((target) => target.replace(/\/.*/, '/')))].sort();
      adoption.notes.push(`Tu .gitignore excluye archivos de PEOS en ${roots.join(', ')}: no llegarán a GitHub ni a otra copia del proyecto. Quita esa regla para guardarlos.`);
    }
  }

  return {
    baseBlueprint,
    blueprint,
    configuration,
    externalOwnership,
    incompleteTransaction,
    notices,
    plan,
    preflight,
    previousState,
    stateMigrations: stateResult.migrations,
    upgradeTargets,
  };
}

export async function runBootstrapOrSync({
  adopt = false,
  adoptProjectSeeds = [],
  blueprintRoot = DEFAULT_BLUEPRINT_ROOT,
  check = false,
  command,
  dryRun = false,
  injectFailureAfter = null,
  targetRoot = process.cwd(),
}) {
  if (!['bootstrap', 'sync'].includes(command)) {
    throw new ConstructorError('COMMAND_INVALID', `Comando mutante desconocido: ${command}.`);
  }

  if (check && command === 'sync') {
    const preflight = await preflightTarget(resolve(targetRoot), { writable: false });
    if (await isDeclaredUpstream(preflight.target)) {
      return skippedConsumerCheck(command);
    }
  }

  const prepared = await preparePlan({
    adopt,
    adoptProjectSeeds,
    blueprintRoot: resolve(blueprintRoot),
    readOnly: check || dryRun,
    targetRoot: resolve(targetRoot),
  });
  const planView = publicPlan(prepared.plan, prepared.externalOwnership);
  const incomplete = prepared.incompleteTransaction?.id ?? null;

  const { hasDrift: pending, materialItems, provenanceOnlyStateChange, proposedState } = prepared.plan;
  if (adopt && prepared.previousState && incomplete === null) {
    const completes = materialItems.length === 1 && materialItems[0].target === 'package.json'
      && proposedState.packageVersion === prepared.previousState.packageVersion
      && proposedState.blueprintHash === prepared.previousState.blueprintHash;
    if (pending && !completes && !provenanceOnlyStateChange) {
      throw new ConstructorError('ADOPTION_ALREADY_INSTALLED', `Este proyecto ya tiene PEOS; para actualizarlo ejecuta \`${npxCommand('upgrade', targetRoot)} --apply\`.`, {
        details: materialItems.map((item) => item.target),
        remediation: 'Si solo cambiaste las fuentes de .project-os/, usa `sync`. No se escribió nada.',
      });
    }
    const { manager, toolchainRoot } = prepared.plan.adoption;
    if (completes && manager !== 'npm' && !toolchainRoot) {
      throw new ConstructorError('ADOPTION_TOOLCHAIN_REQUIRED', `Este proyecto ya tiene PEOS y usa ${manager}: sus herramientas van en una carpeta aparte.`, {
        remediation: `Prepárala según ${DOCS}/ISOLATED_TOOLCHAIN.md, guarda los cambios y repite el comando. No se escribió nada.`,
      });
    }
    if (!completes) {
      return {
        adoption: prepared.plan.adoption,
        command,
        exitCode: EXIT_CODES.success,
        incompleteTransaction: null,
        mode: dryRun ? 'dry-run' : 'apply',
        mutationPerformed: false,
        plan: { ...planView, hasDrift: false },
        status: 'IN_SYNC',
      };
    }
  }

  if (check || dryRun) {
    const provenanceMismatch = (
      check
      && command === 'sync'
      && incomplete === null
      && prepared.plan.provenanceOnlyStateChange
    );
    const hasDrift = !provenanceMismatch && (prepared.plan.hasDrift || incomplete !== null);
    // Archivos al día con herramientas viejas no es estar al día: el lanzador ejecuta las instaladas.
    if (check && !hasDrift) assertTools(resolveLocalToolchain(prepared.preflight.target), ({ outdated }) => !outdated);
    const reportedPlan = provenanceMismatch
      ? {
        ...planView,
        hasDrift: false,
        operations: [],
        summary: { ...planView.summary, stateUpdate: false },
      }
      : { ...planView, hasDrift };
    return {
      ...(adopt ? { adoption: prepared.plan.adoption } : {}),
      command,
      dryRun: true,
      exitCode: check && hasDrift ? EXIT_CODES.drift : EXIT_CODES.success,
      incompleteTransaction: incomplete,
      mode: check ? 'check' : 'dry-run',
      mutationPerformed: false,
      plan: reportedPlan,
      status: provenanceMismatch ? 'PROVENANCE_MISMATCH' : hasDrift ? 'DRIFT' : 'IN_SYNC',
    };
  }

  if (adopt && pending && incomplete === null) {
    assertCleanForAdoption(prepared.preflight);
  }
  if (prepared.previousState) assertTools(resolveLocalToolchain(prepared.preflight.target), ({ outdated }) => !outdated);
  await assertPlanWritable(prepared.preflight.target, prepared.plan);
  if (adopt && pending) await hideTransactions(prepared.preflight.target);
  const transaction = await executePlan({
    command,
    injectFailureAfter,
    plan: prepared.plan,
    resumeJournal: prepared.incompleteTransaction,
    targetRoot: prepared.preflight.target,
  });
  const isInSync = transaction.transactionId === null;

  return {
    ...(adopt ? { adoption: prepared.plan.adoption } : {}),
    command,
    exitCode: EXIT_CODES.success,
    incompleteTransaction: null,
    mode: 'apply',
    mutationPerformed: transaction.transactionId !== null,
    plan: planView,
    status: isInSync ? 'IN_SYNC' : 'APPLIED',
    transaction,
  };
}

export async function runUpgrade({
  apply = false,
  blueprintRoot = DEFAULT_BLUEPRINT_ROOT,
  check = false,
  commandRunner = undefined,
  injectFailureAfter = null,
  openPr = false,
  targetRoot = process.cwd(),
}) {
  if (openPr && (!apply || check)) {
    throw new ConstructorError(
      'UPGRADE_PR_MODE_INVALID',
      '--open-pr exige upgrade --apply.',
      {
        remediation: 'Ejecuta primero --check y después --apply --open-pr.',
      },
    );
  }
  if (apply === check) {
    throw new ConstructorError(
      'UPGRADE_MODE_REQUIRED',
      'upgrade exige exactamente uno de --check o --apply.',
      {
        remediation: 'Previsualiza con --check y ejecuta después con --apply.',
      },
    );
  }
  if (openPr) {
    const { runUpgradePullRequest } = await import('./git-upgrade-pr.mjs');
    return runUpgradePullRequest({
      applyUpgrade: () => runUpgrade({
        apply: true,
        blueprintRoot,
        check: false,
        injectFailureAfter,
        openPr: false,
        targetRoot,
      }),
      runner: commandRunner,
      targetRoot: resolve(targetRoot),
    });
  }
  if (check) {
    const preflight = await preflightTarget(resolve(targetRoot), { writable: false });
    if (await isDeclaredUpstream(preflight.target)) {
      return skippedConsumerCheck('upgrade');
    }
  }
  const prepared = await preparePlan({
    blueprintRoot: resolve(blueprintRoot),
    readOnly: check,
    targetRoot: resolve(targetRoot),
    upgradeIdentity: true,
  });
  const planView = publicPlan(prepared.plan, prepared.externalOwnership);
  const incomplete = prepared.incompleteTransaction?.id ?? null;
  if (check) {
    const hasDrift = prepared.plan.hasDrift || incomplete !== null;
    return {
      command: 'upgrade',
      dryRun: true,
      exitCode: hasDrift ? EXIT_CODES.drift : EXIT_CODES.success,
      incompleteTransaction: incomplete,
      migrations: prepared.plan.migrations,
      mode: 'check',
      mutationPerformed: false,
      notices: prepared.notices,
      plan: { ...planView, hasDrift },
      rollback: incomplete
        ? `project-os rollback --target . --transaction ${incomplete}`
        : 'La aplicación creará un journal con rollback explícito.',
      status: hasDrift ? 'DRIFT' : 'IN_SYNC',
      targetVersion: CONSTRUCTOR_VERSION,
    };
  }
  await assertPlanWritable(prepared.preflight.target, prepared.plan);
  // Al reanudar, el contrato pudo cambiar antes del corte: no sirve para saber si hay que adaptar.
  const opsxContract = prepared.incompleteTransaction ? '' : await readOpsxContract(prepared.preflight.target);
  const transaction = await executePlan({
    command: 'upgrade',
    injectFailureAfter,
    plan: prepared.plan,
    resumeJournal: prepared.incompleteTransaction,
    targetRoot: prepared.preflight.target,
  });
  const opsx = await followOpsxContract(opsxContract, prepared.preflight.target);
  // El .gitignore que sembró 1.0.0 no cubre la segunda; solo se escribe si ya existe, para no dejar una carpeta de más.
  await hideTransactions(prepared.preflight.target, [TRANSACTIONS_RELATIVE_PATH, OPSX_TRANSACTIONS_RELATIVE_PATH]
    .filter((folder) => existsSync(resolveInside(prepared.preflight.target, folder))));
  const { pinned, ready } = inspectPeos(productRoot(resolveLocalToolchain(prepared.preflight.target)), CONSTRUCTOR_VERSION);
  return {
    command: 'upgrade',
    exitCode: EXIT_CODES.success,
    incompleteTransaction: null,
    migrations: prepared.plan.migrations,
    mode: 'apply',
    mutationPerformed: transaction.transactionId !== null,
    next: { install: pinned && !ready ? 'npm ci' : null, run: `${await projectManager(prepared.preflight.target)} run` },
    notices: [...prepared.notices, ...opsx.notices],
    plan: { ...planView, operations: [...planView.operations, ...opsx.operations] },
    rollback: transaction.transactionId
      ? `project-os rollback --target . --transaction ${transaction.transactionId}`
      : null,
    status: transaction.transactionId === null ? 'IN_SYNC' : 'APPLIED',
    targetVersion: CONSTRUCTOR_VERSION,
    transaction,
  };
}

export async function runRollback({
  targetRoot = process.cwd(),
  transactionId,
}) {
  const preflight = await preflightTarget(resolve(targetRoot), {
    writable: true,
  });
  if (!transactionId) {
    const last = (await findIncompleteTransaction(preflight.target))?.id
      ?? (await readJsonFile(resolveInside(preflight.target, STATE_RELATIVE_PATH), { optional: true }).catch(() => null))?.lastTransaction;
    throw new ConstructorError('ROLLBACK_TRANSACTION_REQUIRED', 'rollback requiere --transaction <id>.', {
      remediation: last ? `La última es: --transaction ${last}` : 'No hay ninguna operación de PEOS que revertir aquí.',
    });
  }
  const opsxContract = await readOpsxContract(preflight.target);
  const result = await rollbackTransaction({
    targetRoot: preflight.target,
    transactionId,
  });
  const { notices } = await followOpsxContract(opsxContract, preflight.target);

  // Los perfiles se declaran fuera de la transacción: revertirla no los desactiva.
  const [declared, applied] = await Promise.all([CONFIG_RELATIVE_PATH, STATE_RELATIVE_PATH].map(async (relative) => {
    const value = await readJsonFile(resolveInside(preflight.target, relative), { optional: true }).catch(() => null);
    return Array.isArray(value?.activeProfiles) ? value.activeProfiles : null;
  }));
  const pendingProfiles = declared && applied
    ? [...new Set([...declared, ...applied])].filter((id) => declared.includes(id) !== applied.includes(id))
    : [];

  return {
    command: 'rollback',
    exitCode: EXIT_CODES.success,
    mutationPerformed: !result.wasAlreadyRolledBack,
    notices: [...reinstallAfterRollback(preflight.target), ...notices],
    pendingProfiles,
    status: result.wasAlreadyRolledBack ? 'ALREADY_ROLLED_BACK' : 'ROLLED_BACK',
    ...result,
  };
}

export async function runGithubPlan({
  blueprintRoot = DEFAULT_BLUEPRINT_ROOT,
  targetRoot = process.cwd(),
}) {
  const preflight = await preflightTarget(resolve(targetRoot), {
    writable: false,
  });
  const {
    baseBlueprint,
  } = await loadBlueprintAndConfiguration({
    blueprintRoot: resolve(blueprintRoot),
    targetRoot: preflight.target,
  });
  const plan = await buildGithubPlan({
    baseBlueprint,
    targetRoot: preflight.target,
  });
  return {
    command: 'github-plan',
    exitCode: EXIT_CODES.success,
    mutationPerformed: false,
    plan,
    status: 'PLANNED',
  };
}

export { runOpsxAdapt, runOpsxCheck };
