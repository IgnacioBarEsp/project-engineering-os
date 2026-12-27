import {
  lstat,
  readFile,
} from 'node:fs/promises';

import { deterministicDiff, exactDiff } from './diff.mjs';
import {
  ADOPTED_SECTION,
  adoptProjectFile,
  appendManagedBlock,
  assertAdoptionPath,
  normalizeAdoptionConsent,
  protectFromFormatters,
  verifyAdoptionGuards,
} from './adoption.mjs';
import { BOARD_RELATIVE_PATH, STORIES_RELATIVE_PATH } from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { assertLinksWritable, assertWritableFile, gitIgnoredTargets } from './preflight.mjs';
import { findMentions } from './mentions.mjs';
import { normalizeLf, sha256, sha256Json } from './hash.mjs';
import { sortJson } from './json.mjs';
import { PATH_RULE_PATTERNS } from './path-rules.mjs';
import { order } from './order.mjs';
import {
  assertNoSymlinkEscape,
  pathExists,
  resolveInside,
} from './paths.mjs';
import {
  createNextState,
  matchesInstalledHash,
  stateFieldChanges,
  stateNeedsWrite,
} from './state.mjs';
import { PROJECT_OS_SOURCES } from './harness.mjs';
import { RETIRED_TARGETS } from './retired-targets.mjs';
import { OPSX_CONTRACT_PATH } from './opsx-check.mjs';
import { isSuperseded } from './superseded-seeds.mjs';

const LAUNCHER = /^\.project-constructor\/[^/]+\.mjs$/;
// Lo que un agente carga solo. Una copia vieja aquí contradiría a AGENTS.md: si alguien la editó, decide esa persona.
const AGENT_LOADED = /^(?:[A-Z]+\.md$|\.(?:agents|claude|codex|cursor|opencode)\/|\.github\/(?:copilot-)?instructions)/;
export const RETIRED_WORKFLOW = '.github/workflows/project-constructor.yml';
// Semillas del proyecto que ya nadie lee. Se van solo si siguen como PEOS las dejó.
const UNREAD_SEEDS = new Set([
  '.project-os/github/discovery-issues.json',
  BOARD_RELATIVE_PATH,
  '.project-os/harness-capabilities.json',
  STORIES_RELATIVE_PATH,
  '.project-os/openspec-lock.json',
  '.project-os/openspec-ownership.md',
  '.project-os/tool-catalog.json',
]);

function countOccurrences(text, needle) {
  let count = 0;
  let index = 0;
  while ((index = text.indexOf(needle, index)) !== -1) {
    count += 1;
    index += needle.length;
  }
  return count;
}

function managedBlockFromSource(entry) {
  if (!entry.managedSection) {
    return null;
  }

  const text = normalizeLf(entry.content.toString('utf8'));
  const { start, end } = entry.managedSection;
  const startCount = countOccurrences(text, start);
  const endCount = countOccurrences(text, end);

  if (startCount === 1 && endCount === 1) {
    const startIndex = text.indexOf(start);
    const endIndex = text.indexOf(end, startIndex + start.length);
    if (endIndex < startIndex) {
      throw new ConstructorError(
        'MANAGED_SOURCE_MARKERS_INVALID',
        `Los delimitadores de la fuente para ${entry.target} están invertidos.`,
      );
    }
    return text.slice(startIndex, endIndex + end.length);
  }

  if (startCount !== 0 || endCount !== 0) {
    throw new ConstructorError(
      'MANAGED_SOURCE_MARKERS_AMBIGUOUS',
      `La fuente de ${entry.target} contiene delimitadores incompletos o duplicados.`,
    );
  }

  const body = text.endsWith('\n') ? text : `${text}\n`;
  return `${start}\n${body}${end}`;
}

// Trabaja sobre bytes: lo que la persona escribió fuera del bloque no se decodifica ni cambia de fin de línea.
function replaceManagedBlock(content, entry) {
  const { start, end } = entry.managedSection;
  const startCount = countOccurrences(content, start);
  const endCount = countOccurrences(content, end);

  if (startCount !== 1 || endCount !== 1) {
    return {
      error: `se esperaban exactamente dos delimitadores únicos y se encontraron start=${startCount}, end=${endCount}`,
    };
  }

  const startIndex = content.indexOf(start);
  const endIndex = content.indexOf(end);
  if (endIndex < startIndex) {
    return { error: 'el delimitador final aparece antes del inicial' };
  }

  const afterEnd = endIndex + Buffer.byteLength(end);
  const current = content.subarray(startIndex, afterEnd).toString('utf8');
  const desiredBlock = managedBlockFromSource(entry);
  return {
    after: Buffer.concat([
      content.subarray(0, startIndex),
      Buffer.from(current.includes('\r\n') ? desiredBlock.replaceAll('\n', '\r\n') : desiredBlock, 'utf8'),
      content.subarray(afterEnd),
    ]),
    currentBlockHash: sha256(Buffer.from(normalizeLf(current), 'utf8')),
    desiredBlockHash: sha256(Buffer.from(desiredBlock, 'utf8')),
  };
}

