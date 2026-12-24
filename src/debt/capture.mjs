import { existsSync } from 'node:fs';

import { DEBT_CATEGORIES, MAX_EXCEPTION_DAYS, SEVERITIES } from './constants.mjs';
import { contentHash, fingerprint } from './fingerprint.mjs';
import { formatErrors, validateAssessment } from './schema.mjs';
import {
  DebtError,
  assessmentPath,
  emptyRegistry,
  listAssessments,
  loadAssessment,
  loadConfig,
  loadRegistry,
  registryPath,
  writeJsonAtomic,
} from './store.mjs';

function isoDate(now) {
  return now.toISOString().slice(0, 10);
}

function candidateId(candidate) {
  return fingerprint({ category: candidate.category, artifact: candidate.artifact, title: candidate.title });
}

// Para deduplicar, un candidato refutado o resuelto-previamente debe encontrar el item vigente que
// representa; su categoria describe el desenlace, no la identidad, asi que el ID se calcula con la
// categoria de deuda del item existente cuando lo hay. Exportada para que el gate de archive cruce
// candidatos del assessment inmutable contra el estado vivo del registro.
export function findMatchingItem(registry, candidate) {
  for (const category of [candidate.category, ...DEBT_CATEGORIES, 'optional-improvement']) {
    const id = fingerprint({ category, artifact: candidate.artifact, title: candidate.title });
    const item = registry.items.find((entry) => entry.id === id);
    if (item) return item;
  }
  return null;
}

function isClosed(item) {
  return item.status !== 'open' && item.status !== 'accepted-exception';
}

function classification(candidate) {
  return {
    description: candidate.description ?? candidate.title,
    category: candidate.category,
    severity: candidate.severity,
    transversal: candidate.transversal ?? false,
    critical: candidate.critical ?? false,
    planOwner: candidate.planOwner,
    artifact: candidate.artifact,
    consequence: candidate.consequence ?? '',
    remediation: candidate.remediation ?? '',
    evidence: candidate.evidence,
  };
}

// Solo muta cuando de verdad agrega: la deteccion de ejecuciones parciales re-simula la aplicacion
// del assessment y depende de que una re-aplicacion sea un no-op byte a byte. Un flujo nuevo reabre el
// item cerrado que vuelve a encontrar, y tambien el que confirma como mas grave de lo que se acepto.
function addOccurrence(item, flow, date, finding) {
  if (item.occurrences.some((occurrence) => occurrence.flow === flow)) return 'occurrence';
  item.occurrences.push({ flow, date });
  item.updatedAt = date;
  const worse = finding?.severity && SEVERITIES.indexOf(finding.severity) < SEVERITIES.indexOf(item.severity);
  if (!finding || (!isClosed(item) && !worse)) return 'occurrence';
  Object.assign(item, finding, { status: 'open', issue: null, exception: null, resolution: null });
  return 'reopened';
}

// Dentro de un assessment, lo que confirma se aplica antes que lo que cierra: el orden de la lista no
// puede dejar abierto un item que el mismo flujo cerro.
function closesItem({ category, resolvedPreviously }) {
  return category === 'false-positive' || (category !== 'duplicate' && resolvedPreviously === true);
}

