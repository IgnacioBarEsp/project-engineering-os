import {
  glob,
  lstat,
  readFile,
  readdir,
} from 'node:fs/promises';

import { toolchainRecovery } from './adoption.mjs';
import { OPSX_TRANSACTIONS_RELATIVE_PATH, PACKAGE_ROOT, STATE_RELATIVE_PATH } from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { FULL_HISTORY } from './gate-git.mjs';
import { normalizeLf, sha256 } from './hash.mjs';
import { readJsonFile } from './json.mjs';
import { order } from './order.mjs';
import {
  assertNoSymlinkEscape,
  normalizeRelativePath,
  pathExists,
  resolveInside,
} from './paths.mjs';
import { gitIgnoredTargets, preflightTarget } from './preflight.mjs';
import {
  classifySpecPurpose,
  inspectSpecPurposes,
  specPurposePath,
  specPurposeRecovery,
  SPECS_ROOT,
} from './spec-purpose.mjs';
import { readInstalledState } from './state.mjs';
import { run } from '../blueprint/core/project-constructor/run.mjs';
import { inspectLocalPackage, PINNED_OPENSPEC_VERSION, resolveLocalToolchain } from '../blueprint/core/project-constructor/toolchain.mjs';

export const OPSX_CONTRACT_PATH = '.project-os/openspec-ownership.json';
// El contrato es un archivo del proyecto: la orden que declara no se imprime.
export const OPENSPEC_INIT = 'npm run openspec:init';
const adaptRecovery = (targetRoot) => `Ejecuta \`${order('opsx-adapt', targetRoot)}\`.`;
const LOCAL_OPEN_SPEC = 'node ./.project-constructor/openspec.mjs';
const REQUIRED_WORKFLOWS = Object.freeze(['apply', 'archive', 'propose']);

export const ACTIVE_STATUSES = new Set(['applying', 'failed', 'rolling-back']);
const TERMINAL_STATUSES = new Set(['completed', 'rolled-back']);

// Mover la carpeta basta: opsx-adapt recalcula sus cambios sobre los archivos que encuentre.
export const opsxRecovery = (transactionId) => (
  `Mueva ${OPSX_TRANSACTIONS_RELATIVE_PATH}/${transactionId} fuera de ${OPSX_TRANSACTIONS_RELATIVE_PATH} y repita la misma orden.`
);

// opsx-adapt y opsx-check leen el journal con esta misma función. Devuelve null si no existe: antes de guardarlo
// solo se escriben copias, así que esa transacción no cambió ningún archivo del proyecto.
export async function readOpsxJournal(targetRoot, transactionId) {
  const relative = `${OPSX_TRANSACTIONS_RELATIVE_PATH}/${transactionId}/journal.json`;
  const remediation = opsxRecovery(transactionId);
  let journal;
  try {
    journal = JSON.parse(await readFile(resolveInside(targetRoot, relative), 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw new ConstructorError('OPSX_TRANSACTION_CORRUPT', `No se puede leer ${relative}.`, {
      cause: error,
      details: [error.message],
      remediation,
    });
  }
  if (
    journal?.schemaVersion !== '1.0.0'
    || journal.id !== transactionId
    || journal.command !== 'opsx-adapt'
    || !Array.isArray(journal.operations)
    || (
      !ACTIVE_STATUSES.has(journal.status)
      && !TERMINAL_STATUSES.has(journal.status)
    )
  ) {
    throw new ConstructorError(
      'OPSX_TRANSACTION_CORRUPT',
      `${relative} no cumple el contrato de journal OPSX.`,
      { remediation },
    );
  }
  if (ACTIVE_STATUSES.has(journal.status)) await assertOpsxPaths(targetRoot, journal);
  return journal;
}

// Puede haber llegado con el repositorio: solo se usa si todo lo que nombra queda dentro del proyecto.
export async function assertOpsxPaths(targetRoot, { id, operations }) {
  try {
    await assertNoSymlinkEscape(targetRoot, `${OPSX_TRANSACTIONS_RELATIVE_PATH}/${id}/journal.json`, ...operations.flatMap((operation) => [operation?.backup, operation?.target]));
  } catch (error) {
    throw new ConstructorError('OPSX_TRANSACTION_CORRUPT', `El registro ${id} nombra una ruta fuera del proyecto o dentro de .git. No se usó.`, {
      cause: error,
      details: error.message,
      remediation: opsxRecovery(id),
    });
  }
}

function check(id, status, summary, cause, remediation = null, evidence = {}) {
  return {
    cause,
    evidence,
    id,
    remediation,
    status,
    summary,
  };
}

export function opsxGlobToRegExp(glob) {
  const normalized = normalizeRelativePath(glob, 'generatedGlob');
  let pattern = '^';
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index];
    if (character === '*' && normalized[index + 1] === '*') {
      pattern += '.*';
      index += 1;
    } else if (character === '*') {
      pattern += '[^/]*';
    } else if (character === '?') {
      pattern += '[^/]';
    } else {
      pattern += character.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
    }
  }
  return new RegExp(`${pattern}$`);
}