async function readTargetFile(targetRoot, target) {
  await assertNoSymlinkEscape(targetRoot, target);
  const absolutePath = resolveInside(targetRoot, target);
  let stats;
  try {
    stats = await lstat(absolutePath);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {
        content: null,
        exists: false,
        hash: null,
      };
    }
    throw error;
  }

  if (!stats.isFile()) {
    throw new ConstructorError(
      'TARGET_COLLISION_NOT_FILE',
      `La ruta planeada ${target} existe pero no es un archivo regular.`,
      {
        remediation: 'Mueva la ruta o cambie explícitamente el destino del blueprint.',
      },
    );
  }

  const content = await readFile(absolutePath);
  return {
    content,
    exists: true,
    hash: sha256(content),
  };
}

function resumeOperationFor(resumeJournal, target) {
  return resumeJournal?.operations?.find((operation) => operation.target === target) ?? null;
}

function isResumeApplied(resumeOperation, currentHash, desiredHash) {
  return (
    ['applied', 'pending'].includes(resumeOperation?.status)
    && resumeOperation.afterHash === currentHash
    && desiredHash === currentHash
  );
}

function makeItem({
  after,
  before,
  entry,
  operation,
  reason,
  stateRecord,
  tracked = true,
}) {
  const beforeHash = before === null ? null : sha256(before);
  const afterHash = after === null ? null : sha256(after);
  const material = ['create', 'delete', 'update'].includes(operation);
  const conflict = operation === 'conflict';

  return {
    afterHash,
    beforeHash,
    conflict,
    desiredContent: after,
    diff: material || conflict
      ? deterministicDiff({
        after,
        before,
        owner: entry.owner,
        source: entry.source,
        target: entry.target,
      })
      : null,
    entry,
    material,
    operation,
    reason,
    stateRecord,
    target: entry.target,
    tracked,
  };
}

function conflictItem(entry, current, reason) {
  return makeItem({
    after: entry.content,
    before: current.content,
    entry,
    operation: 'conflict',
    reason,
    stateRecord: null,
  });
}

function recordFor(entry, afterHash, extra = {}) {
  return sortJson({
    hash: afterHash,
    id: entry.id,
    owner: entry.owner,
    source: entry.source,
    sourceHash: entry.sourceHash,
    ...extra,
  });
}

async function planConstructorEntry({
  current,
  entry,
  resumeJournal,
  stateRecord,
}) {
  const desiredHash = sha256(entry.content);
  const resumeOperation = resumeOperationFor(resumeJournal, entry.target);

  if (!current.exists) {
    if (stateRecord && stateRecord.owner !== entry.owner) {
      return conflictItem(entry, current, 'el owner instalado no coincide con el blueprint');
    }
    return makeItem({
      after: entry.content,
      before: null,
      entry,
      operation: 'create',
      reason: stateRecord
        ? 'el archivo administrado fue eliminado'
        : 'el destino no existe',
      stateRecord: recordFor(entry, desiredHash),
    });
  }

  if (isResumeApplied(resumeOperation, current.hash, desiredHash)) {
    return makeItem({
      after: current.content,
      before: current.content,
      entry,
      operation: 'resume-applied',
      reason: 'la transacción incompleta demuestra este hash',
      stateRecord: recordFor(entry, desiredHash),
    });
  }

  const known = LAUNCHER.test(entry.target)
    && (matchesInstalledHash(current.content, desiredHash) || isSuperseded(entry.target, current.content));
  if (!stateRecord && !known) {
    return conflictItem(entry, current, LAUNCHER.test(entry.target)
      ? 'PEOS lo necesita con ese nombre y este no es de ninguna versión que conozca' : 'la ruta preexistente no tiene ownership registrado');
  }

  if (stateRecord && stateRecord.owner !== 'constructor') {
    return conflictItem(entry, current, `el estado asigna owner ${stateRecord.owner}`);
  }
  if (stateRecord && !matchesInstalledHash(current.content, stateRecord.hash)) {
    return conflictItem(entry, current, 'el archivo administrado cambió después del último render');
  }
  if (matchesInstalledHash(current.content, desiredHash)) {
    return makeItem({
      after: current.content,
      before: current.content,
      entry,
      operation: 'noop',
      reason: 'el hash ya coincide',
      stateRecord: recordFor(entry, desiredHash),
    });
  }

  return makeItem({
    after: entry.content,
    before: current.content,
    entry,
    operation: 'update',
    reason: 'la fuente canónica cambió y el archivo instalado sigue intacto',
    stateRecord: recordFor(entry, desiredHash),
  });
}

