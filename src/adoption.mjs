import { isUtf8 } from 'node:buffer';
import { lstat, open, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { CONSTRUCTOR_VERSION, PACKAGE_NAME } from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { sha256 } from './hash.mjs';
import { normalizeRelativePath, pathExists, resolveInside } from './paths.mjs';

const MAX_CONSENT_BYTES = 64 * 1024;
const MAX_CONSENT_ENTRIES = 256;

export function normalizeAdoptionConsent(value = []) {
  if (!Array.isArray(value) || value.length > MAX_CONSENT_ENTRIES) {
    throw new ConstructorError('ADOPTION_CONSENT_INVALID', 'La adopción requiere una lista de hasta 256 rutas y hashes revisados.');
  }
  const targets = new Set();
  const consent = value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).sort().join(',') !== 'hash,target'
      || typeof item.target !== 'string' || item.target.length > 4096
      || typeof item.hash !== 'string' || !/^[a-f0-9]{64}$/.test(item.hash)) {
      throw new ConstructorError('ADOPTION_CONSENT_INVALID', 'Cada adopción debe contener solamente target y hash SHA-256.');
    }
    const target = normalizeRelativePath(item.target, 'adopción');
    const key = process.platform === 'win32' ? target.toLowerCase() : target;
    if (target !== item.target || targets.has(key)) {
      throw new ConstructorError('ADOPTION_CONSENT_INVALID', 'Las rutas de adopción deben ser únicas y estar normalizadas.');
    }
    targets.add(key);
    return { target, hash: item.hash };
  });
  return consent.sort((a, b) => a.target.localeCompare(b.target));
}

export async function readAdoptionConsent(file) {
  const handle = await open(file, 'r');
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size > MAX_CONSENT_BYTES) {
      throw new ConstructorError('ADOPTION_CONSENT_INVALID', 'El consentimiento debe ser un archivo JSON de hasta 64 KiB.');
    }
    const buffer = Buffer.alloc(MAX_CONSENT_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_CONSENT_BYTES) throw new ConstructorError('ADOPTION_CONSENT_INVALID', 'El archivo de consentimiento excede 64 KiB.');
    let value;
    try { value = JSON.parse(buffer.subarray(0, length).toString('utf8')); }
    catch { throw new ConstructorError('ADOPTION_CONSENT_INVALID', 'El consentimiento no contiene JSON válido.'); }
    return normalizeAdoptionConsent(value);
  } finally { await handle.close(); }
}

export async function assertAdoptionPath(targetRoot, target) {
  const absolute = resolveInside(targetRoot, target, 'adopción');
  let cursor = resolve(targetRoot);
  for (const segment of [null, ...target.split('/')]) {
    if (segment !== null) cursor = resolve(cursor, segment);
    const stats = await lstat(cursor);
    if (stats.isSymbolicLink() || (cursor === absolute && (!stats.isFile() || stats.nlink !== 1))) {
      throw new ConstructorError('ADOPTION_LINK_UNSAFE', `La adopción de ${target} requiere un archivo regular sin enlaces.`, {
        remediation: 'Selecciona un archivo independiente y vuelve a revisar el plan.',
      });
    }
  }
}