function countOccurrences(text, needle) {
  let count = 0;
  let cursor = 0;
  while ((cursor = text.indexOf(needle, cursor)) !== -1) {
    count += 1;
    cursor += needle.length;
  }
  return count;
}

export function validateOpsxContract(contract) {
  if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
    throw new ConstructorError(
      'OPSX_CONTRACT_INVALID',
      `${OPSX_CONTRACT_PATH} debe contener un objeto JSON.`,
    );
  }
  if (contract.owner !== 'external-openspec') {
    throw new ConstructorError(
      'OPSX_OWNER_INVALID',
      'El owner OPSX debe ser external-openspec.',
    );
  }
  if (contract.localOnly !== true || contract.allowGlobalFallback !== false) {
    throw new ConstructorError(
      'OPSX_LOCAL_CONTRACT_INVALID',
      'OpenSpec debe permanecer local y sin fallback global.',
      {
        remediation: 'Restaure localOnly=true y allowGlobalFallback=false.',
      },
    );
  }
  if (!Array.isArray(contract.generatedGlobs) || contract.generatedGlobs.length === 0) {
    throw new ConstructorError(
      'OPSX_GLOBS_INVALID',
      'El contrato OPSX debe declarar generatedGlobs.',
    );
  }
  if (!Array.isArray(contract.managedBlocks)) {
    throw new ConstructorError(
      'OPSX_BLOCKS_INVALID',
      'managedBlocks debe ser una lista.',
    );
  }
  for (const command of ['adapt', 'check', 'init', 'update']) {
    if (typeof contract.commands?.[command] !== 'string' || contract.commands[command] === '') {
      throw new ConstructorError(
        'OPSX_COMMANDS_INVALID',
        `commands.${command} debe declarar un comando explícito.`,
      );
    }
  }
  if (
    contract.commandRewrite?.from !== 'openspec'
    || contract.commandRewrite?.to !== LOCAL_OPEN_SPEC
  ) {
    throw new ConstructorError(
      'OPSX_REWRITE_INVALID',
      `commandRewrite debe convertir openspec en ${LOCAL_OPEN_SPEC}.`,
    );
  }
  const forbiddenRendererAction = [
    'mayGenerate',
    'mayPatch',
    'mayMove',
    'mayDelete',
    'mayRollback',
  ].find((key) => contract.generalRenderer?.[key] !== false);
  if (forbiddenRendererAction) {
    throw new ConstructorError(
      'OPSX_RENDERER_OWNERSHIP_DRIFT',
      `generalRenderer.${forbiddenRendererAction} debe ser false.`,
    );
  }
  if (contract.onShapeDrift !== 'FAIL') {
    throw new ConstructorError(
      'OPSX_SHAPE_POLICY_INVALID',
      'onShapeDrift debe ser FAIL para evitar falsos verdes.',
    );
  }

  const generatedGlobs = [...new Set(contract.generatedGlobs.map((glob) => (
    normalizeRelativePath(glob, 'generatedGlob')
  )))].sort();
  const matchers = generatedGlobs.map(opsxGlobToRegExp);
  const seenTargets = new Set();
  const blocks = contract.managedBlocks.map((block, index) => {
    if (
      !block
      || typeof block !== 'object'
      || typeof block.id !== 'string'
      || block.id === ''
      || !REQUIRED_WORKFLOWS.includes(block.workflow)
      || !Array.isArray(block.targets)
      || block.targets.length !== 5
      || typeof block.start !== 'string'
      || block.start === ''
      || typeof block.end !== 'string'
      || block.end === ''
      || block.start === block.end
      || typeof block.content !== 'string'
      || block.content.trim() === ''
    ) {
      throw new ConstructorError(
        'OPSX_BLOCK_SCHEMA_INVALID',
        `managedBlocks[${index}] no declara id/workflow/5 targets/start/end/content válidos.`,
      );
    }
    const targets = block.targets.map((target, targetIndex) => {
      const normalized = normalizeRelativePath(
        target,
        `managedBlocks[${index}].targets[${targetIndex}]`,
      );
      if (!matchers.some((matcher) => matcher.test(normalized))) {
        throw new ConstructorError(
          'OPSX_BLOCK_OUTSIDE_OWNER',
          `El bloque ${block.id} apunta fuera de generatedGlobs: ${normalized}.`,
        );
      }
      if (seenTargets.has(normalized)) {
        throw new ConstructorError(
          'OPSX_BLOCK_TARGET_DUPLICATE',
          `El target ${normalized} aparece en más de un bloque OPSX.`,
        );
      }
      seenTargets.add(normalized);
      return normalized;
    }).sort((left, right) => left.localeCompare(right));
    if (new Set(targets).size !== targets.length) {
      throw new ConstructorError(
        'OPSX_BLOCK_TARGET_DUPLICATE',
        `El bloque ${block.id} repite targets.`,
      );
    }
    if (block.expectedHash !== undefined && !/^[a-f0-9]{64}$/.test(block.expectedHash)) {
      throw new ConstructorError(
        'OPSX_BLOCK_HASH_INVALID',
        `expectedHash de ${block.id} no es SHA-256.`,
      );
    }
    return {
      content: normalizeLf(block.content),
      end: normalizeLf(block.end),
      expectedHash: block.expectedHash ?? null,
      id: block.id,
      required: block.required !== false,
      start: normalizeLf(block.start),
      targets,
      workflow: block.workflow ?? null,
    };
  });
  const workflows = blocks.map((block) => block.workflow).sort();
  if (
    workflows.length !== REQUIRED_WORKFLOWS.length
    || workflows.some((workflow, index) => workflow !== REQUIRED_WORKFLOWS[index])
  ) {
    throw new ConstructorError(
      'OPSX_WORKFLOWS_INVALID',
      'managedBlocks debe declarar exactamente propose, apply y archive.',
    );
  }

  return {
    ...contract,
    generatedGlobs,
    managedBlocks: blocks,
    matchers,
  };
}

