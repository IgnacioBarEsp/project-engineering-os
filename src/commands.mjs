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
  STORIES_RELATIVE_PATH,
  TRANSACTIONS_RELATIVE_PATH,
} from './constants.mjs';
import { exactPackageEntry, loadBlueprint } from './blueprint.mjs';
import { ConstructorError } from './errors.mjs';
import { materializeHarnessBlueprint } from './harness.mjs';
import { sha256 } from './hash.mjs';
import { formatLike, readJsonFile } from './json.mjs';
import { runOpsxAdapt } from './opsx-adapt.mjs';
import { OPSX_CONTRACT_PATH, runOpsxCheck } from './opsx-check.mjs';
import { isHere, order, undoOrder } from './order.mjs';
import {
  assertPlanWritable,
  buildPlan,
  contentAfter,
  publicPlan,
  RETIRED_WORKFLOW,
} from './plan.mjs';
import { currentScripts, DOCS, isolateToolchain, normalizeAdoptionConsent, startAdoption } from './adoption.mjs';
import { findMentions } from './mentions.mjs';
import { assertNoSymlinkEscape, resolveInside } from './paths.mjs';
import {
  assertCleanForAdoption,
  assertFoldersAvailable,
  gitIgnoredTargets,
  hasOwnFiles,
  preflightTarget,
} from './preflight.mjs';
import { argument, bare, inspectLocalToolchain, inspectTools, isOlder, pinsVersion, projectManager, resolveLocalToolchain } from '../blueprint/core/project-constructor/toolchain.mjs';
import { secureTools } from './safe-openspec.mjs';
import { readInstalledStateWithMigrations, stateNeedsWrite } from './state.mjs';
import { followOpsxContract, readOpsxContract, restoreOpsxFiles, reviewSupersededSeeds } from './superseded-seeds.mjs';
import {
  atomicWrite,
  executePlan,
  findIncompleteTransaction,
  rollbackTransaction,
} from './transaction.mjs';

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
      .filter(([, command]) => /^(?:npm run|project-os) [\w:-]+(?: --target \.)?$/.test(command)) // Los lee un agente.
      .map(([name, command]) => [name, command.startsWith('npm') ? command : order('<orden>', targetRoot, { orden: command.split(' ')[1] })])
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
  let { configuration } = resolveLocalToolchain(targetRoot);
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

// Existieron hasta la 1.0.0. Un script viejo puede llamarlos: dice qué usar en vez de «comando desconocido».
export const RETIRED = new Map([
  ['freshness', '`npm run project-os:doctor` avisa si un recibo guardado venció, y `npm outdated`, qué paquetes tienen versión nueva.'],
  ['github-plan', 'Crea el tablero y las etiquetas en GitHub, o pide a tu agente que lo haga con `gh` y te muestre antes qué va a crear.'],
  ['onboarding-plan', 'Cuéntale a tu agente qué quieres construir: `AGENTS.md` le dice por dónde empezar.'],
  ['tool-catalog', 'Pide a tu agente opciones con su costo y su licencia, y anota la que elijas en `DECISIONES.md`.'],
  ['tracker', 'Crea o conecta el tablero en la página de su servicio. La deuda registrada se sigue enviando a GitHub con `npm run debt:sync`.'],
]);
// Lo que esos comandos dejaban en el proyecto. Ya nada lo lee.
const LEFT_BEHIND = [
  '.project-os/github/discovery-issues.json', '.project-os/onboarding-answers.json', '.project-os/onboarding-state.json',
  '.project-os/tool-catalog.json', '.project-os/tracker-request.json', '.project-os/tracker-transactions', 'docs/engineering/PROMPT_ROUTER_INICIO.md',
];

