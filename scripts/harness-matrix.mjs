// Matriz de soporte por agente: qué escribe PEOS para cada uno y con qué fuente oficial se comprobó.
// Es un contrato de este repositorio. Los proyectos no la reciben: ningún agente ni comando la leía allí.

import { OWNERS } from '../src/constants.mjs';
import { ConstructorError } from '../src/errors.mjs';
import { sortJson } from '../src/json.mjs';
import { PATH_RULE_PATTERNS } from '../src/path-rules.mjs';

export const HARNESS_CAPABILITY_STATES = Object.freeze([
  'native',
  'generated',
  'documented',
  'unsupported',
]);

export const HARNESS_CAPABILITY_SCHEMA = Object.freeze({
  capabilities: [
    'instructions',
    'pathRules',
    'skills',
    'permissions',
    'mcp',
    'profiles',
  ],
  harnesses: [
    'claude-code',
    'codex',
    'cursor',
    'github-copilot',
    'opencode',
  ],
});

// Señales de consumo que la CI no puede producir sin instalar el agente del proveedor y autenticar un
// modelo. Se declaran aparte de la configuración para que una no pueda leerse como la otra.
export const HARNESS_RUNTIME_SIGNALS = Object.freeze([
  'startup',
  'toolListing',
  'smoke',
]);

// Sentinels de versión mínima. No son versiones: declaran por qué no hay una que citar.
// `unversioned-service` describe un servicio sin versión instalable por el repositorio; `undetermined`
// describe una capacidad cuya documentación oficial no publica versión mínima.
export const MINIMUM_VERSION_SENTINELS = Object.freeze(['undetermined', 'unversioned-service']);

const NOT_VERIFIED = 'not-verified';
const NOT_APPLICABLE = 'not-applicable';
const FIXTURE_REFERENCE = /^fixture:[a-z0-9][a-z0-9-]*$/;
const RECEIPT_REFERENCE = /^receipt:\.project-constructor\/evidence\/[a-z0-9][a-z0-9-]*\.json$/;
const ISO_DATE = /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/;
const OFFICIAL_SOURCE = /^https:\/\/[^\s"']+$/;
const SURFACE_ID = /^[a-z0-9][a-z0-9-]*$/;
const RENDERED_SUPPORT = Object.freeze(['native', 'generated']);

function surfaceList(raw, label, capabilityLabel) {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string' || !SURFACE_ID.test(id))) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_SURFACES',
      `${capabilityLabel} declara ${label} con identificadores no válidos.`,
    );
  }
  if (new Set(raw).size !== raw.length) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_SURFACES',
      `${capabilityLabel} repite una superficie en ${label}.`,
    );
  }
  return [...raw].sort((left, right) => left.localeCompare(right));
}

