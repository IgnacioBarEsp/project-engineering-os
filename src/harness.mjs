import {
  lstat,
  readFile,
} from 'node:fs/promises';
import { join } from 'node:path';

import { CORE_PROFILES, PACKAGE_ROOT, STORIES_RELATIVE_PATH } from './constants.mjs';
import { packageDistributionEntries } from './distribution.mjs';
import { ConstructorError } from './errors.mjs';
import { pathRuleEntries, validatePathRule } from './path-rules.mjs';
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
import { isSuperseded } from './superseded-seeds.mjs';

export const PROJECT_OS_SOURCES = Object.freeze({
  instructions: '.project-os/instructions.md',
  mcp: '.project-os/mcp.json',
  pathRules: '.project-os/path-rules.json',
  permissions: '.project-os/permissions.json',
  profiles: '.project-os/profiles.json',
  skills: '.project-os/skills.json',
});

const SKILL_SHELL = 'core/harness/common/project-os-skill.md';
const TOKENS = Object.freeze({
  PROJECT_OS_DENIALS: 'denials',
  PROJECT_OS_INSTRUCTIONS: 'instructions',
  PROJECT_OS_MCP: 'mcp',
  PROJECT_OS_PATH_RULES: 'pathRules',
  PROJECT_OS_PERMISSIONS: 'permissions',
  PROJECT_OS_PROFILES: 'profiles',
  PROJECT_OS_SKILLS: 'skills',
  PROJECT_OS_STORIES: 'stories',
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

const ENV_REF = /^[A-Z][A-Z0-9_]*$/;
const LITERAL_SECRET = new RegExp(
  [
    '\\b(?:[Bb]earer\\s+[A-Za-z0-9._~+/=-]{8,}',
    'gh[pousr]_[A-Za-z0-9]{16,}',
    'sk-[A-Za-z0-9_-]{12,}',
    'AKIA[0-9A-Z]{16})\\b',
  ].join('|'),
);
const SECRET_ASSIGNMENT = /(?:api[_-]?key|password|secret|token|credential)\s*[=:]\s*["']?([^\s,;&#"']+)/gi;
// ${X} y ${X:-corto} (Claude Code, Copilot), ${env:X} (Cursor), {env:X} y {file:ruta} (OpenCode).
const ENV_REFERENCE_FORM = /^(?:\$[A-Z][A-Z0-9_]*|\$\{(?:env:)?\w+(?::-\w{0,7})?\}|\{env:\w+\}|\{file:[^}]+\}|env:[A-Z][A-Z0-9_]*)$/;

/** Una clave escrita, en cualquier parte del valor. Una referencia a una variable de entorno no lo es. */
export function containsLiteralSecret(value, key = '') {
  if (Array.isArray(value)) {
    // `secretEnvRefs` holds variable names, not values, and the schema already
    // constrains each item. Blessing a bare uppercase token everywhere would
    // let an all-caps literal pass as if it were a variable name.
    if (key === 'secretEnvRefs') {
      return value.some((entry) => typeof entry !== 'string' || !ENV_REF.test(entry));
    }
    // `--token` y su valor pueden ir en dos elementos seguidos.
    return value.some((entry, index) => containsLiteralSecret(entry, key)
      || (/^--?\w[\w-]*$/.test(entry) && /^[^-]/.test(value[index + 1] ?? '') && containsLiteralSecret(`${entry}=${value[index + 1]}`)));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).some(
      ([childKey, child]) => containsLiteralSecret(child, childKey),
    );
  }
  if (typeof value !== 'string' || (key === 'secrets' && value === 'environment-references-only')) return false;
  if (LITERAL_SECRET.test(value)) return true;
  if ([...value.matchAll(SECRET_ASSIGNMENT)].some(([, text]) => !ENV_REFERENCE_FORM.test(text) && !/^\d{1,7}$/.test(text))) return true;
  if (!/(?:api.?key|password|secret|token|credential)/i.test(key)) return false;
  return !ENV_REFERENCE_FORM.test(value) && !(/env/i.test(key) && ENV_REF.test(value));
}

// Se copiaría a la configuración de cada agente y, de ahí, a Git. `env` y `headers` tienen su propia revisión.
function assertNoSecret(value, where) {
  if (!containsLiteralSecret({ ...value, env: null, headers: null })) return;
  throw new ConstructorError('PROJECT_OS_MCP_LITERAL_SECRET', `${PROJECT_OS_SOURCES.mcp} lleva una clave escrita en ${where}.`, {
    remediation: 'Guárdala en una variable de entorno y escribe "${VARIABLE}" en su lugar. Si ya la subiste a GitHub, cámbiala por otra.',
  });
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
    assertNoSecret(server, `el servidor ${server.id}`);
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
  if (!Array.isArray(raw)) assertNoSecret({ ...raw, servers: null }, 'otra parte que no es un servidor');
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

async function readCanonicalSource(targetRoot, baseBlueprint, relativePath, renews) {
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
    const content = await readFile(absolute);
    // Lo que este mismo comando va a renovar se lee ya renovado: si no, el siguiente `sync` encontraría deriva.
    return renews && isSuperseded(relativePath, content) ? manifestEntry.content : content;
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

async function loadCanonicalProjectOs(targetRoot, baseBlueprint, renews) {
  const buffers = {};
  for (const [id, relativePath] of Object.entries(PROJECT_OS_SOURCES)) {
    buffers[id] = await readCanonicalSource(targetRoot, baseBlueprint, relativePath, renews);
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
  const chosen = profiles.active.filter((id) => !CORE_PROFILES.includes(id));
  return chosen.length === 0
    ? ''
    : `\n- Al cerrar un cambio, presenta la evidencia de \`.project-os/profiles.json\`, solo de los perfiles activos que el cambio toque: ${chosen.join(', ')}.`;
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
    case 'pathRules:md':
      return canonical.pathRules.length === 0
        ? ''
        : '\n5. Si eres Codex, OpenCode o Antigravity: las reglas de `.project-os/path-rules.json` para esos archivos.';
    case 'stories:md':
      return canonical.stories
        ? '\n\nSi solo hay archivos de PEOS, antes de programar lee `' + STORIES_RELATIVE_PATH + '` y propón dos o tres.'
        : '';
    case 'permissions:toml':
      return tomlPermissions(canonical.permissions);
    case 'mcp:toml':
      return tomlMcp(canonical.mcp);
    case 'mcp:json':
      return JSON.stringify(jsonMcpServers(canonical.mcp, target), null, 2);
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

export async function materializeHarnessBlueprint({
  baseBlueprint,
  renews = false,
  stories = true,
  targetRoot,
}) {
  const canonical = { ...await loadCanonicalProjectOs(targetRoot, baseBlueprint, renews), stories };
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
  // Sin ninguna skill activa, el archivo solo diría «inactiva» en cada sesión.
  const active = canonical.skills.some(({ enabled }) => enabled);
  const renderedEntries = [
    ...baseBlueprint.entries
      .filter(({ source, target }) => (active || source !== SKILL_SHELL) && (stories || target !== STORIES_RELATIVE_PATH))
      .map((entry) => renderShell(entry, canonical)),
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
  };
}
