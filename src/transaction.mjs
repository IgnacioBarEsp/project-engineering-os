import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import {
  EXIT_CODES,
  STATE_RELATIVE_PATH,
  TRANSACTIONS_RELATIVE_PATH,
} from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { undoOrder } from './order.mjs';
import { sha256 } from './hash.mjs';
import { stableStringify } from './json.mjs';
import { normalizeAdoptionConsent, undoHint, verifyAdoptionGuards } from './adoption.mjs';
import { assertLinksWritable } from './preflight.mjs';
import {
  assertNoSymlinkEscape,
  normalizeRelativePath,
  parentDirectories,
  pathExists,
  resolveInside,
} from './paths.mjs';
import { matchesInstalledHash, stateAbsolutePath } from './state.mjs';

const JOURNAL_FORMAT_VERSION = 1;
const SAFE_TRANSACTION_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

async function readFileSnapshot(path) {
  try {
    const stats = await lstat(path);
    if (!stats.isFile()) {
      throw new ConstructorError(
        'TRANSACTION_PATH_NOT_FILE',
        `La ruta transaccional ${path} no es un archivo regular.`,
      );
    }
    const content = await readFile(path);
    return {
      content,
      exists: true,
      hash: sha256(content),
    };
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
}

export async function atomicWrite(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(
    dirname(path),
    `.${basename(path)}.project-constructor-${process.pid}-${randomUUID()}.tmp`,
  );

  try {
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

function journalRelativePath(transactionId) {
  return `${TRANSACTIONS_RELATIVE_PATH}/${transactionId}/journal.json`;
}

function backupRelativePath(transactionId, target) {
  const digest = sha256(Buffer.from(target, 'utf8'));
  return `${TRANSACTIONS_RELATIVE_PATH}/${transactionId}/backups/${digest}.bak`;
}

function stateBackupRelativePath(transactionId) {
  return `${TRANSACTIONS_RELATIVE_PATH}/${transactionId}/backups/state.json.bak`;
}

function assertTransactionId(transactionId) {
  if (typeof transactionId !== 'string' || !SAFE_TRANSACTION_ID.test(transactionId)) {
    throw new ConstructorError('TRANSACTION_ID_INVALID', 'El ID de transacción no es válido.', {
      details: String(transactionId),
    });
  }
}

async function writeJournal(targetRoot, journal) {
  const path = resolveInside(
    targetRoot,
    journalRelativePath(journal.id),
    'journal de transacción',
  );
  await atomicWrite(path, Buffer.from(stableStringify(journal), 'utf8'));
}

// Los comandos y doctor leen las transacciones con estas mismas funciones: así no se contradicen.
export async function readTransaction(targetRoot, transactionId, { toUndo = false } = {}) {
  assertTransactionId(transactionId);
  const path = resolveInside(targetRoot, journalRelativePath(transactionId));
  const folder = `${TRANSACTIONS_RELATIVE_PATH}/${transactionId}`;
  const remediation = `Deshaz con Git lo que la orden dejó a medias, incluidos los archivos nuevos. Después mueve ${folder} fuera de ${TRANSACTIONS_RELATIVE_PATH} y repite la orden.`;
  let raw;
  try {
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new ConstructorError(
      error instanceof SyntaxError ? 'TRANSACTION_JOURNAL_INVALID' : 'TRANSACTION_NOT_FOUND',
      error instanceof SyntaxError
        ? `El journal ${transactionId} no contiene JSON válido.`
        : `No existe el journal ${transactionId}.`,
      {
        details: error.message,
        remediation: await neverStarted(targetRoot, transactionId) ? 'No hay nada que revertir con ese id.' : remediation,
        cause: error,
      },
    );
  }

  // Uno terminado solo se usa para deshacerlo: si no, no detiene nada aunque hoy pase por un enlace.
  const unused = raw?.status === 'rolled-back' || (raw?.status === 'completed' && !toUndo);
  if (
    raw?.journalFormatVersion !== JOURNAL_FORMAT_VERSION
    || raw.id !== transactionId
    || !Array.isArray(raw.operations)
    || (!unused && !raw.state)
  ) {
    throw new ConstructorError(
      'TRANSACTION_JOURNAL_SCHEMA',
      `El journal ${transactionId} no cumple el schema soportado.`,
      { remediation },
    );
  }
  if (unused) return raw;
  // El journal puede haber llegado con el repositorio: solo vale si todo lo que nombra queda dentro del proyecto.
  try {
    const copies = [raw.state, ...raw.operations].map((item) => item?.backup).filter((backup) => backup !== null && backup !== undefined);
    await assertNoSymlinkEscape(targetRoot, journalRelativePath(transactionId), `${folder}/backups`, ...copies,
      ...raw.createdDirectories ?? [], ...raw.operations.map(({ target }) => target));
  } catch (error) {
    throw new ConstructorError('TRANSACTION_JOURNAL_UNSAFE', `El registro ${transactionId} nombra una ruta fuera del proyecto o dentro de .git. No se usó.`, {
      cause: error,
      details: error.message,
      remediation: `Puede haber llegado con el repositorio. Mueve ${folder} fuera de ${TRANSACTIONS_RELATIVE_PATH} y repite la orden.`,
    });
  }
  return raw;
}

async function readFolder(path, options) {
  try {
    return await readdir(path, options);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

// La transacción guarda su journal antes que cualquier respaldo o archivo: sin ninguno de los dos no escribió nada.
// `profile` pudo dejar declarado el perfil antes de empezarla; repetir la orden lo termina.
async function neverStarted(targetRoot, transactionId) {
  const names = await readFolder(resolveInside(targetRoot, `${TRANSACTIONS_RELATIVE_PATH}/${transactionId}`));
  return !names.includes('journal.json') && !names.includes('backups');
}

export async function startedTransactions(targetRoot) {
  const entries = await readFolder(resolveInside(targetRoot, TRANSACTIONS_RELATIVE_PATH), { withFileTypes: true });
  const started = [];
  for (const { name } of entries
    .filter((entry) => entry.isDirectory() && SAFE_TRANSACTION_ID.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name))) {
    if (!await neverStarted(targetRoot, name)) started.push(name);
  }
  return started;
}

// Un rollback devuelve primero state.json. Si ya no está como antes de la operación, Git lo restauró u otra operación
// escribió encima: no queda nada a medias. Si la operación no lo cambiaba, lo dicen los archivos.
export async function rollbackPending(targetRoot, { operations, state, status }) {
  if (status !== 'rolling-back' || !hasHash(await readFileSnapshot(stateAbsolutePath(targetRoot)), state?.beforeHash)) return false;
  if (state.status !== 'not-required') return true;
  for (const { beforeHash, target } of operations) {
    if (hasHash(await readFileSnapshot(resolveInside(targetRoot, target)), beforeHash)) return true;
  }
  return false;
}

export async function findIncompleteTransaction(targetRoot) {
  const incomplete = [];
  let undoing = null;
  for (const id of await startedTransactions(targetRoot)) {
    const journal = await readTransaction(targetRoot, id);
    if (await rollbackPending(targetRoot, journal)) undoing = id;
    if (journal.status === 'applying' || journal.status === 'failed') {
      incomplete.push(journal);
    }
  }

  if (undoing && incomplete.length === 0) {
    throw new ConstructorError('ROLLBACK_INCOMPLETE', 'Se cortó un `rollback` y el proyecto quedó a medio deshacer. No se escribió nada.', {
      remediation: `Termínalo antes de seguir. ${undoHint(undoing, targetRoot)}`,
    });
  }
  if (incomplete.length > 1) {
    throw new ConstructorError(
      'MULTIPLE_INCOMPLETE_TRANSACTIONS',
      'Hay más de una transacción incompleta y no es seguro elegir automáticamente.',
      {
        details: incomplete.map((journal) => journal.id),
        remediation: `Deshazlas de una en una, empezando por la última: \`${undoOrder(incomplete.at(-1).id, targetRoot)}\`.`,
      },
    );
  }

  return incomplete[0] ?? null;
}

function newTransactionId() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `tx-${timestamp}-${randomUUID().slice(0, 8)}`;
}

async function createTransaction({
  command,
  plan,
  targetRoot,
}) {
  const id = newTransactionId();
  const stateSnapshot = await readFileSnapshot(stateAbsolutePath(targetRoot));
  const operations = plan.materialItems.map((item) => ({
    afterHash: item.afterHash,
    backup: null,
    beforeHash: item.beforeHash,
    operation: item.operation,
    owner: item.entry.owner,
    source: item.entry.source,
    status: 'pending',
    target: item.target,
  }));
  const createdDirectories = [];
  for (const directory of new Set(operations.flatMap(({ target }) => parentDirectories(target)))) {
    if (!await pathExists(resolveInside(targetRoot, directory))) createdDirectories.push(directory);
  }
  const journal = {
    adoptionGuards: normalizeAdoptionConsent(plan.adoptionGuards),
    blueprintHash: plan.blueprintHash,
    command,
    configurationHash: plan.configurationHash,
    createdDirectories,
    id,
    journalFormatVersion: JOURNAL_FORMAT_VERSION,
    lastError: null,
    operations,
    state: {
      afterHash: null,
      backup: null,
      beforeHash: stateSnapshot.hash,
      status: plan.requiresStateWrite ? 'pending' : 'not-required',
    },
    status: 'applying',
  };

  await writeJournal(targetRoot, journal);
  return journal;
}

function verifyResumeContract(targetRoot, journal, plan) {
  if (stableStringify(normalizeAdoptionConsent(journal.adoptionGuards))
    !== stableStringify(normalizeAdoptionConsent(plan.adoptionGuards))) {
    throw new ConstructorError('TRANSACTION_ADOPTION_CHANGED', 'La adopción revisada no coincide con la transacción incompleta.');
  }
  if (
    journal.blueprintHash !== plan.blueprintHash
    || journal.configurationHash !== plan.configurationHash
  ) {
    throw new ConstructorError(
      'TRANSACTION_INPUT_CHANGED',
      `La transacción ${journal.id} no corresponde al blueprint/configuración actuales.`,
      {
        remediation:
          `Deshazla con \`${undoOrder(journal.id, targetRoot)}\` o restaura exactamente la entrada original antes de reanudar.`,
      },
    );
  }

  const planByTarget = new Map(plan.items.map((item) => [item.target, item]));
  for (const operation of journal.operations) {
    const item = planByTarget.get(operation.target);
    if (!item) {
      throw new ConstructorError(
        'TRANSACTION_PLAN_CHANGED',
        `La operación ${operation.target} ya no existe en el plan actual.`,
      );
    }
    if (item.afterHash !== operation.afterHash) {
      throw new ConstructorError(
        'TRANSACTION_CONTENT_CHANGED',
        `El contenido planeado de ${operation.target} cambió durante la transacción.`,
      );
    }
  }
}

async function createBackup(targetRoot, transactionId, target, content, explicitPath = null) {
  const relative = explicitPath ?? backupRelativePath(transactionId, target);
  const absolute = resolveInside(targetRoot, relative);
  const existing = await readFileSnapshot(absolute);
  if (existing.exists) {
    if (existing.hash !== sha256(content)) {
      throw new ConstructorError(
        'TRANSACTION_BACKUP_CONFLICT',
        `El backup ${relative} existe con otro hash.`,
      );
    }
    return relative;
  }
  await atomicWrite(absolute, content);
  return relative;
}

async function assertOperationInput(targetRoot, operation) {
  await assertNoSymlinkEscape(targetRoot, operation.target);
  const absolute = resolveInside(targetRoot, operation.target);
  const current = await readFileSnapshot(absolute);
  if (current.hash !== operation.beforeHash) {
    throw new ConstructorError(
      'TRANSACTION_RACE',
      `${operation.target} cambió después del preflight.`,
      {
        details: `esperado=${operation.beforeHash ?? '<missing>'}, actual=${current.hash ?? '<missing>'}`,
        remediation: 'No se escribió esta operación. Revise el cambio concurrente y vuelva a calcular el plan.',
      },
    );
  }
  return current;
}

async function applyOperation({
  item,
  journal,
  operation,
  targetRoot,
}) {
  const current = await assertOperationInput(targetRoot, operation);
  const absolute = resolveInside(targetRoot, operation.target);

  if (current.exists) {
    operation.backup = await createBackup(
      targetRoot,
      journal.id,
      operation.target,
      current.content,
    );
    await writeJournal(targetRoot, journal);
  }

  if (operation.operation === 'delete') {
    await unlink(absolute);
  } else {
    await atomicWrite(absolute, item.desiredContent);
  }

  const written = await readFileSnapshot(absolute);
  if (written.hash !== operation.afterHash) {
    throw new ConstructorError(
      'TRANSACTION_WRITE_VERIFY_FAILED',
      `La verificación posterior de ${operation.target} no coincide.`,
    );
  }
  operation.status = 'applied';
  await writeJournal(targetRoot, journal);
}

function parseInjectedFailure(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new ConstructorError(
      'INJECT_FAILURE_INVALID',
      '--inject-failure-after debe ser un entero positivo.',
    );
  }
  return parsed;
}

async function applyState({
  journal,
  nextState,
  targetRoot,
}) {
  const absolute = stateAbsolutePath(targetRoot);
  const current = await readFileSnapshot(absolute);
  const content = Buffer.from(stableStringify(nextState), 'utf8');
  const desiredHash = sha256(content);
  if (current.hash !== journal.state.beforeHash) {
    if (
      current.hash === desiredHash
      && ['applied', 'pending'].includes(journal.state.status)
    ) {
      journal.state.afterHash = desiredHash;
      journal.state.status = 'applied';
      await writeJournal(targetRoot, journal);
      return;
    }
    throw new ConstructorError(
      'TRANSACTION_STATE_RACE',
      `${STATE_RELATIVE_PATH} cambió durante la transacción.`,
    );
  }

  if (current.exists && journal.state.backup === null) {
    journal.state.backup = await createBackup(
      targetRoot,
      journal.id,
      STATE_RELATIVE_PATH,
      current.content,
      stateBackupRelativePath(journal.id),
    );
    await writeJournal(targetRoot, journal);
  }

  await atomicWrite(absolute, content);
  journal.state.afterHash = desiredHash;
  journal.state.status = 'applied';
  await writeJournal(targetRoot, journal);
}

function itemForOperation(plan, operation) {
  const item = plan.items.find((candidate) => candidate.target === operation.target);
  if (!item) {
    throw new ConstructorError(
      'TRANSACTION_ITEM_MISSING',
      `No existe contenido planeado para ${operation.target}.`,
    );
  }
  return item;
}

export async function executePlan({
  command,
  injectFailureAfter = null,
  plan,
  resumeJournal = null,
  targetRoot,
}) {
  if (plan.conflicts.length > 0) {
    throw new ConstructorError('PLAN_CONFLICT', 'No se puede ejecutar un plan con conflictos.');
  }
  await verifyAdoptionGuards(targetRoot, plan.adoptionGuards);

  if (
    plan.materialItems.length === 0
    && !plan.requiresStateWrite
    && resumeJournal === null
  ) {
    return {
      changes: 0,
      resumed: false,
      transactionId: null,
    };
  }

  const injectedAfter = parseInjectedFailure(
    injectFailureAfter ?? process.env.PROJECT_CONSTRUCTOR_FAIL_AFTER,
  );
  const journal = resumeJournal ?? await createTransaction({
    command,
    plan,
    targetRoot,
  });
  const resumed = resumeJournal !== null;
  verifyResumeContract(targetRoot, journal, plan);

  const nextState = {
    ...plan.proposedState,
    lastTransaction: journal.id,
  };
  let appliedThisInvocation = 0;

  try {
    for (const operation of journal.operations) {
      const item = itemForOperation(plan, operation);

      if (operation.status === 'applied') {
        const current = await readFileSnapshot(resolveInside(targetRoot, operation.target));
        if (current.hash !== operation.afterHash) {
          throw new ConstructorError(
            'TRANSACTION_RESUME_CONFLICT',
            `${operation.target} cambió después de la ejecución parcial.`,
            {
              remediation:
                `Guarda aparte tu edición, devuelve el archivo a como lo dejó PEOS y deshaz el corte con \`${undoOrder(journal.id, targetRoot)}\`.`,
            },
          );
        }
        continue;
      }

      const interruptedWrite = await readFileSnapshot(
        resolveInside(targetRoot, operation.target),
      );
      if (interruptedWrite.hash === operation.afterHash) {
        operation.status = 'applied';
        await writeJournal(targetRoot, journal);
        continue;
      }

      await applyOperation({
        item,
        journal,
        operation,
        targetRoot,
      });
      appliedThisInvocation += 1;

      if (injectedAfter !== null && appliedThisInvocation >= injectedAfter) {
        throw new ConstructorError(
          'INJECTED_FAILURE',
          `Fallo de fixture inyectado después de ${appliedThisInvocation} operación(es).`,
          {
            exitCode: EXIT_CODES.transaction,
            remediation:
              `Repite el mismo comando para reanudar o deshazlo con \`${undoOrder(journal.id, targetRoot)}\`.`,
          },
        );
      }
    }

    await verifyAdoptionGuards(targetRoot, journal.adoptionGuards);
    if (journal.state.status === 'pending') {
      await applyState({
        journal,
        nextState,
        targetRoot,
      });
    } else if (journal.state.status === 'applied') {
      const currentState = await readFileSnapshot(stateAbsolutePath(targetRoot));
      if (currentState.hash !== journal.state.afterHash) {
        throw new ConstructorError(
          'TRANSACTION_RESUME_STATE_CONFLICT',
          `${STATE_RELATIVE_PATH} cambió después de la ejecución parcial.`,
        );
      }
    }

    if (resumed) await removeTemporaries(targetRoot, journal);
    journal.lastError = null;
    journal.status = 'completed';
    await writeJournal(targetRoot, journal);
    return {
      changes: journal.operations.length + (journal.state.status === 'applied' ? 1 : 0),
      resumed,
      transactionId: journal.id,
    };
  } catch (error) {
    journal.lastError = {
      code: error?.code ?? 'UNEXPECTED_ERROR',
      message: error?.message ?? String(error),
    };
    journal.status = 'failed';
    await writeJournal(targetRoot, journal).catch(() => {});
    if (error instanceof ConstructorError) {
      if (!error.remediation) {
        error.remediation =
          `Repite el mismo comando para reanudar o deshazlo con \`${undoOrder(journal.id, targetRoot)}\`.`;
      }
      error.details = [...error.details, `transaction=${journal.id}`];
      throw error;
    }
    throw new ConstructorError(
      'TRANSACTION_FAILED',
      'La transacción se interrumpió y quedó registrada.',
      {
        cause: error,
        details: [`transaction=${journal.id}`, error.message],
        exitCode: EXIT_CODES.transaction,
        remediation:
          `Repite el mismo comando para reanudar o deshazlo con \`${undoOrder(journal.id, targetRoot)}\`.`,
      },
    );
  }
}

const hasHash = ({ content, exists }, hash) => (
  hash === null ? !exists : exists && matchesInstalledHash(content, hash)
);

function lastTransactionIn({ content }) {
  try {
    return JSON.parse(content).lastTransaction ?? null;
  } catch {
    return null;
  }
}

// El original puede haber vuelto ya, por Git o por un rollback cortado. Y una operación cortada pudo escribir sin
// llegar a anotarlo. Decide lo que hay en el disco, no solo el journal.
async function needsRollback(targetRoot, operation) {
  // Sin copia, PEOS no escribió ahí: ya estaba así, como al llegar por segunda vez a la misma carpeta por un enlace.
  if (operation.beforeHash !== null && !operation.backup) return false;
  const current = await readFileSnapshot(resolveInside(targetRoot, operation.target));
  return !hasHash(current, operation.beforeHash)
    && (operation.status === 'applied' || hasHash(current, operation.afterHash));
}

async function settleStateStatus(targetRoot, journal) {
  const current = await readFileSnapshot(stateAbsolutePath(targetRoot));
  if (journal.state.status === 'pending' && lastTransactionIn(current) === journal.id) {
    Object.assign(journal.state, { afterHash: current.hash, status: 'applied' });
  } else if (
    journal.state.status === 'applied'
    && current.hash !== journal.state.afterHash
    && hasHash(current, journal.state.beforeHash)
  ) {
    journal.state.status = 'rolled-back';
  }
}

async function assertRollbackFile(targetRoot, operation) {
  const absolute = resolveInside(targetRoot, operation.target);
  const current = await readFileSnapshot(absolute);

  if (operation.operation === 'delete') {
    if (current.exists) {
      throw new ConstructorError(
        'ROLLBACK_CONFLICT',
        `${operation.target} reapareció.`,
      );
    }
  } else if (!current.exists || !matchesInstalledHash(current.content, operation.afterHash)) {
    throw new ConstructorError(
      'ROLLBACK_CONFLICT',
      `${operation.target} cambió.`,
      {
        details: `esperado=${operation.afterHash}, actual=${current.hash ?? '<missing>'}`,
      },
    );
  }

  if (operation.beforeHash !== null) {
    const backup = await readFileSnapshot(resolveInside(targetRoot, operation.backup));
    if (backup.hash !== operation.beforeHash) {
      throw new ConstructorError(
        'ROLLBACK_BACKUP_INVALID',
        `El backup de ${operation.target} no coincide con su hash registrado.`,
      );
    }
  }
}

async function restoreOperation(targetRoot, operation) {
  const absolute = resolveInside(targetRoot, operation.target);
  if (operation.beforeHash === null) {
    const current = await readFileSnapshot(absolute);
    if (current.exists) {
      await unlink(absolute);
    }
    return;
  }

  const backup = await readFile(resolveInside(targetRoot, operation.backup));
  await atomicWrite(absolute, backup);
}

// Un corte entre escribir y renombrar deja junto al destino el temporal de atomicWrite.
export async function removeTemporaries(targetRoot, { operations }) {
  const targets = [STATE_RELATIVE_PATH, ...operations.map(({ target }) => target)];
  for (const folder of new Set(targets.map((target) => dirname(resolveInside(targetRoot, target))))) {
    for (const name of await readdir(folder).catch(() => [])) {
      if (/^\..+\.project-constructor-\d+-[\da-f-]{36}\.tmp$/.test(name)) await rm(join(folder, name), { force: true });
    }
  }
}

// Solo las carpetas que creó la transacción, y solo si quedaron vacías: rmdir nunca borra contenido.
async function removeCreatedDirectories(targetRoot, directories) {
  for (const directory of [...directories ?? []].sort((left, right) => right.length - left.length)) {
    const absolute = resolveInside(targetRoot, directory);
    try {
      if ((await lstat(absolute)).isDirectory()) await rmdir(absolute);
    } catch {
      // Una carpeta con contenido propio, o que ya no está, se queda como la dejó la persona.
    }
  }
}

async function assertRollbackState(targetRoot, journal) {
  if (journal.state.status !== 'applied') {
    return;
  }
  const current = await readFileSnapshot(stateAbsolutePath(targetRoot));
  if (!current.exists || !matchesInstalledHash(current.content, journal.state.afterHash)) {
    throw new ConstructorError('ROLLBACK_STATE_CONFLICT', `${STATE_RELATIVE_PATH} cambió.`);
  }

  if (journal.state.beforeHash !== null) {
    if (!journal.state.backup) {
      throw new ConstructorError('ROLLBACK_STATE_BACKUP_MISSING', 'El estado previo no tiene backup.');
    }
    const backup = await readFileSnapshot(resolveInside(targetRoot, journal.state.backup));
    if (backup.hash !== journal.state.beforeHash) {
      throw new ConstructorError(
        'ROLLBACK_STATE_BACKUP_INVALID',
        'El backup del estado previo no coincide con su hash.',
      );
    }
  }
}

async function restoreState(targetRoot, journal) {
  if (journal.state.status !== 'applied') {
    return;
  }
  const absolute = stateAbsolutePath(targetRoot);
  if (journal.state.beforeHash === null) {
    await unlink(absolute);
  } else {
    const backup = await readFile(resolveInside(targetRoot, journal.state.backup));
    await atomicWrite(absolute, backup);
  }
}

export async function rollbackTransaction({
  beforeFinish = async () => {},
  targetRoot,
  transactionId,
}) {
  const journal = await readTransaction(targetRoot, transactionId, { toUndo: true });
  if (journal.status === 'rolled-back') {
    return {
      restored: 0,
      transactionId,
      wasAlreadyRolledBack: true,
    };
  }
  if (!['applying', 'completed', 'failed', 'rolling-back'].includes(journal.status)) {
    throw new ConstructorError(
      'ROLLBACK_STATUS_INVALID',
      `La transacción ${transactionId} tiene estado ${journal.status}.`,
    );
  }

  if (journal.status === 'rolling-back' && !await rollbackPending(targetRoot, journal)) {
    // Lo que ya se había deshecho volvió: se empieza de nuevo.
    for (const operation of journal.operations) if (operation.status === 'rolled-back') operation.status = 'applied';
    if (journal.state.status !== 'not-required') journal.state.status = 'applied';
  }
  await settleStateStatus(targetRoot, journal);
  const later = lastTransactionIn(await readFileSnapshot(stateAbsolutePath(targetRoot)));
  if (journal.state.status === 'applied' && later && later !== transactionId) {
    throw new ConstructorError('ROLLBACK_CONFLICT', 'PEOS hizo otra operación después de esa. No se tocó nada.', {
      details: `última=${later}`,
      remediation: `Revierte primero la última con \`${undoOrder(later, targetRoot)}\` y repite.`,
    });
  }

  const applied = [];
  const conflicts = [];
  for (const operation of journal.operations) {
    try {
      if (!await needsRollback(targetRoot, operation)) continue;
      await assertRollbackFile(targetRoot, operation);
      applied.push(operation);
    } catch (error) {
      conflicts.push(error.message);
    }
  }
  try {
    await assertRollbackState(targetRoot, journal);
  } catch (error) {
    conflicts.push(error.message);
  }

  if (conflicts.length > 0) {
    const adopted = journal.command === 'bootstrap';
    throw new ConstructorError(
      'ROLLBACK_CONFLICT',
      `Cambiaste estos archivos después de ${adopted ? 'agregar PEOS' : `ese ${journal.command}`}. No se tocó nada.`,
      {
        details: conflicts,
        remediation: `Guarda una copia, devuélvelos a como quedaron ${adopted ? 'al adoptar' : 'entonces'} y repite.`,
      },
    );
  }

  await assertLinksWritable(targetRoot, applied.filter(({ beforeHash }) => beforeHash !== null).map(({ target }) => target));
  journal.status = 'rolling-back';
  await writeJournal(targetRoot, journal);

  const restoresState = journal.state.status === 'applied';
  await restoreState(targetRoot, journal);
  if (restoresState) {
    journal.state.status = 'rolled-back';
    await writeJournal(targetRoot, journal);
  }
  for (const operation of [...applied].reverse()) {
    await restoreOperation(targetRoot, operation);
    operation.status = 'rolled-back';
    await writeJournal(targetRoot, journal);
  }
  await removeTemporaries(targetRoot, journal);
  await removeCreatedDirectories(targetRoot, journal.createdDirectories);
  await beforeFinish(journal); // Si se corta ahí, el rollback sigue a medias y repetirlo lo termina.
  journal.status = 'rolled-back';
  journal.lastError = null;
  await writeJournal(targetRoot, journal);

  return {
    restored: applied.length + (restoresState ? 1 : 0),
    transactionId,
    wasAlreadyRolledBack: false,
  };
}

export function transactionJournalRelativePath(transactionId) {
  assertTransactionId(transactionId);
  return normalizeRelativePath(journalRelativePath(transactionId));
}