// El bloque de verificación separa dos afirmaciones que antes vivían en `support`: qué escribe el
// constructor y qué se ha demostrado sobre el consumo. `configuration` la produce una fixture offline;
// startup, tool listing y smoke solo pueden declararse con un receipt opt-in que la CI no genera.
function normalizeVerification(raw, support, capabilityLabel) {
  if (raw === undefined || raw === null) {
    // Compatibilidad hacia atrás: la copia seed-once del consumidor puede no declarar el bloque todavía.
    return null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_VERIFICATION',
      `${capabilityLabel} declara verification sin un objeto.`,
    );
  }

  const allowed = new Set([
    'minimumVersion',
    'source',
    'sourceCheckedOn',
    'configuration',
    'startup',
    'toolListing',
    'smoke',
    'surfaces',
    'unsupportedSurfaces',
    'fallback',
    'degradation',
  ]);
  const unknown = Object.keys(raw).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_VERIFICATION',
      `${capabilityLabel} declara campos de verification no soportados.`,
      { details: unknown.sort() },
    );
  }

  // Una versión mínima solo puede declararse si la documentación oficial la publica. Cuando no la publica,
  // el sentinel dice exactamente eso: inventar un número sería una afirmación fechada sin fuente.
  const minimumVersion = raw.minimumVersion ?? null;
  if (
    minimumVersion !== null
    && !MINIMUM_VERSION_SENTINELS.includes(minimumVersion)
    && !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(minimumVersion)
  ) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_MINIMUM_VERSION',
      `${capabilityLabel} declara minimumVersion ${String(minimumVersion)}.`,
      {
        remediation:
          `Use una versión semver publicada por la fuente oficial, o uno de: ${MINIMUM_VERSION_SENTINELS.join(', ')}.`,
      },
    );
  }

  const source = raw.source ?? null;
  if (source !== null && (typeof source !== 'string' || !OFFICIAL_SOURCE.test(source))) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_SOURCE',
      `${capabilityLabel} debe citar la fuente oficial como una URL https.`,
    );
  }

  const sourceCheckedOn = raw.sourceCheckedOn ?? null;
  if (sourceCheckedOn !== null && (typeof sourceCheckedOn !== 'string' || !ISO_DATE.test(sourceCheckedOn))) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_SOURCE_DATE',
      `${capabilityLabel} debe fechar su fuente con formato YYYY-MM-DD.`,
    );
  }
  if ((source === null) !== (sourceCheckedOn === null)) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_SOURCE_DATE',
      `${capabilityLabel} declara fuente sin fecha o fecha sin fuente.`,
    );
  }

  const configuration = raw.configuration ?? NOT_APPLICABLE;
  if (
    typeof configuration !== 'string'
    || (configuration !== NOT_APPLICABLE && !FIXTURE_REFERENCE.test(configuration))
  ) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_CONFIGURATION',
      `${capabilityLabel} debe declarar configuration como fixture:<id> o ${NOT_APPLICABLE}.`,
    );
  }

  const signals = {};
  for (const signal of HARNESS_RUNTIME_SIGNALS) {
    const value = raw[signal] ?? NOT_VERIFIED;
    if (typeof value !== 'string' || (value !== NOT_VERIFIED && !RECEIPT_REFERENCE.test(value))) {
      throw new ConstructorError(
        'HARNESS_CAPABILITY_RUNTIME_SIGNAL',
        `${capabilityLabel} declara ${signal} sin ${NOT_VERIFIED} ni un receipt opt-in.`,
        {
          remediation:
            'Una señal de runtime solo se declara con receipt:.project-constructor/evidence/<id>.json; la configuración nunca la satisface.',
        },
      );
    }
    signals[signal] = value;
  }

  const fallback = raw.fallback ?? null;
  if (fallback !== null && (typeof fallback !== 'string' || fallback.trim() === '')) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_FALLBACK',
      `${capabilityLabel} declara un fallback vacío.`,
    );
  }

  const degradation = raw.degradation ?? null;
  if (degradation !== null && (typeof degradation !== 'string' || degradation.trim() === '')) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_DEGRADATION',
      `${capabilityLabel} declara una degradación vacía.`,
    );
  }

  const surfaces = surfaceList(raw.surfaces, 'surfaces', capabilityLabel);
  const unsupportedSurfaces = surfaceList(
    raw.unsupportedSurfaces,
    'unsupportedSurfaces',
    capabilityLabel,
  );
  const overlap = surfaces.filter((id) => unsupportedSurfaces.includes(id));
  if (overlap.length > 0) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_SURFACES',
      `${capabilityLabel} declara la misma superficie como soportada y no soportada.`,
      { details: overlap },
    );
  }

  // Una celda renderizada exige fuente fechada, fixture y fallback. Sin cualquiera de los tres la
  // afirmación sería configuración presentada como capacidad.
  if (RENDERED_SUPPORT.includes(support)) {
    const missing = [];
    if (source === null) missing.push('source');
    if (sourceCheckedOn === null) missing.push('sourceCheckedOn');
    if (minimumVersion === null) missing.push('minimumVersion');
    if (!FIXTURE_REFERENCE.test(configuration)) missing.push('configuration');
    if (fallback === null) missing.push('fallback');
    if (degradation === null) missing.push('degradation');
    if (surfaces.length === 0) missing.push('surfaces');
    if (missing.length > 0) {
      throw new ConstructorError(
        'HARNESS_CAPABILITY_UNPROVEN',
        `${capabilityLabel} declara ${support} sin la evidencia mínima de rendering.`,
        {
          details: missing,
          remediation:
            'Añada fuente oficial fechada, versión mínima, fixture, fallback, degradación y superficies, o degrade la capacidad.',
        },
      );
    }
    // Cuando alguna superficie oficial del proveedor no puede consumir el destino, la celda deja de ser
    // una fila genérica: se limita a generated y nombra las superficies excluidas.
    if (support === 'native' && unsupportedSurfaces.length > 0) {
      throw new ConstructorError(
        'HARNESS_CAPABILITY_SURFACE_DIVERGENCE',
        `${capabilityLabel} no puede declarar native mientras excluye superficies oficiales.`,
        {
          details: unsupportedSurfaces,
          remediation: 'Use generated y conserve unsupportedSurfaces con su fallback visible.',
        },
      );
    }
  } else if (fallback === null) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_FALLBACK',
      `${capabilityLabel} declara ${support} sin fallback visible.`,
      {
        remediation: 'Una superficie degradada o no soportada conserva un fallback declarado.',
      },
    );
  }

  return sortJson({
    configuration,
    degradation,
    fallback,
    minimumVersion,
    smoke: signals.smoke,
    source,
    sourceCheckedOn,
    startup: signals.startup,
    surfaces,
    toolListing: signals.toolListing,
    unsupportedSurfaces,
  });
}