// Un archivo registrado que falta y que .gitignore excluye no lo retiró nadie: no llegó a esta copia.
const neverArrived = (targetRoot, current, record, target) => !current.exists && Boolean(record?.hash) && gitIgnoredTargets(targetRoot, [target]).length > 0;

async function planProjectEntry({
  adoption,
  adoptionConsent,
  current,
  entry,
  previousState,
  resumeJournal,
  stateRecord,
  targetRoot,
}) {
  const desiredHash = sha256(entry.content);
  const recordWith = (hash) => recordFor(entry, hash, { seeded: stateRecord?.seeded !== false, ...(stateRecord?.adopted === true ? { adopted: true } : {}) });
  const resumeOperation = resumeOperationFor(resumeJournal, entry.target);
  if (adoptionConsent?.has(entry.target) && current.hash !== adoptionConsent.get(entry.target)) {
    throw new ConstructorError('ADOPTION_INPUT_CHANGED', `${entry.target} cambió durante la planificación de su adopción.`);
  }

  // Adoptar no siembra ni registra el lock ni el README que faltan: son del proyecto. Que `npm install` o la
  // persona los creen después no es deriva.
  if (
    ['README.md', 'package-lock.json'].includes(entry.target) && !stateRecord && !adoptionConsent?.has(entry.target)
    && (previousState || (!current.exists
      && (adoption || (entry.target === 'package-lock.json' && adoptionConsent?.has('package.json')))))
  ) {
    return makeItem({
      after: current.content,
      before: current.content,
      entry,
      operation: current.exists ? 'preserve' : 'preserve-missing',
      reason: 'lo crea y lo mantiene el proyecto',
      stateRecord: null,
    });
  }

  if (!current.exists) {
    const excluded = neverArrived(targetRoot, current, stateRecord, entry.target);
    if (excluded && stateRecord.hash !== stateRecord.sourceHash && Object.values(PROJECT_OS_SOURCES).includes(entry.target)) {
      throw new ConstructorError('PROJECT_OS_SOURCE_EXCLUDED', `A esta copia no llegó ${entry.target}: tu .gitignore lo excluye y tenía cambios tuyos.`, {
        remediation: 'Desde la copia que lo tiene, quítalo de .gitignore y súbelo a Git. Sin él, PEOS les quitaría esos cambios a tus agentes.' });
    }
    if (stateRecord && !excluded) {
      return makeItem({
        after: null,
        before: null,
        entry,
        operation: 'preserve-missing',
        reason: 'el proyecto posee el archivo y decidió retirarlo',
        stateRecord: {
          ...stateRecord,
          hash: null,
        },
      });
    }
    return makeItem({
      after: entry.content,
      before: null,
      entry,
      operation: 'create',
      reason: 'semilla inicial project-owned',
      stateRecord: recordWith(desiredHash),
    });
  }

  if (!stateRecord) {
    if (isResumeApplied(resumeOperation, current.hash, desiredHash)) {
      return makeItem({
        after: current.content,
        before: current.content,
        entry,
        operation: 'resume-applied',
        reason: 'la transacción incompleta demuestra esta semilla',
        stateRecord: recordFor(entry, current.hash, { seeded: true }),
      });
    }
    // `upgrade` trae semillas nuevas. Si el proyecto ya tiene ese archivo se queda con el suyo, como al adoptar.
    if (entry.owner === 'project' && (previousState || adoptionConsent?.has(entry.target))) {
      return makeItem({
        after: current.content,
        before: current.content,
        entry,
        operation: 'adopt',
        reason: adoptionConsent?.has(entry.target)
          ? 'se conserva el archivo existente con consentimiento explícito de ruta y hash'
          : 'el proyecto ya tenía este archivo y se conserva',
        stateRecord: recordFor(entry, current.hash, { seeded: false, adopted: true }),
      });
    }
    return conflictItem(entry, current, 'la semilla project-owned colisiona con contenido preexistente');
  }

  if (stateRecord.owner !== entry.owner) {
    return conflictItem(entry, current, `el estado asigna owner ${stateRecord.owner}`);
  }

  return makeItem({
    after: current.content,
    before: current.content,
    entry,
    operation: 'preserve',
    reason: 'el proyecto posee el contenido después de la semilla inicial',
    stateRecord: recordWith(current.hash),
  });
}