/** Una línea si queda algo de los comandos retirados. PEOS no quita lo que es de la persona: le dice qué sobra. */
function retiredNotices(targetRoot, { items, mentions }, gone, previousState) {
  const { scripts } = JSON.parse(items.find(({ target }) => target === 'package.json')?.desiredContent || '{}');
  const retired = (script) => String(script).split(/\s+/).some((word, index, words) => RETIRED.has(word) && /project-os(?:\.mjs)?"?$/.test(words[index - 1]));
  const calls = Object.keys(scripts ?? {}).filter((name) => retired(scripts[name]));
  const left = LEFT_BEHIND.filter((file) => !gone.includes(file) && !mentions?.has(file) && existsSync(resolve(targetRoot, file)));
  // Lo que se quedó en otra actualización porque algo lo nombra se sigue usando.
  const used = left.length > 0 ? findMentions(targetRoot, left, { contentOf: contentAfter(items, previousState) }) : null;
  const unused = used ? left.filter((file) => !used.has(file)) : [];
  const steps = [
    ...(calls.length > 0 ? [`quita de package.json ${calls.join(' y ')}: PEOS retiró lo que llaman`] : []),
    ...(unused.length > 0 ? [`si quieres, borra ${unused.join(', ')}: ya nada lo lee, y PEOS no borra lo tuyo`] : []),
  ];
  return steps.length > 0 ? [`${steps.join('; ')}.`] : [];
}

const topFolders = (targets) => [...new Set(targets.map((target) => target.replace(/\/.*/, '/')))].sort().join(', ');

const some = (list) => `${list.slice(0, 3).join('; ')}${list.length > 3 ? `; y ${list.length - 3} más` : ''}`;

/** Qué se queda porque algo de la persona lo nombra, y qué se va aunque lo nombre. */
function mentionNotices(targetRoot, { mentions }, gone) {
  if (!mentions) return ['revisa cuando quieras lo que PEOS ya no usa: la búsqueda de qué archivos tuyos lo nombran tardó demasiado, así que se queda. Ahora es tuyo: bórralo si ya no te sirve.'];
  const [stays, leaves] = [false, true].map((left) => [...mentions].filter(([target]) => gone.includes(target) === left)
    .map(([target, { files }]) => `${target} (en ${files[0]}${files.length > 1 ? ` y ${files.length - 1} más` : ''})`));
  return [
    ...(stays.length > 0 ? [`revisa cuando quieras lo que PEOS ya no usa y se queda porque algo tuyo lo nombra: ${some(stays)}. Ahora es tuyo: bórralo si ya no te sirve.`] : []),
    ...(leaves.length > 0 ? [`Algo tuyo nombra lo que PEOS borra: ${some(leaves)}. Cambia esas líneas. `
      + `Para recuperarlo${isHere(targetRoot) ? '' : ', en la carpeta del proyecto'}: \`git checkout HEAD -- ${argument([...mentions.keys()].find((target) => gone.includes(target)), '<archivo>')}\`, o con HEAD~1 si ya guardaste la actualización en un commit.`] : []),
  ];
}
// Con un lock que no se entiende npm también puede fallar: primero se quita.
const runFirst = ({ broken, command }) => `${broken ? `Recupera ${broken} con Git, o bórralo. Después ejecuta` : 'Ejecuta'} \`${command}\` y repite el comando. No se escribió nada.`;

// Con herramientas de otra versión, lo que se siembra pide comandos que ellas no conocen.
function assertTools(location, accepts) {
  const tools = inspectTools(location, CONSTRUCTOR_VERSION);
  if (accepts(tools)) return;
  throw new ConstructorError('TOOLCHAIN_OUTDATED', `Las herramientas de PEOS en ${location.isolated ? location.relative : 'este proyecto'} no están listas: falta fijar o instalar ${
    (tools.missing.length > 0 ? tools.missing : tools.loose).join(' y ')}.`, { remediation: runFirst(tools) });
}

// Con un comando más viejo que el proyecto, actualizar sería retroceder.
function assertNewest({ command, location, targetRoot, used }) {
  const newer = used.map((version) => String(version).replace(/^[\^~]/, '')).find((version) => isOlder(CONSTRUCTOR_VERSION, version));
  if (!newer) return;
  const tools = inspectTools(location);
  throw new ConstructorError('CLI_OUTDATED', `Este proyecto usa PEOS ${newer} y ejecutaste la versión ${CONSTRUCTOR_VERSION}, que es más vieja.`, {
    remediation: tools.outdated ? runFirst(tools) : `Ejecuta \`${order(command, targetRoot, { version: newer })}\`. No se escribió nada.`,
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

const productRoot = (location) => ({
  ...location, directory: location.projectRoot, isolated: false, manager: projectManager(location.projectRoot), product: location.isolated, relative: '.',
});

/** package.json y package-lock.json de la raíz, solo si les falta fijar esta versión o conservan un script de 0.1.x. */
async function pinRootIdentity({ location, previousState, targetRoot }) {
  const root = productRoot(location);
  const tools = inspectTools(root, CONSTRUCTOR_VERSION);
  const read = (target) => readFile(resolveInside(targetRoot, target)).catch(() => null);
  const [manifest, lock] = [await read('package.json'), await read('package-lock.json')];
  // Con las herramientas aparte, la raíz solo importa si también declara PEOS.
  const owns = !location.isolated || tools.declared !== null;
  const own = manifest && JSON.parse(currentScripts(manifest.toString('utf8')));
  if (owns && tools.declared !== null && ![previousState.packageVersion, CONSTRUCTOR_VERSION].some((version) => pinsVersion(tools.declared, version))) {
    throw new ConstructorError('UPGRADE_DEPENDENCY_COLLISION', `Tu package.json pide PEOS ${tools.declared}, pero este proyecto usa ${previousState.packageVersion}.`, {
      remediation: runFirst(tools),
    });
  }
  const files = [['package.json', manifest, own]];
  if (owns && root.manager === 'npm') {
    const { lockfile } = inspectLocalToolchain(root);
    const packages = lockfile?.packages;
    if (!own || !packages?.['']) {
      throw new ConstructorError('UPGRADE_LOCKFILE_UNUSABLE', `No puedo usar tu ${own ? 'package-lock.json' : 'package.json'}: falta, está dañado o lo hizo un npm muy viejo.`, {
        remediation: runFirst(tools),
      });
    }
    const entry = `node_modules/${PACKAGE_NAME}`;
    files[0][2] = pinDependency(own);
    files.push(['package-lock.json', lock, {
      ...lockfile,
      packages: {
        ...packages,
        '': pinDependency(packages['']),
        [entry]: packages[entry]?.version === CONSTRUCTOR_VERSION ? packages[entry] : exactPackageEntry(),
      },
    }]);
  } else if (owns) {
    assertTools(root, ({ loose }) => loose.length === 0);
  }
  // Reescribir lo que ya dice esta versión, o su `integrity`, sería deriva después de cada `npm install`.
  return files.filter(([, raw, next]) => raw && !isDeepStrictEqual(JSON.parse(raw), next))
    .map(([target, raw, next]) => ({ content: Buffer.from(formatLike(raw, next), 'utf8'), raw, target }));
}

// El registro se ignora a sí mismo: ni un commit ni un rollback lo dejan a la vista de Git.
async function hideTransactions(targetRoot) {
  for (const folder of [TRANSACTIONS_RELATIVE_PATH, OPSX_TRANSACTIONS_RELATIVE_PATH]) {
    await atomicWrite(resolveInside(targetRoot, `${folder}/.gitignore`), Buffer.from('*\n'));
  }
}

// Revertir no cambia lo instalado: el lanzador seguiría con la versión nueva.
function reinstallAfterRollback(targetRoot) {
  try {
    const location = resolveLocalToolchain(targetRoot);
    const root = inspectTools(productRoot(location));
    return [...(location.isolated ? [inspectTools(location)] : []), ...(!location.isolated || root.declared ? [root] : [])]
      .filter(({ installed, version }) => installed && version && installed !== version)
      .map(({ command, installed, version }) => `está instalado PEOS ${installed} y el proyecto volvió a ${version}; ejecuta \`${command}\`.`);
  } catch { return []; }
}

async function materializeUpgradeIdentity({
  blueprint,
  from,
  previousState,
  targetRoot,
}) {
  if (!previousState) {
    throw new ConstructorError(
      'UPGRADE_STATE_REQUIRED',
      'Este proyecto aún no tiene PEOS.',
      {
        remediation: `Guarda tu trabajo con un commit y ejecuta \`${order('bootstrap --adopt', targetRoot)}\`.`,
      },
    );
  }
  const location = resolveLocalToolchain(targetRoot);
  const identity = await pinRootIdentity({ location, previousState, targetRoot });
  // En la raíz con npm, upgrade fija PEOS y después basta `npm ci`; lo demás tiene que estar fijado de antes.
  // Un lock de npm 6 puede estar completo, pero ahí no se puede fijar nada.
  assertTools(location, ({ loose, ready }) => (ready && loose.length === 0) || (
    !location.isolated && location.manager === 'npm' && loose.every((tool) => tool.startsWith(PACKAGE_NAME))));
  const security = await secureTools({
    from,
    identity,
    location,
    seedLock: blueprint.entries.find(({ target }) => target === 'package-lock.json').content,
    targetRoot,
  });
  const { intact, notices } = await reviewSupersededSeeds(blueprint.entries, targetRoot);
  const rewrites = [
    ...security.identity,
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
          remediation: `Ejecuta primero \`${order('sync', targetRoot)}\` y revisa la adopción del archivo antes del upgrade.`,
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
    notices: [...security.notices, ...notices],
    previousState: state,
    projectRecords,
    security,
    targets,
  };
}

async function preparePlan({
  adopt = false,
  adoptProjectSeeds = [],
  blueprintRoot,
  forgiveIgnored = false,
  from,
  readOnly,
  targetRoot,
  upgradeIdentity = false,
}) {
  const preflight = await preflightTarget(targetRoot, {
    writable: !readOnly,
  });
  const incompleteTransaction = await findIncompleteTransaction(preflight.target);
  const loaded = await loadBlueprintAndConfiguration({
    blueprintRoot,
    targetRoot: preflight.target,
  });
  const { baseBlueprint } = loaded;
  let { configuration } = loaded;
  await assertFoldersAvailable(preflight.target, baseBlueprint.entries.map(({ target }) => target));
  const stateResult = await readInstalledStateWithMigrations(preflight.target);
  let previousState = stateResult.state;
  // Las recibe un proyecto que no ha empezado, y `AGENTS.md` las nombra mientras la persona no las borre.
  const stories = previousState
    ? STORIES_RELATIVE_PATH in previousState.files && (existsSync(resolveInside(preflight.target, STORIES_RELATIVE_PATH))
      || gitIgnoredTargets(preflight.target, [STORIES_RELATIVE_PATH]).length > 0)
    : !adopt && !normalizeAdoptionConsent(adoptProjectSeeds).some(({ target }) => target === 'package.json')
      && !hasOwnFiles(preflight.target, baseBlueprint.entries.map(({ target }) => target));
  let blueprint = await materializeHarnessBlueprint({
    baseBlueprint,
    renews: upgradeIdentity || adopt,
    stories,
    targetRoot: preflight.target,
  });
  const externalOwnership = await loadExternalOwnership(
    preflight.target,
    baseBlueprint,
  );
  const adoption = adopt ? await startAdoption(preflight.target) : null;
  const location = resolveLocalToolchain(preflight.target);
  assertNewest({
    command: upgradeIdentity ? `upgrade ${readOnly ? '--check' : '--apply'}` : adopt ? `bootstrap --adopt${readOnly ? ' --dry-run' : ''}` : `sync${readOnly ? ' --check' : ''}`,
    location,
    targetRoot,
    used: [previousState?.packageVersion, ...[location, productRoot(location)].flatMap((place) => {
      const { declared, installed } = inspectTools(place);
      return [installed, declared];
    })],
  });
  let upgradeProjectRecords = {};
  let upgradeTargets = [];
  let notices = [];
  let security = {};
  if (upgradeIdentity) {
    const upgrade = await materializeUpgradeIdentity({
      blueprint,
      from,
      previousState,
      targetRoot: preflight.target,
    });
    blueprint = upgrade.blueprint;
    previousState = upgrade.previousState;
    upgradeProjectRecords = upgrade.projectRecords;
    upgradeTargets = upgrade.targets;
    ({ notices, security } = upgrade);
  }
  if (adoption?.pinned && adoption.manager === 'npm' && !previousState) {
    throw new ConstructorError('ADOPTION_VERSION_PINNED', `Tu package.json fija PEOS ${adoption.pinned} y hace falta ${CONSTRUCTOR_VERSION}.`, {
      remediation: `Ejecuta \`${inspectTools(location, CONSTRUCTOR_VERSION).command}\`, guarda el cambio con un commit y repite el comando. No se escribió nada.`,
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
    if (adoption.toolchainRoot) adoption.next = `npm ci --ignore-scripts --prefix ${argument(adoption.toolchainRoot, '<carpeta>')}`;
  }
  const plan = await buildPlan({
    adoption,
    adoptProjectSeeds,
    blueprint,
    configuration,
    files: security.files,
    previousState,
    forgiveIgnored,
    stateMigrations: stateResult.migrations,
    resumeJournal: incompleteTransaction,
    targetRoot: preflight.target,
  });
  const gone = plan.items.filter(({ desiredContent, operation }) => desiredContent === null && ['delete', 'resume-applied'].includes(operation)).map(({ target }) => target);
  notices = [...notices, ...mentionNotices(preflight.target, plan, gone), ...(upgradeIdentity ? retiredNotices(preflight.target, plan, gone, previousState) : [])];
  if (gone.includes(RETIRED_WORKFLOW)) {
    notices = [...notices, `${RETIRED_WORKFLOW} se borra: ahora lo hace «Compuerta». Si en GitHub tienes «Constructor advisory» `
      + 'o «Advisory signal contract» como control obligatorio, tus PR lo esperarían para siempre: en Settings, en Branches o en Rules, '
      + 'quítalo de los obligatorios y marca «Compuerta».'];
  }
  if (plan.excluded.length > 0) {
    notices = [...notices, `tu .gitignore excluye ${topFolders(plan.excluded)} y en esta copia faltan archivos de PEOS (${plan.excluded.length}). No es un error; para crearlos aquí, \`node .project-constructor/project-os.mjs sync\`.`];
  }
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
      adoption.notes.push(`Tu .gitignore excluye archivos de PEOS en ${topFolders(ignored)}: no llegarán a GitHub ni a otra copia del proyecto. Quita esa regla para guardarlos.`);
    }
  } else {
    if (plan.conflicts.length > 0 && !previousState && !incompleteTransaction) {
      notices.push(`si el proyecto ya existía, usa \`${order('bootstrap --adopt', targetRoot)}\`: agrega PEOS y conserva tus archivos.`);
    }
    if (plan.items.some(({ operation }) => operation === 'adopt')) {
      notices.push(`si alguno de los archivos que conservé es de hooks, \`${order('hooks', targetRoot)}\` le suma lo de PEOS.`);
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
    security,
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
    forgiveIgnored: check && command === 'sync',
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
      throw new ConstructorError('ADOPTION_ALREADY_INSTALLED', `Este proyecto ya tiene PEOS; para actualizarlo ejecuta \`${order('upgrade --apply', targetRoot)}\`.`, {
        details: materialItems.map((item) => item.target),
        remediation: `Si solo cambiaste las fuentes de .project-os/, usa \`${order('sync', targetRoot)}\`. No se escribió nada.`,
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
      notices: prepared.notices,
      plan: reportedPlan,
      rollback: incomplete && undoOrder(incomplete, targetRoot),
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
    notices: prepared.notices,
    plan: planView,
    rollback: isInSync ? null : undoOrder(transaction.transactionId, targetRoot),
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
  toolsRoot = targetRoot, // Al abrir un PR se actualiza una copia, que no tiene nada instalado.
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
      applyUpgrade: (copy) => runUpgrade({
        apply: true,
        blueprintRoot,
        check: false,
        injectFailureAfter,
        openPr: false,
        targetRoot: copy,
        toolsRoot: resolve(targetRoot),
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
    from: toolsRoot === targetRoot ? undefined : targetRoot, // La copia del PR se borra: las órdenes valen en la carpeta de la persona.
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
        ? undoOrder(incomplete, targetRoot)
        : 'La aplicación creará un journal con rollback explícito.',
      secured: prepared.security.secured,
      status: hasDrift ? 'DRIFT' : 'IN_SYNC',
      targetVersion: CONSTRUCTOR_VERSION,
    };
  }
  await assertPlanWritable(prepared.preflight.target, prepared.plan);
  // Al reanudar, el contrato pudo cambiar antes del corte: si esa operación lo cambia, hay que adaptar.
  const renews = prepared.incompleteTransaction?.operations.some(({ target }) => target === OPSX_CONTRACT_PATH);
  const opsxContract = renews ? '' : await readOpsxContract(prepared.preflight.target);
  const transaction = await executePlan({
    command: 'upgrade',
    injectFailureAfter,
    plan: prepared.plan,
    resumeJournal: prepared.incompleteTransaction,
    targetRoot: prepared.preflight.target,
  });
  const opsx = await followOpsxContract(opsxContract, prepared.preflight.target, toolsRoot);
  await hideTransactions(prepared.preflight.target); // El .gitignore que sembró 1.0.0 no cubre las de OpenSpec.
  const location = resolveLocalToolchain(prepared.preflight.target);
  const root = productRoot(location);
  const { command, declared, ready } = inspectTools(root, CONSTRUCTOR_VERSION, root.projectRoot);
  const install = new Set([
    ...(prepared.security.secured.length > 0 ? [inspectTools(location, CONSTRUCTOR_VERSION, root.projectRoot).command] : []),
    ...(declared && !ready ? [command] : []),
  ]);
  return {
    command: 'upgrade',
    exitCode: EXIT_CODES.success,
    incompleteTransaction: null,
    migrations: prepared.plan.migrations,
    mode: 'apply',
    mutationPerformed: transaction.transactionId !== null,
    next: { init: opsx.init, install: [...install], run: `${root.manager} run` },
    notices: [...prepared.notices, ...opsx.notices],
    secured: prepared.security.secured,
    plan: { ...planView, operations: [...planView.operations, ...opsx.operations] },
    rollback: transaction.transactionId && undoOrder(transaction.transactionId, targetRoot),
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
      remediation: last ? `La última se deshace con: ${undoOrder(last, targetRoot)}` : 'No hay ninguna operación de PEOS que revertir aquí.',
    });
  }
  let notices = [];
  const result = await rollbackTransaction({
    beforeFinish: async (journal) => { notices = await restoreOpsxFiles(preflight.target, journal); },
    targetRoot: preflight.target,
    transactionId,
  });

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
    notices: [
      ...pendingProfiles.map((id) => (
        `decide el perfil ${bare(id, '<perfil>')}, que el rollback no cambia. Para aplicarlo: \`${order('profile enable <perfil>', targetRoot, { perfil: id })}\`. Para quitarlo: \`${order('profile disable <perfil>', targetRoot, { perfil: id })}\`.`
      )),
      ...reinstallAfterRollback(preflight.target),
      ...notices,
    ],
    pendingProfiles,
    status: result.wasAlreadyRolledBack ? 'ALREADY_ROLLED_BACK' : 'ROLLED_BACK',
    ...result,
  };
}

export { runOpsxAdapt, runOpsxCheck };