export function desiredBlockText(block) {
  const body = block.content.endsWith('\n') ? block.content : `${block.content}\n`;
  return `${block.start}\n${body}${block.end}`;
}

async function checkManagedBlock(targetRoot, block, path) {
  const checkId = `opsx.block.${block.id}.${path}`;
  await assertNoSymlinkEscape(targetRoot, path);
  const absolute = resolveInside(targetRoot, path);
  let text;
  try {
    const stats = await lstat(absolute);
    if (!stats.isFile()) {
      return check(
        checkId,
        'FAIL',
        'La ruta delimitada no es un archivo.',
        path,
        adaptRecovery(targetRoot),
      );
    }
    text = normalizeLf(await readFile(absolute, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return check(
        checkId,
        block.required ? 'FAIL' : 'SKIP',
        block.required ? 'Falta un bloque OPSX requerido.' : 'El bloque opcional no existe.',
        path,
        block.required ? adaptRecovery(targetRoot) : null,
      );
    }
    throw error;
  }

  const startCount = countOccurrences(text, block.start);
  const endCount = countOccurrences(text, block.end);
  const startIndex = text.indexOf(block.start);
  const endIndex = text.indexOf(block.end, startIndex + block.start.length);
  if (startCount !== 1 || endCount !== 1 || endIndex < startIndex) {
    return check(
      checkId,
      'FAIL',
      'La forma del bloque delimitado cambió.',
      `start=${startCount}, end=${endCount}`,
      adaptRecovery(targetRoot),
      { path },
    );
  }

  const content = text.slice(startIndex, endIndex + block.end.length);
  const actualHash = sha256(Buffer.from(content, 'utf8'));
  const expectedHash = block.expectedHash
    ?? (desiredBlockText(block) ? sha256(Buffer.from(desiredBlockText(block), 'utf8')) : null);
  if (expectedHash && actualHash !== expectedHash) {
    return check(
      checkId,
      'FAIL',
      'El bloque delimitado difiere del hash estabilizado.',
      'SHA-256 distinto',
      adaptRecovery(targetRoot),
      {
        actualHash,
        expectedHash,
        path,
      },
    );
  }

  return check(
    checkId,
    'PASS',
    'El bloque delimitado conserva su forma.',
    'Delimitadores únicos y hash compatible.',
    null,
    {
      hash: actualHash,
      path,
    },
  );
}

async function walkFiles(targetRoot, relativeDirectory = '') {
  const absolute = relativeDirectory
    ? resolveInside(targetRoot, relativeDirectory)
    : targetRoot;
  let entries;
  try {
    entries = await readdir(absolute, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  const files = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
    if (
      relative === '.git'
      || relative.startsWith('.git/')
      || relative === 'node_modules'
      || relative.startsWith('node_modules/')
      || relative === '.project-constructor'
      || relative.startsWith('.project-constructor/')
    ) {
      continue;
    }
    if (entry.isDirectory()) {
      files.push(...await walkFiles(targetRoot, relative));
    } else if (entry.isFile()) {
      files.push(relative);
    }
  }
  return files;
}

async function checkOpsxTransactions(targetRoot) {
  const relativeRoot = OPSX_TRANSACTIONS_RELATIVE_PATH;
  const absoluteRoot = resolveInside(targetRoot, relativeRoot);
  let entries;
  try {
    entries = await readdir(absoluteRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return check(
        'opsx.transactions',
        'PASS',
        'No hay transacciones OPSX incompletas.',
        'El directorio transaccional aún no existe.',
      );
    }
    return check(
      'opsx.transactions',
      'FAIL',
      'No se pudieron inspeccionar las transacciones OPSX.',
      error.message,
      `Compruebe que ${relativeRoot} sea una carpeta y se pueda leer.`,
    );
  }

  const incomplete = [];
  const corrupt = [];
  let remediation;
  for (const entry of entries
    .filter((candidate) => candidate.isDirectory())
    .sort((left, right) => left.name.localeCompare(right.name))) {
    try {
      const journal = await readOpsxJournal(targetRoot, entry.name);
      if (ACTIVE_STATUSES.has(journal?.status)) incomplete.push(journal.id);
    } catch (error) {
      corrupt.push(`${relativeRoot}/${entry.name}/journal.json`);
      remediation ??= error.remediation;
    }
  }
  return incomplete.length === 0 && corrupt.length === 0
    ? check(
      'opsx.transactions',
      'PASS',
      'Las transacciones OPSX están en estados terminales.',
      `${entries.length} entrada(s) inspeccionadas.`,
      null,
      { journalCount: entries.length },
    )
    : check(
      'opsx.transactions',
      'FAIL',
      'Hay transacciones OPSX incompletas o corruptas.',
      [...incomplete, ...corrupt].join(', '),
      remediation ?? adaptRecovery(targetRoot),
      { corrupt, incomplete },
    );
}

// Si una spec ya estaba sin Purpose al adoptar PEOS: en el commit anterior al que guardó su registro o, si todavía no se
// guardó, en el último. Un clon superficial no trae ese commit: ahí ninguna cuenta como vieja.
function purposeBeforeAdoption(targetRoot) {
  const git = (...args) => run('git', ['-C', targetRoot, ...args]);
  const adopted = git('log', '-1', '--no-show-signature', '--diff-filter=A', '--format=%H', '--', STATE_RELATIVE_PATH).stdout.trim();
  return {
    lacked: (capability) => {
      const { status, stdout } = git('show', `${adopted ? `${adopted}^` : 'HEAD'}:${specPurposePath(capability)}`);
      return status === 0 && classifySpecPurpose(stdout) !== null;
    },
    shallow: git('rev-parse', '--is-shallow-repository').stdout.trim() === 'true',
  };
}

// El archive de OpenSpec publica cada capability nueva con un texto sembrado bajo `## Purpose` que
// `validate --all --strict` acepta, porque solo exige que la sección exista. El gate del upstream vivía en
// `scripts/`, que no se distribuye, así que ningún repositorio bootstrapeado lo observaba. Aquí llega al
// comando read-only que el consumidor ya ejecuta en cada comprobación rutinaria.
async function checkSpecPurposes(targetRoot) {
  // El módulo recorre el árbol y lee cada spec. Un `openspec/specs` enlazado fuera del repositorio
  // convertiría ese recorrido en una enumeración de directorios ajenos, así que se rechaza antes de leer,
  // igual que ya se hace con los targets de los bloques gestionados.
  await assertNoSymlinkEscape(targetRoot, SPECS_ROOT);
  // Un repositorio que aún no ha publicado ninguna capability no tiene `openspec/specs`. Ese estado es
  // legítimo y se distingue del árbol que existe y no se puede leer: el primero no permite afirmar nada, el
  // segundo no permite inferir un PASS.
  if (!await pathExists(resolveInside(targetRoot, SPECS_ROOT))) {
    return [check(
      'opsx.spec-purpose',
      'SKIP',
      'El repositorio aún no publica capabilities cuyo Purpose revisar.',
      `${SPECS_ROOT} no existe.`,
      'Ejecute `openspec init` y archive un change antes de esperar capabilities publicadas.',
      { path: SPECS_ROOT },
    )];
  }

  const { capabilities, failures } = await inspectSpecPurposes(targetRoot);
  const rootFailure = failures.find((failure) => failure.kind === 'specs-root-unreadable');
  if (rootFailure) {
    return [check(
      'opsx.spec-purpose',
      'FAIL',
      'No se pudo inspeccionar el árbol de specs publicadas.',
      rootFailure.kind,
      specPurposeRecovery(rootFailure),
      { path: specPurposePath(rootFailure.capability) },
    )];
  }
  if (capabilities.length === 0) {
    return [check(
      'opsx.spec-purpose',
      'SKIP',
      'El repositorio aún no publica capabilities cuyo Purpose revisar.',
      `${SPECS_ROOT} existe y no contiene capabilities.`,
      null,
      { path: SPECS_ROOT },
    )];
  }

  const before = failures.length > 0 ? purposeBeforeAdoption(targetRoot) : {};
  const old = failures.filter(({ capability, kind }) => kind.startsWith('purpose-') && before.lacked(capability)).map(({ capability }) => capability);
  const warning = old.length === 0 ? [] : [check(
    'opsx.spec-purpose',
    'WARN',
    `Specs de antes de PEOS sin su \`## Purpose\` escrito: ${old.length} (${old.slice(0, 5).join(', ')}${
      old.length > 5 ? ` y ${old.length - 5} más` : ''}). No bloquea: escríbelo cuando cambies cada una.`,
    'Ya estaban sin Purpose cuando el proyecto adoptó PEOS.',
    null,
    { paths: old.map(specPurposePath) },
  )];
  const byCapability = new Map(failures.map((failure) => [failure.capability, failure]));
  return [...warning, ...capabilities.filter((capability) => !old.includes(capability)).map((capability) => {
    const failure = byCapability.get(capability);
    const path = specPurposePath(capability);
    return failure
      ? check(
        `opsx.spec-purpose.${capability}`,
        'FAIL',
        'Una capability publicada no declara su Purpose redactado.',
        failure.kind,
        `${specPurposeRecovery(failure)}${before.shallow ? ` Si es de antes de PEOS, este clon no trae la historia que lo dice. ${FULL_HISTORY}` : ''}`,
        { path },
      )
      : check(
        `opsx.spec-purpose.${capability}`,
        'PASS',
        'La capability publicada declara un Purpose redactado.',
        'Purpose presente y sin el texto sembrado por el archive.',
        null,
        { path },
      );
  })];
}

export async function findOpsxGeneratedFiles(targetRoot, contract) {
  const allFiles = await walkFiles(targetRoot);
  return allFiles
    .filter((path) => contract.matchers.some((matcher) => matcher.test(path)))
    .sort((left, right) => left.localeCompare(right));
}

const BARE_OPEN_SPEC = /\bopenspec(?=(?::\*|\s+(?:archive|context|doctor|init|instructions|list|new|show|status|store|update|validate)\b))/g;

// Lo que OpenSpec genera para archivar deja pasar lo que falte y mueve la carpeta a mano. Se cambia solo si esos pasos están como
// los genera la versión fijada, en la skill y en el comando; lo que alguien editó no se toca, y se avisa.
const [FIRST_STEP, LAST_LINE] = [/^2\. \*\*Check artifact completion status\*\*/m, /^- If delta specs exist, always run the sync assessment.*/m];
const OFFICIAL_STEPS = ['6c65a4618bb45a88590063e062f0bd26e6bf75052492cc803d502f7eb7d326a7', '8f441727104ea8d694239ee8baf13010e0934f0b408d83c5ea54de9a976cce18'];
const archiveStep = (command) => `2. **Cerrar y archivar**

   Pide una revisión en contexto limpio y corrige Blockers y Majors. Después:

   \`\`\`bash
   ${command} archive "<name>"
   \`\`\`

   Comprueba el cierre, publica las specs y mueve la carpeta. Si algo falla no cambia nada: corrige lo que dice y
   repite. No muevas la carpeta ni sincronices las specs a mano.`;

function replaceArchiveSteps(text, command) {
  const start = text.search(FIRST_STEP);
  const last = start < 0 ? null : LAST_LINE.exec(text.slice(start));
  if (!last) return text;
  const end = start + last.index + last[0].length;
  const official = OFFICIAL_STEPS.includes(sha256(Buffer.from(text.slice(start, end).replaceAll(LOCAL_OPEN_SPEC, 'openspec'))));
  return official ? `${text.slice(0, start)}${archiveStep(command)}${text.slice(end)}` : text;
}

async function findAgentFiles(targetRoot, needle) {
  const paths = (await Array.fromAsync(glob('.*/{commands,prompts,skills}/**/*.md', { cwd: targetRoot }))).map((path) => path.replaceAll('\\', '/')).sort();
  const texts = await Promise.all(paths.map((path) => readFile(resolveInside(targetRoot, path), 'utf8').catch(() => '')));
  return paths.filter((_, index) => texts[index].includes(needle));
}

/** Los archivos que siguen enseñando a mover la carpeta: con cambios de la persona, o de un flujo opcional de OpenSpec. */
export const findArchivedByHand = (targetRoot) => findAgentFiles(targetRoot, 'mv "<changeRoot>"');
/** Los que `opsx-adapt` cambió y no sabe devolver: los que enseñan a cerrar y las skills que este contrato no nombra. */
export async function findIrreversible(targetRoot) {
  const closing = await findAgentFiles(targetRoot, archiveStep('').split('\n')[0]);
  if (closing.length === 0) return []; // No se había adaptado nada.
  const { matchers } = await loadOpsxContract(targetRoot).catch(() => ({ matchers: [] })); // El de 0.1.x ya no se puede leer.
  return (await findAgentFiles(targetRoot, LOCAL_OPEN_SPEC))
    .filter((path) => closing.includes(path) || (path.includes('/openspec-') && !matchers.some((matcher) => matcher.test(path))));
}

export const archivedByHandAdvice = (paths) => `estos archivos aún mueven la carpeta de un cambio a mano, y la compuerta lo rechaza: ${paths.join(', ')}. No los toqué: alguien los editó, son de un flujo opcional o openspec-ownership.json no los nombra. Cambia ahí esos pasos por \`${LOCAL_OPEN_SPEC} archive <id>\`.`;

export function hasBareOpenSpecCommand(text) {
  return rewriteBareOpenSpecCommands(text) !== normalizeLf(text);
}

export function rewriteBareOpenSpecCommands(text, replacement = LOCAL_OPEN_SPEC) {
  return replaceArchiveSteps(normalizeLf(text), replacement).replace(BARE_OPEN_SPEC, (match, offset, normalized) => {
    const prefix = normalized.slice(Math.max(0, offset - 32), offset);
    return prefix.endsWith('npm exec --yes=false -- ') ? match : replacement;
  });
}

export async function loadOpsxContract(targetRoot) {
  const own = resolveInside(targetRoot, OPSX_CONTRACT_PATH);
  // Si .gitignore lo excluye y no llegó a esta copia, vale el que siembra PEOS.
  const absent = !await pathExists(own) && gitIgnoredTargets(targetRoot, [OPSX_CONTRACT_PATH]).length > 0;
  return validateOpsxContract(await readJsonFile(
    absent ? resolveInside(PACKAGE_ROOT, 'blueprint/core/openspec/ownership.json') : own,
    { label: OPSX_CONTRACT_PATH },
  ));
}

export async function checkLocalOpenSpec(targetRoot, contract) {
  const expectedPackage = '@fission-ai/openspec';
  const expectedVersion = PINNED_OPENSPEC_VERSION;
  let location;
  try {
    if (contract.package !== expectedPackage || contract.version !== expectedVersion) {
      throw new Error('El contrato OPSX no coincide con la identidad fijada por el wrapper.');
    }
    location = resolveLocalToolchain(targetRoot);
    const inspected = inspectLocalPackage(location, expectedPackage, expectedVersion);
    if (!inspected.ok) throw new Error(inspected.reasons.join('; '));
    return check('opsx.local-cli', 'PASS',
      'OpenSpec local coincide con manifiesto, lockfile, instalación y entrada del paquete.',
      expectedPackage + '@' + expectedVersion,
      null, { bin: inspected.binary, version: expectedVersion, location: location.relative });
  } catch (error) {
    return check('opsx.local-cli', 'FAIL',
      'OpenSpec local fijado no está completamente disponible.',
      error.message,
      `${toolchainRecovery(targetRoot)} No uses una CLI global.`,
      { expectedPackage, expectedVersion, location: location?.relative ?? 'inválida', code: error.code ?? 'TOOLCHAIN_OPENSPEC_INVALID' });
  }
}

export async function runOpsxCheck({
  targetRoot = process.cwd(),
} = {}) {
  const preflight = await preflightTarget(targetRoot, {
    writable: false,
  });
  const contract = await loadOpsxContract(preflight.target);
  const state = await readInstalledState(preflight.target);
  const checks = [];
  const generatedFiles = await findOpsxGeneratedFiles(preflight.target, contract);
  const missingGlobs = contract.generatedGlobs.filter((glob, index) => (
    !generatedFiles.some((path) => contract.matchers[index].test(path))
  ));
  // A una copia nueva no llega lo que .gitignore excluye: se dice, sin fallar.
  const excluded = gitIgnoredTargets(preflight.target, [...missingGlobs, ...contract.managedBlocks.flatMap(({ targets }) => targets)]);
  const incomplete = missingGlobs.some((glob) => !excluded.includes(glob));

  checks.push(missingGlobs.length === 0
    ? check(
      'opsx.generated-files',
      'PASS',
      'Las superficies OPSX configuradas existen.',
      `${generatedFiles.length} archivos externos encontrados.`,
      null,
      { count: generatedFiles.length },
    )
    : check(
      'opsx.generated-files',
      incomplete ? 'FAIL' : 'WARN',
      incomplete ? 'Faltan superficies OPSX generadas por OpenSpec.' : `Tu .gitignore excluye ${missingGlobs.join(', ')} y en esta copia no están.`,
      missingGlobs.join(', '),
      `Ejecute \`${OPENSPEC_INIT}\` y después \`${order('opsx-adapt', preflight.target)}\`.`,
    ));
  checks.push(await checkOpsxTransactions(preflight.target));
  checks.push(...await checkSpecPurposes(preflight.target));

  const claimed = Object.entries(state?.files ?? {})
    .filter(([path, record]) => (
      record.owner !== 'external-openspec'
      && contract.matchers.some((matcher) => matcher.test(path))
    ))
    .map(([path, record]) => `${path} (${record.owner})`)
    .sort();

  checks.push(claimed.length === 0
    ? check(
      'opsx.ownership',
      'PASS',
      'El state del constructor no reclama rutas OPSX.',
      'Ownership externo preservado.',
      null,
      { generatedGlobs: contract.generatedGlobs },
    )
    : check(
      'opsx.ownership',
      'FAIL',
      'El state del constructor reclama rutas pertenecientes a OpenSpec.',
      claimed.join(', '),
      'Retire esas rutas del renderer general y regenere mediante la CLI local de OpenSpec.',
    ));

  checks.push(check(
    'opsx.local-cli-contract',
    'PASS',
    'El contrato exige OpenSpec local y fijado.',
    `package=${contract.package}, version=${contract.version}`,
    null,
    {
      allowGlobalFallback: contract.allowGlobalFallback,
      localOnly: contract.localOnly,
      version: contract.version,
    },
  ));
  checks.push(await checkLocalOpenSpec(preflight.target, contract));

  const bareFiles = [];
  for (const path of generatedFiles) {
    const text = await readFile(resolveInside(preflight.target, path), 'utf8');
    if (hasBareOpenSpecCommand(text)) {
      bareFiles.push(path);
    }
  }
  checks.push(bareFiles.length === 0
    ? check(
      'opsx.local-cli-references',
      generatedFiles.length === 0 ? 'SKIP' : 'PASS',
      generatedFiles.length === 0
        ? 'No hay archivos OPSX para revisar referencias.'
        : 'Las referencias OPSX usan la CLI local fijada.',
      generatedFiles.length === 0 ? 'Superficies aún no generadas.' : 'No se detectó CLI bare.',
      generatedFiles.length === 0 ? OPENSPEC_INIT : null,
    )
    : check(
      'opsx.local-cli-references',
      'FAIL',
      'Hay archivos OPSX que usan openspec o archivan sin el wrapper local.',
      bareFiles.join(', '),
      adaptRecovery(preflight.target),
    ));

  const byHand = (await findArchivedByHand(preflight.target)).filter((path) => !bareFiles.includes(path));
  if (byHand.length > 0) {
    checks.push(check('opsx.archive-by-hand', 'WARN', 'Hay instrucciones que archivan sin cerrar.', byHand.join(', '), archivedByHandAdvice(byHand)));
  }

  if (contract.managedBlocks.length === 0) {
    checks.push(check(
      'opsx.managed-blocks',
      'SKIP',
      'No hay bloques OPSX estabilizados por un adaptador separado.',
      'managedBlocks está vacío; los archivos completos permanecen bajo owner externo.',
      null,
    ));
  } else {
    for (const block of contract.managedBlocks) {
      for (const target of block.targets) {
        if (!generatedFiles.includes(target)) {
          const needed = block.required && !excluded.includes(target);
          checks.push(check(
            `opsx.block.${block.id}.${target}`,
            needed ? 'FAIL' : 'SKIP',
            needed ? 'Falta un target OPSX requerido.' : 'No está en esta copia y no hace falta.',
            target,
            needed ? OPENSPEC_INIT : null,
          ));
          continue;
        }
        checks.push(await checkManagedBlock(preflight.target, block, target));
      }
    }
  }

  const status = checks.some((item) => item.status === 'FAIL') ? 'FAIL' : 'PASS';
  return {
    checks,
    command: 'opsx-check',
    exitCode: status === 'FAIL' ? 1 : 0,
    mutationPerformed: false,
    schemaVersion: '1.0.0',
    status,
  };
}
