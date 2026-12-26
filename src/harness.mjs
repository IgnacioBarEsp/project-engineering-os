import {
  lstat,
  readFile,
} from 'node:fs/promises';
import { join } from 'node:path';

import { OWNERS, PACKAGE_ROOT } from './constants.mjs';
import { packageDistributionEntries } from './distribution.mjs';
import { ConstructorError } from './errors.mjs';
import { PATH_RULE_PATTERNS, pathRuleEntries, validatePathRule } from './path-rules.mjs';
import {
  normalizeLf,
  sha256,
  sha256Json,
} from './hash.mjs';
import { sortJson, stableStringify } from './json.mjs';
import { order } from './order.mjs';
import {
  assertNoSymlinkEscape,
  resolveInside,
} from './paths.mjs';

export const PROJECT_OS_SOURCES = Object.freeze({
  capabilityMatrix: '.project-os/harness-capabilities.json',
  instructions: '.project-os/instructions.md',
  mcp: '.project-os/mcp.json',
  pathRules: '.project-os/path-rules.json',
  permissions: '.project-os/permissions.json',
  profiles: '.project-os/profiles.json',
  skills: '.project-os/skills.json',
});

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

// Destinos retirados y su reemplazo oficial. `.project-os/harness-capabilities.json` es seed-once y
// pertenece al consumidor: el constructor no lo reescribe. Cuando la copia del consumidor todavía nombra
// una ruta retirada, la capacidad sigue entregándose por el reemplazo instalado, así que el rendering
// continúa y la desactualización queda declarada en lugar de romper el sync o de fingir un destino que
// nadie instala.
export const RETIRED_CAPABILITY_TARGETS = Object.freeze({
  '.codex/skills/project-os/SKILL.md': Object.freeze({
    replacement: '.agents/skills/project-os/SKILL.md',
    reason: 'La documentación oficial de Codex declara .agents/skills como ubicación de skills de repositorio; .codex/skills era convención heredada.',
  }),
  '.opencode/skills/project-os/SKILL.md': Object.freeze({
    replacement: '.agents/skills/project-os/SKILL.md',
    reason: 'OpenCode documenta .agents/skills junto a .opencode/skills; el constructor usa la ubicación compartida para no instalar copias redundantes del mismo SKILL.md.',
  }),
  '.claude/rules/project-os.md': Object.freeze({
    replacement: '.claude/rules/project-os-*.md',
    reason: 'Era un índice que se cargaba siempre; cada regla ya tiene su propio archivo con selector.',
  }),
  '.cursor/rules/project-os.mdc': Object.freeze({
    pathRules: '.cursor/rules/project-os-*.mdc',
    replacement: 'AGENTS.md',
    reason: 'Cursor lee AGENTS.md de forma nativa; la regla repetía el mismo texto.',
  }),
  '.github/instructions/project-os.instructions.md': Object.freeze({
    replacement: '.github/instructions/project-os-*.instructions.md',
    reason: 'Era un índice que se cargaba siempre; cada regla ya tiene su propio archivo con selector.',
  }),
  '.opencode/project-os.md': Object.freeze({
    replacement: 'AGENTS.md',
    reason: 'OpenCode lee AGENTS.md de forma nativa; la guía repetía el mismo texto.',
  }),
});

function retiredReplacement(target, capability) {
  const supersession = RETIRED_CAPABILITY_TARGETS[target];
  return supersession?.[capability] ?? supersession?.replacement;
}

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

const TOKENS = Object.freeze({
  PROJECT_OS_CAPABILITY_MATRIX: 'capabilityMatrix',
  PROJECT_OS_DENIALS: 'denials',
  PROJECT_OS_INSTRUCTIONS: 'instructions',
  PROJECT_OS_MCP: 'mcp',
  PROJECT_OS_PATH_RULES: 'pathRules',
  PROJECT_OS_PERMISSIONS: 'permissions',
  PROJECT_OS_PROFILES: 'profiles',
  PROJECT_OS_SKILLS: 'skills',
});

const RETIRED_INSTRUCTIONS = join(PACKAGE_ROOT, 'blueprint/core/project-os/retired/instructions-1.0.0.md');

const TOKEN_PATTERN = /\{\{([A-Z0-9_]+)\}\}/g;