async function planOverlayEntry({
  current,
  entry,
  resumeJournal,
  stateRecord,
  targetRoot,
}) {
  if (!entry.managedSection) {
    return planProjectEntry({
      current,
      entry: {
        ...entry,
        owner: 'human-overlay',
      },
      resumeJournal,
      stateRecord,
      targetRoot,
    });
  }

  const desiredBlock = managedBlockFromSource(entry);
  const desiredBlockHash = sha256(Buffer.from(desiredBlock, 'utf8'));
  const resumeOperation = resumeOperationFor(resumeJournal, entry.target);

  if (!current.exists) {
    const text = normalizeLf(entry.content.toString('utf8'));
    const sourceHasMarkers = text.includes(entry.managedSection.start)
      && text.includes(entry.managedSection.end);
    const desired = sourceHasMarkers
      ? entry.content
      : Buffer.from(`${desiredBlock}\n`, 'utf8');
    const desiredHash = sha256(desired);

    if (stateRecord) {
      return makeItem({
        after: desired,
        before: null,
        entry,
        operation: 'create',
        reason: 'el archivo con overlay administrado fue eliminado',
        stateRecord: recordFor(entry, desiredHash, {
          managedHash: desiredBlockHash,
        }),
      });
    }

    return makeItem({
      after: desired,
      before: null,
      entry,
      operation: 'create',
      reason: 'el destino con overlay no existe',
      stateRecord: recordFor(entry, desiredHash, {
        managedHash: desiredBlockHash,
      }),
    });
  }

  const replacement = replaceManagedBlock(current.content, entry);
  if (replacement.error) {
    return conflictItem(entry, current, replacement.error);
  }

  if (
    isResumeApplied(resumeOperation, current.hash, resumeOperation?.afterHash)
    && replacement.currentBlockHash === desiredBlockHash
  ) {
    return makeItem({
      after: current.content,
      before: current.content,
      entry,
      operation: 'resume-applied',
      reason: 'la transacción incompleta demuestra el bloque administrado',
      stateRecord: recordFor(entry, current.hash, {
        managedHash: desiredBlockHash,
      }),
    });
  }

  if (!stateRecord) {
    return conflictItem(entry, current, 'el bloque preexistente no tiene ownership registrado');
  }
  if (stateRecord.owner !== 'human-overlay') {
    return conflictItem(entry, current, `el estado asigna owner ${stateRecord.owner}`);
  }
  if (replacement.currentBlockHash !== stateRecord.managedHash) {
    return conflictItem(entry, current, 'el bloque administrado fue editado después del último render');
  }
  if (replacement.currentBlockHash === desiredBlockHash) {
    return makeItem({
      after: current.content,
      before: current.content,
      entry,
      operation: 'preserve',
      reason: 'el bloque coincide; el contenido humano externo se conserva',
      stateRecord: recordFor(entry, current.hash, {
        managedHash: desiredBlockHash,
      }),
    });
  }

  return makeItem({
    after: replacement.after,
    before: current.content,
    entry,
    operation: 'update',
    reason: 'solo cambia el bloque delimitado bajo ownership del constructor',
    stateRecord: recordFor(entry, sha256(replacement.after), {
      managedHash: desiredBlockHash,
    }),
  });
}

async function planExternalEntry({ current, entry }) {
  return makeItem({
    after: current.content,
    before: current.content,
    entry,
    operation: current.exists ? 'external-present' : 'external-missing',
    reason: current.exists
      ? 'la ruta existe y permanece bajo ownership de OpenSpec'
      : 'la ruta será creada o validada por la CLI local de OpenSpec',
    stateRecord: recordFor(entry, current.hash, {
      present: current.exists,
    }),
  });
}

// Una adopción previa decide quién manda en una ruta que el blueprint declara constructor.
function adoptedEntry(entry, stateRecord) {
  if (entry.owner !== 'constructor') return entry;
  if (stateRecord?.owner === 'human-overlay') {
    return {
      ...entry,
      content: Buffer.from(`<!-- prettier-ignore-start -->\n\n${entry.content.toString('utf8').trimEnd()}\n\n<!-- prettier-ignore-end -->\n`, 'utf8'),
      managedSection: ADOPTED_SECTION,
      owner: 'human-overlay',
    };
  }
  return stateRecord?.owner === 'project' && stateRecord.adopted === true
    ? { ...entry, owner: 'project' }
    : entry;
}