// `replay` indica que el assessment ya estaba guardado: se reaplica historia, no una decision nueva.
export function applyAssessmentToRegistry({ registry, assessment, now = new Date(), replay = false }) {
  const date = isoDate(now);
  const flow = assessment.flow;
  // Una captura posterior dejo atras los cierres y excepciones de este flujo; sus hallazgos no.
  const superseded = registry.superseded?.includes(flow) ?? false;
  const changes = [];

  const candidates = [...(assessment.candidates ?? [])].sort((a, b) => closesItem(a) - closesItem(b));
  for (const candidate of candidates) {
    const existing = findMatchingItem(registry, candidate);

    if (candidate.category === 'duplicate') {
      const target = registry.items.find((entry) => entry.id === candidate.duplicateOf);
      if (!target) {
        throw new DebtError(`El candidato duplicado '${candidate.title}' refiere un item inexistente: ${candidate.duplicateOf}.`, {
          recovery: 'Corrige duplicateOf con el id vigente del registro.',
        });
      }
      changes.push({ action: addOccurrence(target, flow, date, candidate.resolvedPreviously === true ? null : {}), id: target.id });
      continue;
    }

    if (candidate.category === 'false-positive') {
      if (existing && existing.status === 'open' && !superseded) {
        existing.status = 'refuted';
        existing.resolution = { flow, evidence: candidate.verification.result };
        existing.updatedAt = date;
        changes.push({ action: 'refuted', id: existing.id });
      } else {
        changes.push({ action: 'refuted-candidate', id: candidateId(candidate) });
      }
      continue;
    }

    if (candidate.resolvedPreviously === true) {
      if (existing && existing.status === 'open' && !superseded) {
        existing.status = 'resolved';
        existing.resolution = { flow, evidence: candidate.verification.result };
        existing.updatedAt = date;
        changes.push({ action: 'resolved', id: existing.id });
      } else {
        changes.push({ action: 'resolved-previously', id: candidateId(candidate) });
      }
      continue;
    }

    // Categorias de deuda y mejoras opcionales: crear item nuevo o registrar reaparicion.
    if (existing) {
      changes.push({ action: addOccurrence(existing, flow, date, classification(candidate)), id: existing.id });
      continue;
    }
    const id = candidateId(candidate);
    registry.items.push({
      id,
      title: candidate.title,
      ...classification(candidate),
      occurrences: [{ flow, date }],
      issue: null,
      status: 'open',
      exception: null,
      createdAt: date,
      updatedAt: date,
      resolution: null,
    });
    changes.push({ action: 'created', id });
  }

  if (superseded) return changes;

  for (const entry of assessment.resolves ?? []) {
    const item = registry.items.find((candidate) => candidate.id === entry.id);
    if (!item) {
      throw new DebtError(`assessment.resolves refiere un item inexistente: ${entry.id}.`, {
        recovery: 'Corrige el id o elimina la resolucion del assessment.',
      });
    }
    if (!isClosed(item)) {
      item.status = 'resolved';
      item.resolution = { flow, evidence: entry.evidence };
      item.exception = item.exception ?? null;
      item.updatedAt = date;
      changes.push({ action: 'resolved', id: item.id });
    }
  }

  for (const entry of assessment.exceptions ?? []) {
    const item = registry.items.find((candidate) => candidate.id === entry.id);
    if (!item) {
      throw new DebtError(`assessment.exceptions refiere un item inexistente: ${entry.id}.`, {
        recovery: 'Corrige el id o elimina la excepcion del assessment.',
      });
    }
    if (isClosed(item)) {
      if (replay) continue;
      throw new DebtError(`El item ${entry.id} no esta abierto; no admite excepcion.`, {
        recovery: 'Solo items abiertos aceptan excepciones.',
      });
    }
    const horizon = new Date(`${assessment.date}T00:00:00.000Z`);
    horizon.setUTCDate(horizon.getUTCDate() + MAX_EXCEPTION_DAYS);
    if (new Date(`${entry.expiresOn}T00:00:00.000Z`).getTime() > horizon.getTime()) {
      throw new DebtError(`La excepcion de ${entry.id} expira mas alla de ${MAX_EXCEPTION_DAYS} dias; una excepcion permanente de facto no es admisible.`, {
        recovery: `Usa una expiracion dentro de ${MAX_EXCEPTION_DAYS} dias y renuevala con nueva aprobacion si hace falta.`,
      });
    }
    const exception = {
      reason: entry.reason,
      owner: entry.owner,
      approvedBy: entry.approvedBy,
      expiresOn: entry.expiresOn,
      recovery: entry.recovery,
    };
    if (item.status !== 'accepted-exception' || contentHash(item.exception) !== contentHash(exception)) {
      item.status = 'accepted-exception';
      item.exception = exception;
      item.updatedAt = date;
      changes.push({ action: 'exception', id: item.id });
    }
  }

  return changes;
}

// Captura idempotente por contenido: mismo input -> no-op; input distinto para un flujo capturado ->
// FAIL sin tocar la evidencia historica; interrupcion entre assessment y registry -> reejecutar
// converge porque la aplicacion al registro tambien es idempotente (occurrences por flujo unico).
export function capture({ root, flow, input, now = new Date() }) {
  const config = loadConfig(root);
  const assessment = { ...input, flow, schemaVersion: input.schemaVersion ?? 1 };
  const errors = validateAssessment(assessment, config);
  if (errors.length) {
    throw new DebtError(`El assessment no cumple el esquema:\n${formatErrors(errors)}`, {
      recovery: 'Corrige el archivo de entrada antes de capturar.',
    });
  }

  const existing = loadAssessment(root, flow, { optional: true });
  if (existing && contentHash(existing) !== contentHash(assessment)) {
    throw new DebtError(`El flujo '${flow}' ya tiene un assessment distinto; la evidencia historica es inmutable.`, {
      recovery: 'Usa otro identificador de flujo o revisa el assessment existente antes de reintentar.',
    });
  }

  const registry = existsSync(registryPath(root)) ? loadRegistry(root, config) : emptyRegistry();
  const previous = structuredClone(registry);
  const changes = applyAssessmentToRegistry({ registry, assessment, now, replay: Boolean(existing) });
  const wroteRegistry = contentHash(previous) !== contentHash(registry);
  if (wroteRegistry) {
    // Lo que estaba reflejado y deja de estarlo por esta captura no se interrumpio: quedo atras.
    const superseded = listAssessments(root)
      .filter((entry) => assessmentReflected({ registry: previous, assessment: entry.assessment })
        && !assessmentReflected({ registry, assessment: entry.assessment }))
      .map((entry) => entry.assessment.flow);
    if (superseded.length) registry.superseded = [...(registry.superseded ?? []), ...superseded];
  }

  const wroteAssessment = !existing;
  if (wroteAssessment) writeJsonAtomic(assessmentPath(root, flow), assessment);
  if (wroteRegistry) writeJsonAtomic(registryPath(root), registry);

  return {
    flow,
    noop: !wroteAssessment && !wroteRegistry,
    wroteAssessment,
    wroteRegistry,
    changes,
    result: assessment.result,
  };
}

// Un assessment esta reflejado cuando re-aplicarlo sobre una copia del registro es un no-op.
// Se usa la fecha del propio assessment para que la simulacion no invente drift por dia actual.
export function assessmentReflected({ registry, assessment }) {
  const copy = JSON.parse(JSON.stringify(registry));
  const before = contentHash(copy);
  try {
    applyAssessmentToRegistry({ registry: copy, assessment, now: new Date(`${assessment.date}T00:00:00.000Z`), replay: true });
  } catch {
    return false;
  }
  return contentHash(copy) === before;
}