function listFrom(raw, primary, fallback = null) {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (raw && Array.isArray(raw[primary])) {
    return raw[primary];
  }
  if (fallback && raw && Array.isArray(raw[fallback])) {
    return raw[fallback];
  }
  throw new ConstructorError(
    'PROJECT_OS_SCHEMA_INVALID',
    `La fuente canónica debe declarar una lista "${primary}".`,
  );
}

function uniqueIdList(items, label) {
  const ids = new Set();
  for (const item of items) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '') {
      throw new ConstructorError(
        'PROJECT_OS_ID_INVALID',
        `${label} contiene una entrada sin id.`,
      );
    }
    if (ids.has(item.id)) {
      throw new ConstructorError(
        'PROJECT_OS_ID_DUPLICATE',
        `${label} contiene el id duplicado ${item.id}.`,
      );
    }
    ids.add(item.id);
  }
}

function textList(value, label) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : null;
  if (!list || list.some((item) => typeof item !== 'string' || item.trim() === '')) {
    throw new ConstructorError('PROJECT_OS_TEXT_LIST_INVALID', `${label} debe ser texto o lista de textos.`);
  }
  return list.map((item) => normalizeLf(item));
}

function normalizePathRules(raw) {
  const rules = listFrom(raw, 'rules', 'pathRules').map((rule) => ({
    globs: textList(rule.globs ?? rule.paths ?? rule.applyTo, `globs de ${rule.id}`),
    id: rule.id,
    instructions: textList(
      rule.instructions ?? rule.content ?? rule.rule,
      `instructions de ${rule.id}`,
    ),
  }));
  uniqueIdList(rules, 'path-rules.json');
  rules.forEach(validatePathRule);
  return rules.sort((left, right) => left.id.localeCompare(right.id));
}

function normalizeSkills(raw) {
  const skills = listFrom(raw, 'skills').map((skill) => ({
    description: String(skill.description ?? ''),
    enabled: skill.enabled !== false,
    id: skill.id,
    instructions: textList(
      skill.instructions ?? skill.content ?? skill.body,
      `instructions de skill ${skill.id}`,
    ),
  }));
  uniqueIdList(skills, 'skills.json');
  return skills.sort((left, right) => left.id.localeCompare(right.id));
}

function normalizePermissions(raw) {
  const permissions = listFrom(raw, 'rules', 'permissions').map((permission) => {
    const effect = permission.effect ?? permission.mode ?? permission.action;
    if (!['allow', 'ask', 'deny'].includes(effect)) {
      throw new ConstructorError(
        'PROJECT_OS_PERMISSION_EFFECT',
        `El permiso ${permission.id} debe usar allow, ask o deny.`,
      );
    }
    return {
      commands: textList(
        permission.commands ?? permission.patterns ?? permission.command,
        `commands de permiso ${permission.id}`,
      ),
      effect,
      id: permission.id,
      reason: String(permission.reason ?? ''),
    };
  });
  uniqueIdList(permissions, 'permissions.json');
  return permissions.sort((left, right) => left.id.localeCompare(right.id));
}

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
  uniqueIdList(raw.harnesses, 'harness-capabilities.json');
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

function normalizeEnvironment(raw, serverId) {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConstructorError(
      'PROJECT_OS_MCP_ENV_INVALID',
      `env de MCP ${serverId} debe ser un objeto.`,
    );
  }

  const result = {};
  for (const [name, value] of Object.entries(raw).sort(([left], [right]) => left.localeCompare(right))) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) {
      throw new ConstructorError(
        'PROJECT_OS_MCP_ENV_NAME',
        `La variable ${name} de MCP ${serverId} no es válida.`,
      );
    }
    const reference = typeof value === 'object' && value !== null
      ? value.fromEnv
      : value;
    if (
      typeof reference !== 'string'
      || (
        reference !== name
        && reference !== `\${${name}}`
        && !/^\$\{[A-Z][A-Z0-9_]*\}$/.test(reference)
      )
    ) {
      throw new ConstructorError(
        'PROJECT_OS_MCP_LITERAL_SECRET',
        `MCP ${serverId} debe referenciar ${name} mediante entorno, no declarar un valor literal.`,
        {
          remediation: `Use "\${${name}}" o {"fromEnv":"${name}"}.`,
        },
      );
    }
    result[name] = `\${${reference.replace(/^\$\{|\}$/g, '')}}`;
  }
  return result;
}