// `null` deja la entrada al planificador normal.
async function planAdoption({
  adoption,
  current,
  entry,
  resumeJournal,
  targetRoot,
}) {
  if (!['constructor', 'project'].includes(entry.owner)) return null;
  const desiredHash = sha256(entry.content);
  if (
    !current.exists
    || isResumeApplied(resumeOperationFor(resumeJournal, entry.target), current.hash, desiredHash)
  ) return null;
  await assertAdoptionPath(targetRoot, entry.target);

  const item = (after, owned, extra, reason) => {
    const changed = !after.equals(current.content);
    return {
      ...makeItem({
        after,
        before: current.content,
        entry: owned,
        operation: changed ? 'update' : 'adopt',
        reason,
        stateRecord: recordFor(owned, sha256(after), extra),
      }),
      diff: changed ? exactDiff({ after, before: current.content, target: entry.target }) : null,
    };
  };

  if (entry.owner === 'constructor') {
    if (matchesInstalledHash(current.content, desiredHash)) {
      return makeItem({
        after: current.content,
        before: current.content,
        entry,
        operation: 'noop',
        reason: 'el archivo del proyecto ya es igual al de PEOS',
        stateRecord: recordFor(entry, desiredHash),
      });
    }
    if (entry.target.endsWith('.md') && !entry.content.toString('utf8').startsWith('---')) {
      const overlay = adoptedEntry(entry, { owner: 'human-overlay' });
      const block = managedBlockFromSource(overlay);
      const marked = current.content.includes(ADOPTED_SECTION.start) || current.content.includes(ADOPTED_SECTION.end);
      const replacement = marked ? replaceManagedBlock(current.content, overlay) : null;
      if (replacement?.error) return conflictItem(entry, current, replacement.error);
      return item(
        replacement?.after ?? appendManagedBlock(entry.target, current.content, block),
        overlay,
        { managedHash: sha256(Buffer.from(block, 'utf8')) },
        'tu texto queda igual; PEOS solo mantiene el bloque entre sus marcas',
      );
    }
    adoption.notes.push(`Se conserva tu ${entry.target}; PEOS no lo gestiona.`);
  }
  if (entry.owner === 'project' && isSuperseded(entry.target, current.content)) {
    return item(entry.content, entry, { seeded: true }, 'es una semilla de otra versión que nadie editó');
  }
  return item(
    entry.owner === 'project'
      ? adoptProjectFile(entry.target, current.content, entry.content, adoption)
      : current.content,
    { ...entry, owner: 'project' },
    { adopted: true, seeded: false },
    'el archivo sigue siendo del proyecto',
  );
}

// Archivos que cambian al adoptar o al actualizar. El estado no los registra: después son del proyecto.
async function planAdoptedFile(targetRoot, target, desired) {
  const current = await readTargetFile(targetRoot, target);
  if (current.exists) await assertAdoptionPath(targetRoot, target);
  const before = current.content ?? Buffer.alloc(0);
  const after = typeof desired === 'function' ? desired(before) : current.content ?? desired;
  const operation = !current.exists ? 'create' : after.equals(before) ? 'noop' : 'update';
  return {
    ...makeItem({
      after,
      before: current.content,
      entry: { owner: 'project', source: null, target },
      operation,
      reason: 'queda a cargo del proyecto',
      stateRecord: null,
    }),
    diff: operation === 'noop' ? null : exactDiff({ after, before, target }),
  };
}

async function planActiveEntry(planContext) {
  const { adoption, targetRoot } = planContext;
  // El lanzador importa estos módulos: conservar uno de otra versión no lo dejaría arrancar.
  const launcher = LAUNCHER.test(planContext.entry.target);
  const stateRecord = launcher && planContext.stateRecord?.owner === 'project' ? null : planContext.stateRecord;
  const context = { ...planContext, entry: adoptedEntry(planContext.entry, stateRecord), stateRecord };
  const current = await readTargetFile(targetRoot, context.entry.target);
  // Un proyecto adoptado con la lista de hashes no recibió scripts: --adopt completa su package.json.
  const completes = context.entry.target === 'package.json' && stateRecord?.adopted === true;
  if (adoption && !launcher && (!stateRecord || completes)) {
    const adopted = await planAdoption({ ...context, current });
    if (adopted && (!completes || adopted.material)) return adopted;
  }
  switch (context.entry.owner) {
    case 'constructor':
      return planConstructorEntry({ ...context, current });
    case 'human-overlay':
      return planOverlayEntry({ ...context, current });
    case 'project':
      return planProjectEntry({ ...context, current });
    case 'external-openspec':
      return planExternalEntry({ ...context, current });
    default:
      throw new ConstructorError(
        'OWNER_UNREACHABLE',
        `Owner no implementado: ${context.entry.owner}.`,
      );
  }
}