export async function verifyAdoptionGuards(targetRoot, guards = []) {
  for (const { target, hash } of normalizeAdoptionConsent(guards)) {
    try {
      await assertAdoptionPath(targetRoot, target);
      if (sha256(await readFile(resolveInside(targetRoot, target))) === hash) continue;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    throw new ConstructorError('ADOPTION_INPUT_CHANGED', `${target} cambió o desapareció después de revisar su adopción.`, {
      remediation: 'Conserva tus archivos y vuelve a revisar sus rutas y hashes antes de continuar.',
    });
  }
}

// Marcas del bloque que PEOS mantiene dentro de un Markdown del proyecto.
export const ADOPTED_SECTION = Object.freeze({
  end: '<!-- project-os:end -->',
  start: '<!-- project-os:start (generado: escribe fuera de este bloque) -->',
});
const FOREIGN_LOCKS = Object.freeze({
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
});
// pnpm no lee versiones forzadas desde package.json; en su lugar se avisa.
const OVERRIDE_FIELD = Object.freeze({ bun: 'overrides', npm: 'overrides', yarn: 'resolutions' });
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

function parseManifest(content) {
  try {
    const manifest = JSON.parse(content.toString('utf8'));
    const sections = ['scripts', 'overrides', 'resolutions', ...DEPENDENCY_FIELDS];
    const wrong = [manifest, ...sections.filter((field) => manifest?.[field] !== undefined).map((field) => manifest[field])]
      .some((value) => value === null || typeof value !== 'object' || Array.isArray(value));
    if (!wrong) return manifest;
    throw new Error('El archivo y sus secciones de scripts y dependencias deben ser objetos.');
  } catch (error) {
    throw new ConstructorError('ADOPTION_PACKAGE_INVALID', 'Tu package.json no se puede leer; no se escribió nada.', {
      cause: error,
      details: error.message,
      remediation: 'Corrige el JSON de package.json, guárdalo en UTF-8 sin BOM y vuelve a ejecutar el comando.',
    });
  }
}

export async function startAdoption(targetRoot) {
  let manager = 'npm';
  for (const [lock, name] of Object.entries(FOREIGN_LOCKS)) {
    if (await pathExists(resolveInside(targetRoot, lock))) manager = name;
  }
  const manifestPath = resolveInside(targetRoot, 'package.json');
  if (await pathExists(manifestPath)) {
    const declared = /^(npm|pnpm|yarn|bun)@/.exec(parseManifest(await readFile(manifestPath)).packageManager)?.[1];
    manager = declared ?? manager;
  }
  const notes = manager === 'npm' ? [] : [
    `Tu proyecto usa ${manager}: no se escribe package-lock.json. doctor y upgrade todavía lo esperan y fallarán por eso.`,
  ];
  if (manager === 'pnpm') {
    notes.push('pnpm install se detiene hasta que permitas el script de @fission-ai/openspec: ejecuta pnpm approve-builds.');
  }
  return { manager, next: `${manager} install`, notes };
}

// Ubica los miembros del objeto que abre en `from`. El texto ya pasó por JSON.parse.
function objectMembers(text, from) {
  const tokens = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/g;
  const members = new Map();
  let depth = 0;
  let end = from + 1;
  let key = null;
  let value = null;
  tokens.lastIndex = from;
  for (;;) {
    const { 0: token, index } = tokens.exec(text);
    const closes = token === '}' || token === ']';
    if (depth === 1 && (closes || token === ',')) {
      if (key !== null) members.set(key, value);
      if (closes) return { close: index, end, members };
      key = null;
      value = null;
    } else if (depth === 1 && key === null) {
      key = JSON.parse(token);
    } else if (depth === 1 && value === null && token !== ':') {
      value = index;
    }
    if (token === '{' || token === '[') depth += 1;
    if (closes) depth -= 1;
    end = tokens.lastIndex;
  }
}

// Inserta al final de un objeto sin reescribir lo demás: ni sangría, ni orden, ni listas en una línea.
function insertMembers(text, from, additions, depth) {
  const eol = /\r?\n/.exec(text.trim())?.[0] ?? '';
  const indent = eol && (/\n([ \t]*)"/.exec(text)?.[1] ?? '  ');
  const line = eol + indent.repeat(depth);
  const { close, end, members } = objectMembers(text, from);
  const added = Object.entries(additions).map(([key, value]) => (
    `${line}${JSON.stringify(key)}:${eol && ' '}${JSON.stringify(value, null, indent).replaceAll('\n', line)}`
  )).join(',');
  return members.size > 0
    ? `${text.slice(0, end)},${added}${text.slice(end)}`
    : `${text.slice(0, from + 1)}${added}${eol}${eol && indent.repeat(depth - 1)}${text.slice(close)}`;
}

function adoptManifest(content, seedContent, adoption) {
  const own = parseManifest(content);
  const seed = JSON.parse(seedContent.toString('utf8'));
  const direct = Object.assign({}, ...[...DEPENDENCY_FIELDS].reverse().map((field) => own[field]));
  const additions = { scripts: {}, devDependencies: {} };

  for (const [name, command] of Object.entries(seed.scripts ?? {})) {
    if (!Object.hasOwn(own.scripts ?? {}, name)) additions.scripts[name] = command;
    else if (own.scripts[name] !== command) {
      adoption.notes.push(`Se conserva tu script "${name}". El de PEOS no se agregó: ${command}`);
    }
  }
  for (const [name, version] of Object.entries(seed.devDependencies ?? {})) {
    if (!Object.hasOwn(direct, name)) additions.devDependencies[name] = version;
    else if (direct[name] !== version) {
      adoption.notes.push(`Se conserva tu ${name} ${direct[name]}. PEOS se prueba con ${version}.`);
    }
  }
  const field = OVERRIDE_FIELD[adoption.manager];
  for (const [name, version] of Object.entries(seed.overrides ?? {})) {
    const current = own[field]?.[name];
    if (field === undefined) {
      adoption.notes.push(`Agrega ${name}: ${version} en "overrides" de pnpm-workspace.yaml: corrige un aviso de seguridad.`);
    } else if (Object.hasOwn(direct, name)) {
      // npm rechaza forzar un paquete del que el proyecto depende directamente (EOVERRIDE).
      adoption.notes.push(`Tu proyecto ya declara ${name} ${direct[name]}; PEOS recomienda ${version} por seguridad.`);
    } else if (current === undefined) {
      additions[field] = { ...additions[field], [name]: version };
    } else if (current !== version) {
      adoption.notes.push(`Se conserva tu versión forzada de ${name}. PEOS recomienda ${version} por seguridad.`);
    }
  }

  let text = content.toString('utf8');
  for (const [section, members] of Object.entries(additions)) {
    if (Object.keys(members).length === 0) continue;
    const root = text.indexOf('{');
    const start = objectMembers(text, root).members.get(section);
    text = start === undefined
      ? insertMembers(text, root, { [section]: members }, 1)
      : insertMembers(text, start, members, 2);
  }
  return Buffer.from(text, 'utf8');
}

function appendText(content, added) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const open = content.length > 0 && content.at(-1) !== 0x0a ? '\n' : '';
  return Buffer.concat([content, Buffer.from(`${open}${added}\n`.replaceAll('\n', eol), 'utf8')]);
}

function adoptGitignore(content, seedContent) {
  const plain = (line) => line.trim().replace(/^\/|\/$/g, '');
  const own = new Set(content.toString('utf8').split('\n').map(plain));
  const missing = seedContent.toString('utf8').split('\n')
    .filter((line) => /^(?:node_modules|\.project-constructor)\//.test(line) && !own.has(plain(line)));
  return missing.length === 0 ? content : appendText(content, missing.join('\n'));
}

const MERGERS = Object.freeze({ '.gitignore': adoptGitignore, 'package.json': adoptManifest });

export function adoptProjectFile(target, content, seedContent, adoption) {
  if (!Object.hasOwn(MERGERS, target)) return content;
  assertUtf8(target, content);
  return MERGERS[target](content, seedContent, adoption);
}

export function appendManagedBlock(target, content, block) {
  assertUtf8(target, content);
  return appendText(content, content.length > 0 ? `\n${block}` : block);
}

function assertUtf8(target, content) {
  if (isUtf8(content)) return;
  throw new ConstructorError('ADOPTION_ENCODING_UNSUPPORTED', `${target} no está guardado en UTF-8; no se escribió nada.`, {
    remediation: `Guarda ${target} en UTF-8 y vuelve a ejecutar el comando.`,
  });
}

export function adoptionText({ adoption, dryRun = false, plan, transaction }) {
  const targets = (name) => plan.operations.filter((item) => item.operation === name).map((item) => item.target);
  const created = targets('create');
  const folders = new Map();
  for (const target of created) {
    const folder = target.includes('/') ? `${target.split('/')[0]}/` : target;
    folders.set(folder, (folders.get(folder) ?? 0) + 1);
  }
  const changed = plan.hasDrift || Boolean(transaction?.transactionId);
  const lines = [
    dryRun ? 'Plan para agregar PEOS. No se escribió nada.'
      : changed ? 'PEOS quedó agregado a tu proyecto.' : 'PEOS ya estaba agregado. No se escribió nada.',
  ];
  if (created.length > 0) {
    lines.push('', `Archivos nuevos (${created.length}): ${[...folders].map(([name, count]) => (
      count > 1 ? `${name} ${count}` : name)).join(' · ')}`);
  }
  if (targets('adopt').length > 0) lines.push('', `Sin tocar: ${targets('adopt').join(' · ')}`);
  for (const item of plan.operations.filter(({ operation }) => ['conflict', 'update'].includes(operation))) {
    lines.push('', item.operation === 'conflict' ? `Conflicto en ${item.target}: ${item.reason}` : item.diff);
  }
  if (changed && adoption.notes.length > 0) lines.push('', 'Avisos:', ...adoption.notes.map((note) => `- ${note}`));
  if (changed && !dryRun) {
    lines.push('', `Sigue con: ${adoption.next}`);
    lines.push(`Para deshacer: npx --yes ${PACKAGE_NAME}@${CONSTRUCTOR_VERSION} rollback --target . --transaction ${transaction.transactionId}`);
  }
  return `${lines.join('\n')}\n`;
}