function normalizeHeaders(raw, serverId) {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConstructorError(
      'PROJECT_OS_MCP_HEADERS_INVALID',
      `headers de MCP ${serverId} debe ser un objeto.`,
    );
  }

  const result = {};
  for (const [name, value] of Object.entries(raw).sort(([left], [right]) => left.localeCompare(right))) {
    if (name.trim() === '') {
      throw new ConstructorError(
        'PROJECT_OS_MCP_HEADER_NAME',
        `MCP ${serverId} contiene un header sin nombre.`,
      );
    }
    const reference = typeof value === 'object' && value !== null
      ? value.fromEnv
      : value;
    if (
      typeof reference !== 'string'
      || !/^(?:[A-Z][A-Z0-9_]*|\$\{[A-Z][A-Z0-9_]*\})$/.test(reference)
    ) {
      throw new ConstructorError(
        'PROJECT_OS_MCP_LITERAL_SECRET',
        `MCP ${serverId} debe referenciar el header ${name} mediante entorno.`,
        {
          remediation: 'Use "${VARIABLE_DE_ENTORNO}" o {"fromEnv":"VARIABLE_DE_ENTORNO"}.',
        },
      );
    }
    result[name] = `\${${reference.replace(/^\$\{|\}$/g, '')}}`;
  }
  return result;
}

function normalizeMcp(raw) {
  let entries;
  if (Array.isArray(raw)) {
    entries = raw;
  } else if (Array.isArray(raw?.servers)) {
    entries = raw.servers;
  } else if (raw?.servers && typeof raw.servers === 'object') {
    entries = Object.entries(raw.servers).map(([id, server]) => ({ id, ...server }));
  } else {
    throw new ConstructorError('PROJECT_OS_MCP_SCHEMA', 'mcp.json debe declarar servers.');
  }

  const servers = entries.map((server) => {
    if (!/^[a-zA-Z0-9_-]+$/.test(server.id ?? '')) {
      throw new ConstructorError(
        'PROJECT_OS_MCP_ID',
        `El ID MCP ${String(server.id)} no puede contener puntos ni caracteres ambiguos.`,
      );
    }
    const hasCommand = typeof server.command === 'string' && server.command !== '';
    const hasUrl = typeof server.url === 'string' && server.url !== '';
    if (server.enabled !== false && hasCommand === hasUrl) {
      throw new ConstructorError(
        'PROJECT_OS_MCP_ENDPOINT',
        `MCP ${server.id} requiere exactamente uno de command o url.`,
      );
    }
    const args = server.args ?? [];
    if (!Array.isArray(args) || args.some((value) => typeof value !== 'string')) {
      throw new ConstructorError(
        'PROJECT_OS_MCP_ARGS',
        `args de MCP ${server.id} debe ser una lista de strings.`,
      );
    }
    return {
      args,
      command: server.command ?? null,
      enabled: server.enabled !== false,
      env: normalizeEnvironment(server.env, server.id),
      headers: normalizeHeaders(server.headers, server.id),
      id: server.id,
      url: server.url ?? null,
    };
  });
  uniqueIdList(servers, 'mcp.json');
  return servers.sort((left, right) => left.id.localeCompare(right.id));
}

function requireNonEmpty(value, aliases, profileId, label) {
  for (const alias of aliases) {
    const candidate = value[alias];
    if (Array.isArray(candidate) && candidate.length > 0) {
      return candidate.map((item) => String(item));
    }
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      return [candidate];
    }
  }
  throw new ConstructorError(
    'PROJECT_OS_PROFILE_INCOMPLETE',
    `El perfil ${profileId} no declara ${label}.`,
  );
}