const NOT_SEEDED = 'ninguna versión de PEOS sembró esa ruta: es de tu proyecto';
const wasSeeded = (target) => UNREAD_SEEDS.has(target) || RETIRED_TARGETS.has(target) || PATH_RULE_PATTERNS.some((pattern) => {
  const [start, end] = pattern.split('*');
  return target.startsWith(start) && target.endsWith(end) && /^[a-z0-9][a-z0-9-]*$/.test(target.slice(start.length, -end.length));
});

async function planStaleEntry(targetRoot, target, record, resumeJournal) {
  const entry = {
    content: null,
    id: record.id ?? target,
    owner: record.owner,
    source: record.source ?? null,
    sourceHash: record.sourceHash ?? null,
    target,
  };
  const seeded = wasSeeded(target);
  // Fuera del proyecto o en `.git` ni se lee: solo sale del registro.
  if (!seeded && await assertNoSymlinkEscape(targetRoot, target).then(() => false, () => true)) {
    return makeItem({ after: null, before: null, entry, operation: 'orphan-preserve', reason: NOT_SEEDED, stateRecord: null, tracked: false });
  }
  const current = await readTargetFile(targetRoot, target);
  const resumeOperation = resumeOperationFor(resumeJournal, target);
  const intact = current.exists && matchesInstalledHash(current.content, record.owner === 'constructor' ? record.hash : record.sourceHash);

  if (record.owner === 'constructor' || UNREAD_SEEDS.has(target)) {
    if (!current.exists) {
      if (
        ['applied', 'pending'].includes(resumeOperation?.status)
        && resumeOperation.afterHash === null
      ) {
        return makeItem({
          after: null,
          before: null,
          entry,
          operation: 'resume-applied',
          reason: 'la transacción incompleta demuestra la eliminación administrada',
          stateRecord: null,
          tracked: false,
        });
      }
      return makeItem({
        after: null,
        before: null,
        entry,
        operation: 'stale-absent',
        reason: 'la ruta retirada ya no existe',
        // Borrar el tablero apagaba el envío de la deuda. `debt sync` lo mira aquí para no encenderlo solo.
        stateRecord: target === BOARD_RELATIVE_PATH ? { ...record, hash: null } : null,
        tracked: false,
      });
    }
    if (!seeded || (!intact && !AGENT_LOADED.test(target))) {
      return makeItem({
        after: current.content,
        before: current.content,
        entry,
        operation: 'orphan-preserve',
        reason: seeded ? 'la fuente retiró el archivo y tiene cambios tuyos: desde ahora es del proyecto' : NOT_SEEDED,
        stateRecord: null,
        tracked: false,
      });
    }
    if (!intact) {
      return makeItem({
        after: null,
        before: current.content,
        entry,
        operation: 'conflict',
        reason: 'la ruta retirada contiene cambios posteriores',
        stateRecord: {
          ...record,
          orphaned: true,
        },
        tracked: false,
      });
    }
    return makeItem({
      after: null,
      before: current.content,
      entry,
      operation: 'delete',
      reason: 'la fuente retiró un archivo constructor-owned aún intacto',
      stateRecord: null,
      tracked: false,
    });
  }

  return makeItem({
    after: current.content,
    before: current.content,
    entry,
    operation: 'orphan-preserve',
    reason: 'la fuente retiró la entrada, pero su owner no permite borrado automático',
    stateRecord: {
      ...record,
      hash: neverArrived(targetRoot, current, record, target) ? record.hash : current.hash,
      orphaned: true,
    },
    tracked: false,
  });
}

/** Cómo quedará un archivo que PEOS administra, o nulo si se va o es una semilla intacta: nada de eso lo escribió la persona. */
export const contentAfter = (items, previousState) => (file) => {
  const item = items.find(({ target }) => target === file);
  return item && matchesInstalledHash(item.desiredContent ?? '', previousState?.files?.[file]?.sourceHash) ? null : item?.desiredContent;
};