function normalizeCapabilityMatrix(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_MATRIX_SCHEMA',
      'harness-capabilities.json debe contener un objeto.',
    );
  }

  const vocabulary = raw.vocabulary;
  if (!Array.isArray(vocabulary)) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_VOCABULARY',
      'La matriz debe declarar vocabulary.',
    );
  }
  const actualVocabulary = [...new Set(vocabulary)].sort();
  const expectedVocabulary = [...HARNESS_CAPABILITY_STATES].sort();
  if (
    actualVocabulary.length !== expectedVocabulary.length
    || actualVocabulary.some((value, index) => value !== expectedVocabulary[index])
  ) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_VOCABULARY',
      'La matriz debe usar exactamente native, generated, documented y unsupported.',
      {
        details: vocabulary,
      },
    );
  }

  if (!Array.isArray(raw.harnesses)) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_HARNESSES',
      'La matriz debe declarar harnesses.',
    );
  }
  const actualHarnesses = raw.harnesses.map((harness) => harness.id).sort();
  const expectedHarnesses = [...HARNESS_CAPABILITY_SCHEMA.harnesses].sort();
  if (
    actualHarnesses.length !== expectedHarnesses.length
    || actualHarnesses.some((value, index) => value !== expectedHarnesses[index])
  ) {
    throw new ConstructorError(
      'HARNESS_CAPABILITY_HARNESS_SET',
      'La matriz debe cubrir exactamente los cinco harnesses soportados.',
      {
        details: actualHarnesses,
      },
    );
  }

  const harnesses = raw.harnesses.map((harness) => {
    if (
      !harness.capabilities
      || typeof harness.capabilities !== 'object'
      || Array.isArray(harness.capabilities)
    ) {
      throw new ConstructorError(
        'HARNESS_CAPABILITY_SET',
        `${harness.id} no declara capabilities.`,
      );
    }
    const actualCapabilities = Object.keys(harness.capabilities).sort();
    const expectedCapabilities = [...HARNESS_CAPABILITY_SCHEMA.capabilities].sort();
    if (
      actualCapabilities.length !== expectedCapabilities.length
      || actualCapabilities.some((value, index) => value !== expectedCapabilities[index])
    ) {
      throw new ConstructorError(
        'HARNESS_CAPABILITY_SET',
        `${harness.id} debe declarar exactamente seis capacidades.`,
        {
          details: actualCapabilities,
        },
      );
    }

    const capabilities = {};
    for (const capability of HARNESS_CAPABILITY_SCHEMA.capabilities) {
      const contract = harness.capabilities[capability];
      if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_CONTRACT',
          `${harness.id}/${capability} no declara un contrato.`,
        );
      }
      if (!HARNESS_CAPABILITY_STATES.includes(contract.support)) {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_STATE',
          `${harness.id}/${capability} usa el estado ${String(contract.support)}.`,
        );
      }
      if (typeof contract.target !== 'string' || contract.target === '') {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_TARGET',
          `${harness.id}/${capability} no declara target.`,
        );
      }
      if (!OWNERS.includes(contract.owner)) {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_OWNER',
          `${harness.id}/${capability} usa owner no soportado.`,
        );
      }
      if (typeof contract.validation !== 'string' || contract.validation === '') {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_VALIDATION',
          `${harness.id}/${capability} no declara validation.`,
        );
      }
      capabilities[capability] = {
        owner: contract.owner,
        support: contract.support,
        target: contract.target,
        validation: contract.validation,
        verification: normalizeVerification(
          contract.verification,
          contract.support,
          `${harness.id}/${capability}`,
        ),
      };
    }

    return {
      capabilities,
      id: harness.id,
    };
  }).sort((left, right) => left.id.localeCompare(right.id));

  return sortJson({
    definitions: raw.definitions ?? {},
    harnesses,
    parityPolicy: raw.parityPolicy ?? {},
    schemaVersion: String(raw.schemaVersion ?? '1.0.0'),
    vocabulary: [...HARNESS_CAPABILITY_STATES],
  });
}

/** Comprueba la matriz contra lo que instala un proyecto y la devuelve ordenada. */
export function readCapabilityMatrix(raw, entries) {
  const matrix = normalizeCapabilityMatrix(raw);
  const targets = new Map([
    ...PATH_RULE_PATTERNS.map((target) => [target, { owner: 'constructor' }]),
    ...entries.map((entry) => [entry.target, entry]),
  ]);
  for (const harness of matrix.harnesses) {
    for (const capability of HARNESS_CAPABILITY_SCHEMA.capabilities) {
      const contract = harness.capabilities[capability];
      if (!HARNESS_CAPABILITY_STATES.includes(contract.support)) {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_STATE',
          `${harness.id}/${capability} usa un estado no soportado.`,
        );
      }
      const targetEntry = targets.get(contract.target);
      if (!targetEntry) {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_UNPROVEN',
          `${harness.id}/${capability} declara ${contract.target}, pero manifest.json no lo instala.`,
          { remediation: 'Añada el shell correspondiente o degrade la capacidad de forma explícita.' },
        );
      }
      if (targetEntry.owner !== contract.owner) {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_OWNER_DRIFT',
          `${harness.id}/${capability} declara owner ${contract.owner}, pero ${contract.target} usa ${targetEntry.owner}.`,
        );
      }
    }
  }
  return matrix;
}