function normalizeProfiles(raw) {
  const profileList = listFrom(raw, 'profiles', 'catalog').map((profile) => ({
    automaticValidations: requireNonEmpty(
      profile,
      ['automaticValidations', 'validations'],
      profile.id,
      'validaciones automáticas',
    ),
    closureGate: requireNonEmpty(
      profile,
      ['closureGate', 'closeGate', 'gate'],
      profile.id,
      'gate de cierre',
    ),
    id: profile.id,
    manualEvidence: requireNonEmpty(
      profile,
      ['manualEvidence', 'evidence'],
      profile.id,
      'evidencia manual',
    ),
    naConditions: requireNonEmpty(
      profile,
      ['naConditions', 'notApplicableWhen'],
      profile.id,
      'condiciones N/A',
    ),
    negativeCases: requireNonEmpty(
      profile,
      ['negativeCases', 'negativeTests'],
      profile.id,
      'casos negativos',
    ),
    rollback: requireNonEmpty(
      profile,
      ['rollback'],
      profile.id,
      'rollback',
    ),
  }));
  uniqueIdList(profileList, 'profiles.json');
  profileList.sort((left, right) => left.id.localeCompare(right.id));

  const activeRaw = raw.activeProfiles ?? raw.active ?? [];
  if (!Array.isArray(activeRaw)) {
    throw new ConstructorError(
      'PROJECT_OS_ACTIVE_PROFILES',
      'profiles.json debe declarar activeProfiles como lista.',
    );
  }
  const known = new Set(profileList.map((profile) => profile.id));
  const active = [...new Set(activeRaw.map(String))].sort((left, right) => left.localeCompare(right));
  const missing = active.filter((id) => !known.has(id));
  if (missing.length > 0) {
    throw new ConstructorError(
      'PROJECT_OS_ACTIVE_PROFILE_UNKNOWN',
      'Hay perfiles activos que no existen en el catálogo.',
      {
        details: missing,
      },
    );
  }
  return {
    active,
    profiles: profileList,
  };
}

async function readCanonicalSource(targetRoot, baseBlueprint, relativePath) {
  const manifestEntry = baseBlueprint.entries.find((entry) => entry.target === relativePath);
  if (!manifestEntry) {
    throw new ConstructorError(
      'PROJECT_OS_SOURCE_UNDECLARED',
      `${relativePath} no está declarado en manifest.json.`,
    );
  }
  if (manifestEntry.owner !== 'project') {
    throw new ConstructorError(
      'PROJECT_OS_SOURCE_OWNER',
      `${relativePath} debe usar owner project (seed-once).`,
    );
  }

  await assertNoSymlinkEscape(targetRoot, relativePath);
  const absolute = resolveInside(targetRoot, relativePath);
  try {
    const stats = await lstat(absolute);
    if (!stats.isFile()) {
      throw new ConstructorError(
        'PROJECT_OS_SOURCE_NOT_FILE',
        `${relativePath} existe pero no es un archivo regular.`,
      );
    }
    return await readFile(absolute);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      if (manifestEntry.content === null) {
        throw new ConstructorError(
          'PROJECT_OS_SOURCE_MISSING',
          `${relativePath} no existe y el blueprint no ofrece semilla.`,
        );
      }
      return manifestEntry.content;
    }
    throw error;
  }
}

function parseCanonicalJson(buffer, relativePath) {
  try {
    return JSON.parse(normalizeLf(buffer.toString('utf8')));
  } catch (error) {
    throw new ConstructorError(
      'PROJECT_OS_JSON_INVALID',
      `${relativePath} no contiene JSON válido.`,
      {
        details: error.message,
        cause: error,
      },
    );
  }
}