export async function buildPlan({
  adoption = null,
  adoptProjectSeeds = [],
  blueprint,
  configuration = null,
  forgiveIgnored = false,
  files: extraFiles = {},
  previousState,
  resumeJournal = null,
  stateMigrations = [],
  targetRoot,
}) {
  const adoptionGuards = normalizeAdoptionConsent(adoptProjectSeeds);
  const adoptionConsent = new Map(adoptionGuards.map(item => [item.target, item.hash]));
  for (const { target } of adoptionGuards) {
    const entry = blueprint.entries.find(item => item.target === target);
    const record = previousState?.files?.[target];
    if (entry?.owner !== 'project' || (record && (record.owner !== 'project' || record.adopted !== true))) {
      throw new ConstructorError('ADOPTION_TARGET_INELIGIBLE', `${target} no es una semilla project-owned disponible para adopción.`);
    }
  }
  await verifyAdoptionGuards(targetRoot, adoptionGuards);
  const configurationHash = sha256Json(configuration ?? {
    activeProfiles: blueprint.activeProfiles,
  });
  const items = [];
  const activeTargets = new Set();

  for (const entry of blueprint.entries) {
    activeTargets.add(entry.target);
    const item = await planActiveEntry({
      adoption,
      adoptionConsent,
      entry,
      previousState,
      resumeJournal,
      stateRecord: previousState?.files?.[entry.target] ?? null,
      targetRoot,
    });
    items.push(item);
  }

  for (const target of Object.keys(previousState?.files ?? {}).sort((left, right) => left.localeCompare(right))) {
    if (!activeTargets.has(target)) {
      items.push(await planStaleEntry(
        targetRoot,
        target,
        previousState.files[target],
        resumeJournal,
      ));
    }
  }

  if (adoption && !previousState) {
    protectFromFormatters(adoption, items);
    Object.assign(extraFiles, adoption.files);
  }
  for (const [target, desired] of Object.entries(extraFiles)) {
    items.push(await planAdoptedFile(targetRoot, target, desired));
  }

  items.sort((left, right) => left.target.localeCompare(right.target));
  // A una copia nueva no llega lo que .gitignore excluye: revisar no lo cuenta como un cambio.
  const missing = items.filter(({ operation, target }) => forgiveIgnored && operation === 'create' && previousState?.files?.[target]);
  const excluded = missing.length > 0 ? gitIgnoredTargets(targetRoot, missing.map(({ target }) => target)) : [];
  for (const item of missing) if (excluded.includes(item.target)) Object.assign(item, { diff: null, material: false, operation: 'preserve-missing' });
  // Lo retirado se borra, salvo que algo de la persona lo use o no se pueda saber: borrarlo podría romper sus controles. Se
  // van siempre las instrucciones viejas y el workflow, que seguirían actuando.
  const leaving = items.filter(({ desiredContent, operation }) => desiredContent === null && ['delete', 'resume-applied'].includes(operation));
  const leavesAnyway = (target) => target === RETIRED_WORKFLOW || AGENT_LOADED.test(target);
  const mentions = leaving.length === 0 ? new Map()
    : findMentions(targetRoot, leaving.map(({ target }) => target), { contentOf: contentAfter(items, previousState), leavesAnyway });
  for (const item of leaving) {
    if (item.operation === 'delete' && (mentions ? mentions.get(item.target)?.used : !leavesAnyway(item.target))) {
      const reason = mentions ? `lo nombra ${mentions.get(item.target).files.join(', ')}` : 'no se pudo saber si algo tuyo lo usa';
      Object.assign(item, { afterHash: item.beforeHash, diff: null, material: false, operation: 'orphan-preserve', reason });
    }
  }
  const files = {};
  for (const item of items) {
    if (item.stateRecord) {
      files[item.target] = item.stateRecord;
    }
  }

  const proposedState = createNextState({
    blueprint,
    configurationHash,
    files,
    previousState,
    transactionId: previousState?.lastTransaction ?? null,
  });
  const requiresStateWrite = stateNeedsWrite(previousState, proposedState) || stateMigrations.length > 0;
  const stateChanges = stateFieldChanges(previousState, proposedState, {
    savedStateFormatVersion: stateMigrations[0]?.from,
  });
  const previousWithObservedPackageHash = previousState === null
    ? null
    : { ...previousState, packageHash: proposedState.packageHash };
  const onlyPackageHashChanged = previousState !== null
    && stateChanges.length === 1
    && stateChanges[0].field === 'packageHash'
    && stateMigrations.length === 0
    && previousState.packageVersion === proposedState.packageVersion
    && previousState.blueprintHash === proposedState.blueprintHash
    && previousState.configurationHash === proposedState.configurationHash
    && JSON.stringify(previousState.activeProfiles) === JSON.stringify(proposedState.activeProfiles)
    && previousState.stateFormatVersion === proposedState.stateFormatVersion
    && !items.some((item) => item.material || item.conflict)
    && !stateNeedsWrite(previousWithObservedPackageHash, proposedState);
  const conflicts = items.filter((item) => item.conflict);
  const materialItems = items.filter((item) => item.material);
  const adoptionCandidates = [];
  for (const item of conflicts) {
    if (item.entry.owner !== 'project' || previousState?.files?.[item.target] || item.beforeHash === null) continue;
    try {
      await assertAdoptionPath(targetRoot, item.target);
      adoptionCandidates.push({ target: item.target, hash: item.beforeHash });
    } catch (error) {
      if (error.code !== 'ADOPTION_LINK_UNSAFE') throw error;
    }
  }
  const contentMigrations = previousState
    && previousState.blueprintHash !== blueprint.blueprintHash
    ? [{
      from: previousState.blueprintHash,
      id: 'blueprint-content-refresh',
      kind: 'content',
      reversibleBy: 'transaction-rollback',
      to: blueprint.blueprintHash,
    }]
    : [];
  const migrations = [...stateMigrations, ...contentMigrations];

  return {
    adoption,
    adoptionCandidates,
    adoptionGuards,
    blueprintHash: blueprint.blueprintHash,
    configurationHash,
    conflicts,
    excluded,
    hasDrift: materialItems.length > 0 || requiresStateWrite || conflicts.length > 0,
    items,
    materialItems,
    mentions,
    migrations,
    proposedState,
    provenanceOnlyStateChange: onlyPackageHashChanged,
    requiresStateWrite,
    stateChanges,
    rollbackPoint: previousState?.lastTransaction ?? 'pre-bootstrap',
    summary: {
      adopts: items.filter((item) => item.operation === 'adopt').length,
      conflicts: conflicts.length,
      creates: items.filter((item) => item.operation === 'create').length,
      deletes: items.filter((item) => item.operation === 'delete').length,
      preserves: items.filter((item) => [
        'external-missing',
        'external-present',
        'noop',
        'orphan-preserve',
        'preserve',
        'preserve-missing',
        'resume-applied',
        'stale-absent',
      ].includes(item.operation)).length,
      stateUpdate: requiresStateWrite,
      updates: items.filter((item) => item.operation === 'update').length,
    },
  };
}

export function publicPlan(plan, externalOwnership = null) {
  return {
    adoptionCandidates: plan.adoptionCandidates,
    blueprintHash: plan.blueprintHash,
    configurationHash: plan.configurationHash,
    externalOwnership,
    hasDrift: plan.hasDrift,
    migrations: plan.migrations,
    operations: plan.items.map((item) => ({
      afterHash: item.afterHash,
      beforeHash: item.beforeHash,
      diff: item.diff,
      operation: item.operation,
      owner: item.entry.owner,
      reason: item.reason,
      source: item.entry.source,
      target: item.target,
    })),
    summary: plan.summary,
    rollbackPoint: plan.rollbackPoint,
    stateChanges: plan.stateChanges,
    validations: [
      'git-root-and-writability',
      'blueprint-schema-and-sources',
      'ownership-and-hashes',
      'harness-capability-and-mcp-parity',
      'transaction-journal-and-state-schema',
    ],
  };
}

// OpenSpec crea aquí sus skills en el paso siguiente: si un enlace no deja, se dice al instalar y no a medias.
const OPENSPEC_SKILLS = ['.claude', '.codex', '.cursor', '.github', '.opencode'].map((folder) => `${folder}/skills/openspec`);

export async function assertPlanWritable(targetRoot, plan) {
  if (plan.conflicts.length > 0) {
    throw new ConstructorError(
      'PLAN_CONFLICT',
      'El preflight detectó colisiones; no se escribió ningún destino.',
      {
        details: plan.conflicts.map((item) => `${item.target}: ${item.reason}`),
        remediation: plan.adoptionCandidates.length > 0
          ? `Para agregar PEOS a un proyecto que ya existe, ejecuta \`${order('bootstrap --adopt', targetRoot)}\`.`
          : 'Mueve tu versión a otro archivo y repite el comando. Las reglas para tu agente van en `.project-os/instructions.md`.',
      },
    );
  }

  for (const item of plan.materialItems) {
    await assertNoSymlinkEscape(targetRoot, item.target);
    const absolute = resolveInside(targetRoot, item.target);
    if (item.operation === 'update') await assertWritableFile(absolute, item.target);
    if (item.operation === 'create' && await pathExists(absolute)) {
      throw new ConstructorError(
        'PLAN_CHANGED_AFTER_PREFLIGHT',
        `${item.target} apareció después del preflight.`,
        {
          remediation: 'Revise la colisión y vuelva a calcular el plan.',
        },
      );
    }
  }
  const installs = plan.materialItems.some(({ operation, target }) => operation === 'create' && target === OPSX_CONTRACT_PATH);
  await assertLinksWritable(targetRoot, [
    ...plan.materialItems.filter(({ operation }) => operation !== 'delete').map(({ target }) => target),
    ...(installs ? OPENSPEC_SKILLS : []),
  ]);
}