// Un elemento es un párrafo, un título o una viñeta, con las líneas en blanco que lo preceden.
function markdownItems(text) {
  const items = [];
  let blank = '';
  for (const piece of text.split(/\n(?=[ \t]*(?:\n|#{1,6} |[-*] |\d+\. ))/)) {
    if (piece.trim() === '') {
      blank += `${piece}\n`;
    } else {
      items.push({ key: piece.trim(), nested: /^[ \t]/.test(piece), text: blank + piece });
      blank = '';
    }
  }
  return items;
}

/**
 * Devuelve las reglas que escribió el proyecto.
 *
 * 1.0.0 sembró aquí su propia guía, y upgrade no puede reescribir un archivo del proyecto. Se omite lo que
 * sigue idéntico a esa semilla; lo agregado o editado pasa entero, con la viñeta de la que cuelga y, si estaba
 * en medio del texto viejo, con su título. La guía se reconoce porque conserva al menos la mitad de sus
 * elementos: con menos, son reglas que alguien eligió y recortarlas sería perderlas en silencio.
 */
async function projectInstructions(text, seed) {
  const retired = markdownItems(normalizeLf(await readFile(RETIRED_INSTRUCTIONS, 'utf8'))).map((item) => item.key);
  const items = markdownItems(text);
  const known = new Set(retired);
  const present = new Set(items.map((item) => item.key).filter((key) => known.has(key)));
  if (present.size * 2 < known.size) {
    return text;
  }
  const lastKnown = items.findLastIndex((item) => known.has(item.key));
  const kept = [];
  let heading = null;
  let parent = null;
  for (const [index, item] of items.entries()) {
    const isHeading = /^#{1,6} /.test(item.key);
    if (known.has(item.key)) {
      if (isHeading) heading = item;
      parent = isHeading ? null : item;
      continue;
    }
    if (isHeading) {
      heading = null;
    } else if (heading && heading.key !== retired[0] && index < lastKnown) {
      kept.push(heading.text);
      heading = null;
    }
    if (item.nested && parent) kept.push(parent.text);
    parent = null;
    kept.push(item.text);
  }
  return kept.length > 0 ? `${kept.join('\n').replace(/^\s*\n/, '')}\n` : seed;
}

// Lo que el proyecto prohíbe y la semilla no: AGENTS.md lo nombra para que un «pregunta antes» no lo ablande.
function projectDenials(permissions, seed) {
  const denied = (rules) => rules.filter((rule) => rule.effect === 'deny').flatMap((rule) => rule.commands);
  const known = new Set(denied(seed));
  return [...new Set(denied(permissions).filter((command) => !known.has(command)))].sort();
}

async function loadCanonicalProjectOs(targetRoot, baseBlueprint) {
  const buffers = {};
  for (const [id, relativePath] of Object.entries(PROJECT_OS_SOURCES)) {
    buffers[id] = await readCanonicalSource(targetRoot, baseBlueprint, relativePath);
  }

  const instructions = normalizeLf(buffers.instructions.toString('utf8'));
  if (instructions.trim() === '') {
    throw new ConstructorError(
      'PROJECT_OS_INSTRUCTIONS_EMPTY',
      `${PROJECT_OS_SOURCES.instructions} no puede estar vacío.`,
    );
  }
  const seed = (source) => baseBlueprint.entries.find((entry) => entry.target === source).content;
  const permissions = normalizePermissions(parseCanonicalJson(buffers.permissions, PROJECT_OS_SOURCES.permissions));

  return {
    capabilityMatrix: normalizeCapabilityMatrix(
      parseCanonicalJson(buffers.capabilityMatrix, PROJECT_OS_SOURCES.capabilityMatrix),
    ),
    denials: projectDenials(
      permissions,
      normalizePermissions(parseCanonicalJson(seed(PROJECT_OS_SOURCES.permissions), PROJECT_OS_SOURCES.permissions)),
    ),
    instructions: await projectInstructions(instructions, normalizeLf(seed(PROJECT_OS_SOURCES.instructions).toString('utf8'))),
    mcp: normalizeMcp(parseCanonicalJson(buffers.mcp, PROJECT_OS_SOURCES.mcp)),
    pathRules: normalizePathRules(
      parseCanonicalJson(buffers.pathRules, PROJECT_OS_SOURCES.pathRules),
    ),
    permissions,
    profiles: normalizeProfiles(
      parseCanonicalJson(buffers.profiles, PROJECT_OS_SOURCES.profiles),
    ),
    skills: normalizeSkills(parseCanonicalJson(buffers.skills, PROJECT_OS_SOURCES.skills)),
  };
}

function markdownSkills(skills) {
  return skills.map((skill) => [
    `### ${skill.id}`,
    '',
    skill.description || 'Sin descripción adicional.',
    '',
    `Estado: ${skill.enabled ? 'activa' : 'inactiva'}.`,
    '',
    ...skill.instructions.map((instruction) => `- ${instruction}`),
  ].join('\n')).join('\n\n');
}

function markdownProfiles(profiles) {
  if (profiles.active.length === 0) {
    return 'No hay perfiles de evidencia activos.';
  }
  return `Al cerrar un cambio, presenta la evidencia de \`.project-os/profiles.json\`, solo de los perfiles activos que el cambio toque: ${profiles.active.join(', ')}.`;
}

export function jsonMcpServers(servers, target) {
  return Object.fromEntries(
    servers
      .filter((server) => server.enabled)
      .map((server) => [
        server.id,
        target === 'opencode.json'
          ? sortJson(server.command
            ? {
              command: [server.command, ...(server.args ?? [])],
              enabled: true,
              ...(Object.keys(server.env ?? {}).length > 0
                ? { environment: server.env }
                : {}),
              type: 'local',
            }
            : {
              enabled: true,
              ...(Object.keys(server.headers ?? {}).length > 0
                ? { headers: server.headers }
                : {}),
              type: 'remote',
              url: server.url,
            })
          : sortJson({
            ...(server.command ? { command: server.command } : {}),
            ...((server.args ?? []).length > 0 ? { args: server.args } : {}),
            ...(Object.keys(server.env ?? {}).length > 0 ? { env: server.env } : {}),
            ...(Object.keys(server.headers ?? {}).length > 0 ? { headers: server.headers } : {}),
            ...(server.url ? { url: server.url } : {}),
          }),
      ]),
  );
}

function tomlString(value) {
  return JSON.stringify(value);
}

function tomlMcp(servers) {
  const blocks = [];
  for (const server of servers.filter((candidate) => candidate.enabled)) {
    blocks.push(`[mcp_servers.${server.id}]`);
    if (server.command) {
      blocks.push(`command = ${tomlString(server.command)}`);
    }
    if (server.args.length > 0) {
      blocks.push(`args = [${server.args.map(tomlString).join(', ')}]`);
    }
    if (server.url) {
      blocks.push(`url = ${tomlString(server.url)}`);
    }
    if (Object.keys(server.env).length > 0) {
      const env = Object.entries(server.env)
        .map(([name, value]) => `${name} = ${tomlString(value)}`)
        .join(', ');
      blocks.push(`env = { ${env} }`);
    }
    blocks.push('');
  }
  return blocks.join('\n').trimEnd();
}

function tomlPermissions(permissions) {
  return [
    '# Permisos documentales: Codex no debe interpretarlos como enforcement equivalente.',
    ...permissions.map((permission) => (
      `# ${permission.effect}: ${permission.commands.join(', ')}${permission.reason ? ` - ${permission.reason}` : ''}`
    )),
  ].join('\n');
}

function tokenValue(tokenId, target, canonical) {
  const extension = target.toLowerCase().split('.').at(-1);

  switch (`${tokenId}:${extension}`) {
    case 'instructions:md':
      return canonical.instructions.trimEnd();
    case 'skills:md':
      return markdownSkills(canonical.skills);
    case 'profiles:md':
      return markdownProfiles(canonical.profiles);
    case 'denials:md':
      return canonical.denials.length === 0
        ? ''
        : `\n- Prohibido en este proyecto, aunque arriba diga que preguntes: ${canonical.denials.map((command) => `\`${command}\``).join(', ')}.`;
    case 'permissions:toml':
      return tomlPermissions(canonical.permissions);
    case 'mcp:toml':
      return tomlMcp(canonical.mcp);
    case 'mcp:json':
      return JSON.stringify(jsonMcpServers(canonical.mcp, target), null, 2);
    case 'capabilityMatrix:json':
      return JSON.stringify(canonical.capabilityMatrix, null, 2);
    default:
      throw new ConstructorError(
        'PROJECT_OS_TOKEN_UNSUPPORTED',
        `${target} no puede contener ${tokenId}: ese formato no tiene una forma de escribirlo.`,
      );
  }
}

function renderShell(entry, canonical) {
  if (entry.content === null || !['constructor', 'human-overlay'].includes(entry.owner)) {
    return entry;
  }
  let text = normalizeLf(entry.content.toString('utf8'));
  const declaredTokens = [...text.matchAll(TOKEN_PATTERN)].map((match) => match[1]);
  for (const rawToken of [...new Set(declaredTokens)]) {
    const tokenId = TOKENS[rawToken];
    if (!tokenId) {
      throw new ConstructorError(
        'PROJECT_OS_TOKEN_UNKNOWN',
        `El shell ${entry.source} usa el token no soportado {{${rawToken}}}.`,
      );
    }
    // Con una función, `$&` o `$$` dentro de una regla propia se copian tal cual.
    text = text.replaceAll(`{{${rawToken}}}`, () => tokenValue(tokenId, entry.target, canonical));
  }

  const unresolved = [...text.matchAll(TOKEN_PATTERN)].map((match) => match[0]);
  if (unresolved.length > 0) {
    throw new ConstructorError(
      'PROJECT_OS_TOKEN_UNRESOLVED',
      `El shell de ${entry.target} conserva tokens sin resolver.`,
      {
        details: [...new Set(unresolved)],
      },
    );
  }

  let content = Buffer.from(text, 'utf8');
  if (entry.target.toLowerCase().endsWith('.json')) {
    try {
      content = Buffer.from(stableStringify(JSON.parse(text)), 'utf8');
    } catch (error) {
      throw new ConstructorError(
        'PROJECT_OS_RENDERED_JSON_INVALID',
        `El shell renderizado de ${entry.target} no es JSON válido.`,
        {
          details: error.message,
          remediation:
            'Asegure que los tokens JSON ocupen una posición de valor y que el shell use comas correctas.',
          cause: error,
        },
      );
    }
  }

  return {
    ...entry,
    content,
    sourceHash: sha256(content),
  };
}

export function parseCodexMcpServerIds(toml) {
  const ids = new Set();
  const rootTable = /^\s*\[\s*mcp_servers\.(?:"([^"]+)"|([a-zA-Z0-9_-]+))\s*\]\s*(?:#.*)?$/;
  for (const line of normalizeLf(toml).split('\n')) {
    const match = rootTable.exec(line);
    if (match) {
      ids.add(match[1] ?? match[2]);
    }
  }
  return [...ids].sort((left, right) => left.localeCompare(right));
}

function jsonMcpIds(target, text) {
  const parsed = JSON.parse(text);
  let servers;
  if (target === 'opencode.json') {
    servers = parsed.mcp ?? parsed.mcpServers ?? {};
  } else {
    servers = parsed.mcpServers ?? parsed.mcp ?? parsed;
  }
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
    return [];
  }
  return Object.keys(servers).sort((left, right) => left.localeCompare(right));
}

function assertSameIds(actual, expected, target) {
  if (actual.length !== expected.length || actual.some((id, index) => id !== expected[index])) {
    throw new ConstructorError(
      'PROJECT_OS_MCP_PARITY',
      `El adaptador ${target} no conserva los MCP activos.`,
      {
        details: [
          `esperados=${expected.join(',')}`,
          `actuales=${actual.join(',')}`,
        ],
      },
    );
  }
}

function validateRenderedMcp(entries, canonical) {
  const expected = canonical.mcp
    .filter((server) => server.enabled)
    .map((server) => server.id)
    .sort((left, right) => left.localeCompare(right));
  const targets = ['.codex/config.toml', '.cursor/mcp.json', '.mcp.json', 'opencode.json'];
  for (const target of targets) {
    const entry = entries.find((candidate) => candidate.target === target);
    if (!entry) {
      continue;
    }
    const text = entry.content.toString('utf8');
    const actual = target.endsWith('.toml')
      ? parseCodexMcpServerIds(text)
      : jsonMcpIds(target, text);
    assertSameIds(actual, expected, target);
  }
}

/**
 * Resuelve destinos retirados contra su reemplazo instalado.
 *
 * Devuelve la matriz anotada y la lista de celdas desactualizadas. No edita el archivo del consumidor:
 * la anotación viaja solo en memoria y se publica como degradación visible en los espejos generados.
 */
export function resolveRetiredTargets(matrix, installedTargets) {
  const retired = [];
  const harnesses = matrix.harnesses.map((harness) => {
    const capabilities = {};
    for (const capability of HARNESS_CAPABILITY_SCHEMA.capabilities) {
      const contract = harness.capabilities[capability];
      const replacement = retiredReplacement(contract.target, capability);
      if (
        replacement
        && !installedTargets.has(contract.target)
        && installedTargets.has(replacement)
      ) {
        retired.push({
          capability: `${harness.id}/${capability}`,
          declared: contract.target,
          reason: RETIRED_CAPABILITY_TARGETS[contract.target].reason,
          resolved: replacement,
        });
        capabilities[capability] = { ...contract, supersededBy: replacement };
      } else {
        capabilities[capability] = contract;
      }
    }
    return { ...harness, capabilities };
  });

  return {
    matrix: { ...matrix, harnesses },
    retired: retired.sort((left, right) => left.capability.localeCompare(right.capability)),
  };
}

function validateCapabilityMatrix(entries, matrix) {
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
      const effectiveTarget = contract.supersededBy ?? contract.target;
      const targetEntry = targets.get(effectiveTarget);
      if (!targetEntry) {
        const replacement = retiredReplacement(contract.target, capability);
        throw new ConstructorError(
          'HARNESS_CAPABILITY_UNPROVEN',
          `${harness.id}/${capability} declara ${contract.target}, pero manifest.json no lo instala.`,
          {
            details: replacement ? [`reemplazo esperado: ${replacement}`] : [],
            remediation: replacement
              ? `${contract.target} fue retirado. ${RETIRED_CAPABILITY_TARGETS[contract.target].reason} Actualice esa celda de .project-os/harness-capabilities.json a ${replacement}.`
              : 'Añada el shell correspondiente o degrade la capacidad de forma explícita.',
          },
        );
      }
      if (targetEntry.owner !== contract.owner) {
        throw new ConstructorError(
          'HARNESS_CAPABILITY_OWNER_DRIFT',
          `${harness.id}/${capability} declara owner ${contract.owner}, pero ${effectiveTarget} usa ${targetEntry.owner}.`,
        );
      }
    }
  }
}

export async function materializeHarnessBlueprint({
  baseBlueprint,
  targetRoot,
}) {
  const canonical = await loadCanonicalProjectOs(targetRoot, baseBlueprint);
  const configuredProfiles = [...baseBlueprint.activeProfiles].sort();
  if (
    configuredProfiles.length !== canonical.profiles.active.length
    || configuredProfiles.some((profile, index) => profile !== canonical.profiles.active[index])
  ) {
    throw new ConstructorError(
      'PROJECT_OS_PROFILE_SELECTION_DRIFT',
      'config.json y .project-os/profiles.json declaran perfiles activos distintos.',
      {
        details: [
          `config=${configuredProfiles.join(',')}`,
          `project-os=${canonical.profiles.active.join(',')}`,
        ],
        remediation:
          `Ejecute ${[...new Set([...configuredProfiles, ...canonical.profiles.active])]
            .filter((id) => configuredProfiles.includes(id) !== canonical.profiles.active.includes(id))
            .map((id) => `\`${order('profile enable <perfil>', targetRoot, { perfil: id })}\` o \`${order('profile disable <perfil>', targetRoot, { perfil: id })}\``)
            .join('; ')}. Cualquiera de los dos deja ambos archivos de acuerdo.`,
      },
    );
  }
  // Un consumidor seed-once puede nombrar todavía un destino retirado. Se resuelve contra su reemplazo
  // instalado antes de renderizar, para que la desactualización quede visible en los espejos en vez de
  // romper el sync o de desaparecer en silencio.
  const supersession = resolveRetiredTargets(
    canonical.capabilityMatrix,
    new Set([...PATH_RULE_PATTERNS, ...baseBlueprint.entries.map((entry) => entry.target)]),
  );
  canonical.capabilityMatrix = supersession.matrix;

  const renderedEntries = [
    ...baseBlueprint.entries.map((entry) => renderShell(entry, canonical)),
    ...pathRuleEntries(canonical.pathRules),
  ];
  const distributionEntries = await packageDistributionEntries();
  const distributionHash = sha256Json(distributionEntries.map((entry) => ({
    hash: entry.sourceHash,
    source: entry.source,
    target: entry.target,
  })));
  // La identidad se calcula sobre el paquete completo, pero el consumidor no recibe una copia
  // editable del runtime. El binario se resuelve desde la dependencia exacta del lockfile.
  const entries = renderedEntries;
  const targets = new Set();
  for (const entry of entries) {
    if (targets.has(entry.target)) {
      throw new ConstructorError(
        'BLUEPRINT_TARGET_COLLISION',
        `El blueprint renderizado contiene dos owners para ${entry.target}.`,
      );
    }
    targets.add(entry.target);
  }
  validateCapabilityMatrix(entries, canonical.capabilityMatrix);
  validateRenderedMcp(entries, canonical);

  const blueprintHash = sha256Json({
    baseBlueprintHash: baseBlueprint.blueprintHash,
    canonical,
    rendered: entries.map(({ content, ...entry }) => ({
      ...entry,
      contentHash: content === null ? null : sha256(content),
    })),
  });

  return {
    ...baseBlueprint,
    blueprintHash,
    canonical,
    distributionHash,
    entries: entries.sort((left, right) => left.target.localeCompare(right.target)),
    retiredCapabilityTargets: supersession.retired,
  };
}
