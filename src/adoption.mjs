import { isUtf8 } from 'node:buffer';
import { glob, lstat, open, readFile, readdir, realpath } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { run } from '../blueprint/core/project-constructor/run.mjs';
import { clean, CLI } from '../blueprint/core/project-constructor/status-text.mjs';
import { CONFIG_RELATIVE_PATH, CONSTRUCTOR_VERSION, PACKAGE_NAME, STATE_RELATIVE_PATH, WORKFLOW_RELATIVE_PATH } from './constants.mjs';
import { ConstructorError } from './errors.mjs';
import { sha256 } from './hash.mjs';
import { rewriteBareOpenSpecCommands } from './opsx-check.mjs';
import { normalizeRelativePath, pathExists, resolveInside } from './paths.mjs';
import { isGitSymlink } from './preflight.mjs';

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
  let linked = false;
  for (const segment of [null, ...target.split('/')]) {
    if (segment !== null) cursor = resolve(cursor, segment);
    const stats = await lstat(cursor);
    linked ||= stats.isSymbolicLink() || (cursor === absolute && (!stats.isFile() || stats.nlink !== 1));
  }
  if (linked || isGitSymlink(targetRoot, target)) {
    // Editar un enlace que Windows muestra como archivo no lo convierte: Git conserva el modo hasta quitarlo.
    throw new ConstructorError('ADOPTION_LINK_UNSAFE', `${target} es un enlace a otro archivo.`, {
      remediation: `${linked ? 'Reemplázalo por un archivo normal' : `Quítalo con \`git rm ${target}\`, haz un commit`} y repite el comando. No se escribió nada.`,
    });
  }
  // Sin distinguir mayúsculas, escribir en `target` le cambiaría el nombre al archivo del proyecto.
  const actual = relative(await realpath(targetRoot), await realpath(absolute)).replaceAll('\\', '/');
  if (actual !== target) {
    throw new ConstructorError('ADOPTION_NAME_CASE', `Tu archivo se llama ${actual} y PEOS usa ${target}.`, {
      remediation: `Ejecuta \`git mv ${actual} ${target}\`, haz un commit y repite el comando. No se escribió nada.`,
    });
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
const TOOLCHAIN_ROOT = '.project-os/toolchain';
export const DOCS = 'https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs';
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

function parseManifest(content) {
  try {
    const manifest = JSON.parse(content.toString('utf8'));
    const sections = ['scripts', 'overrides', ...DEPENDENCY_FIELDS];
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

// packageManager manda; después el lock. Un package-lock.json gana a un lock viejo de otro gestor.
function detectManager(names, declared) {
  const foreign = names.includes('package-lock.json') ? undefined : names.find((name) => Object.hasOwn(FOREIGN_LOCKS, name));
  return /^(npm|pnpm|yarn|bun)@/.exec(declared)?.[1] ?? FOREIGN_LOCKS[foreign] ?? 'npm';
}

// Cómo restaurar las herramientas locales sin tocar el gestor de paquetes del proyecto.
export async function toolchainRecovery(targetRoot, location) {
  if (location?.isolated) return `Ejecuta \`npm ci --ignore-scripts --prefix ${location.relative}\` fuera del doctor.`;
  const names = await readdir(targetRoot);
  const manager = detectManager(names, await readFile(resolve(targetRoot, 'package.json'), 'utf8')
    .then((text) => JSON.parse(text).packageManager).catch(() => undefined));
  if (manager !== 'npm') {
    return `Tu proyecto usa ${manager}: no ejecutes npm en la raíz. Instala las herramientas de PEOS aparte: ${DOCS}/ISOLATED_TOOLCHAIN.md`;
  }
  return `Ejecuta \`npm ${names.includes('package-lock.json') ? 'ci' : 'install'}\` en la raíz, fuera del doctor.`;
}

// Lo que `openspec init` reescribe (las dos primeras líneas) y lo que borra por ser de una OpenSpec vieja (el resto). Una
// prueba lo compara con la versión fijada.
const FLOWS = '{apply,archive,explore,propose,sync,update}';
const OPENSPEC_FILES = [
  '{.claude,.codex,.cursor,.github,.opencode}/skills/openspec-{apply-change,archive-change,explore,propose,sync-specs,update-change}/SKILL.md',
  `.claude/commands/opsx/${FLOWS}.md`, `{.cursor,.opencode}/commands/opsx-${FLOWS}.md`, `.github/prompts/opsx-${FLOWS}.prompt.md`,
  '{.augment,.cursor,.factory,.iflow,.junie,.roo}/commands/openspec-*.md', '{.agent,.clinerules,.kilocode,.windsurf}/workflows/openspec-*.md',
  '{.amazonq,.codex}/prompts/openspec-*.md', '{.github,.kiro}/prompts/openspec-*.prompt.md', '.continue/prompts/openspec-*.prompt',
  '.junie/commands/opsx-*.md', '.opencode/command/{openspec,opsx}-*.md', '.qwen/commands/openspec-*.toml', 'openspec/AGENTS.md',
];
const OPENSPEC_FOLDERS = [...['claude', 'codebuddy', 'crush', 'gemini', 'lingma', 'qoder'].map((name) => `.${name}/commands/openspec`), '.cospec/openspec/commands'];
// En los demás, `opsx-adapt` solo cambia las llamadas a `openspec`.
const ADAPTED_FILES = ['.claude/commands/opsx/*.md', '{.cursor,.opencode}/commands/opsx-*.md', '.github/prompts/opsx-*.prompt.md', '.codex/skills/openspec-*/SKILL.md'];
const OPENSPEC_MARKED = ['AGENTS', 'CLAUDE', 'CLINE', 'CODEBUDDY', 'COSTRICT', 'IFLOW', 'QODER', 'QWEN'].map((name) => `${name}.md`);
const OPENSPEC_BLOCK = { end: '<!-- OPENSPEC:END -->', start: '<!-- OPENSPEC:START -->' };
const SESSION_HOOKS = ['.claude/settings.json', '.codex/hooks.json', '.agents/hooks.json'];

/** Los pasos que imprime la adopción cambian archivos del proyecto: se nombran antes, con la orden que los devuelve. */
async function announceSteps(targetRoot, lock) {
  const having = async (targets, test = () => true) => {
    const texts = await Promise.all(targets.map((target) => readFile(resolve(targetRoot, target), 'utf8').catch(() => '')));
    return targets.filter((_, index) => texts[index] && test(texts[index]));
  };
  const matching = async (patterns) => (await Array.fromAsync(glob(patterns, { cwd: targetRoot }))).map((target) => target.replaceAll(sep, '/'));
  // `glob` se salta los ocultos, y de estas carpetas se borra todo.
  const inside = await Promise.all(OPENSPEC_FOLDERS.map(async (folder) => (await readdir(resolve(targetRoot, folder), { recursive: true }).catch(() => []))
    .map((name) => `${folder}/${name.replaceAll(sep, '/')}`)));
  const hooks = await having(SESSION_HOOKS, (text) => !text.includes('project-os.mjs session-start'));
  const marked = await having(OPENSPEC_MARKED, (text) => text.includes(OPENSPEC_BLOCK.start) && text.includes(OPENSPEC_BLOCK.end));
  const openspec = [...new Set([
    ...await having([...await matching(OPENSPEC_FILES), ...inside.flat()]),
    ...await having(await matching(ADAPTED_FILES), (text) => rewriteBareOpenSpecCommands(text) !== text),
  ])].sort();
  const named = [...hooks, ...marked, ...openspec];
  if (lock.length + named.length === 0) return [];
  const git = (...args) => run('git', ['-C', targetRoot, ...args]).stdout;
  const commit = git('rev-parse', '--short', '--verify', '-q', 'HEAD').trim();
  // La orden se copia en una terminal: un nombre con otros signos no entra en ella.
  const saved = git('ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...named).split('\0').filter((target) => /^[\w./-]+$/.test(target));
  const lost = named.filter((target) => !saved.includes(target));
  const orders = Object.entries({ OpenSpec: openspec, Hooks: hooks }).map(([name, targets]) => [name, targets.filter((target) => saved.includes(target))])
    .filter(([, targets]) => targets.length > 0).map(([name, targets]) => `- ${name}: \`git restore --source=${commit} -- ${targets.join(' ')}\``);
  return [
    'Los pasos de abajo cambian archivos tuyos, y `rollback` no los devuelve:',
    ...lock.map((target) => `- npm install actualiza ${target}; si deshaces la adopción, repite \`npm install\`.`),
    ...(hooks.length > 0 ? [`- hooks suma el aviso de sesión a ${hooks.join(', ')}.`] : []),
    ...(marked.length > 0 ? [`- openspec:init quita el bloque OPENSPEC de ${marked.join(', ')}.${commit && ` Queda en \`git show ${commit}:<archivo>\`.`}`] : []),
    ...grouped('- openspec:init y project-os:opsx:adapt reescriben o borran', openspec.map((target) => clean(target).replace(/\/SKILL\.md$/, ''))),
    ...(lost.length > 0 ? [`Git no te devolverá ${lost.map(clean).join(', ')}: cópialos antes de seguir.`] : []),
    ...(orders.length > 0 ? ['Solo si quieres los tuyos de vuelta; descarta lo que hayas cambiado después en esos archivos:', ...orders] : []),
  ];
}

// El bloque de PEOS en CLAUDE.md importa AGENTS.md: lo que ya estaba en los dos le llega dos veces a Claude. El de OpenSpec
// no cuenta, porque su `init` lo quita.
async function repeatedRules(targetRoot) {
  const [agents, claude] = await Promise.all(['AGENTS.md', 'CLAUDE.md'].map(async (target) => (
    (await readFile(resolveInside(targetRoot, target), 'utf8').catch(() => ''))
      .split(OPENSPEC_BLOCK.start).map((part) => part.split(OPENSPEC_BLOCK.end).at(-1)).join('\n').split('\n').map((line) => line.trim())
      .filter((line) => line.length > 15 && /\p{L}{3}/u.test(line) && !/^(?:#|<!--)/.test(line)))));
  const known = new Set(agents);
  const repeated = claude.filter((line) => known.has(line)).length;
  return repeated === 0 ? [] : [`CLAUDE.md repite texto de AGENTS.md (líneas: ${repeated}) y ahora lo importa: Claude lo lee dos veces. `
    + 'Deja en AGENTS.md lo que sirve a cualquier agente y en CLAUDE.md solo lo de Claude. No quité nada.'];
}

export async function startAdoption(targetRoot) {
  const names = await readdir(targetRoot);
  const own = names.includes('package.json')
    ? parseManifest(await readFile(resolveInside(targetRoot, 'package.json')))
    : {};
  const manager = detectManager(names, own.packageManager);
  return {
    biome: names.find((name) => /^biome\.jsonc?$/.test(name)) ?? null,
    eslint: names.find((name) => /^eslint\.config\./.test(name)) ?? null,
    files: {},
    generatedGlobs: [],
    manager,
    next: `${manager} install`,
    notes: [
      ...(names.includes('.pnp.cjs')
        ? ['Tu proyecto usa Plug\'n\'Play: antes del paso 2, agrega pnpIgnorePatterns: ["./.project-os/**"] a .yarnrc.yml y ejecuta yarn install.']
        : []),
      ...await repeatedRules(targetRoot),
    ],
    prettier: names.some((name) => /^\.prettier(?:rc|ignore)|^prettier\.config\./.test(name))
      || ['prettier' in own, ...DEPENDENCY_FIELDS.map((field) => 'prettier' in (own[field] ?? {}))].includes(true),
    sharesDocs: names.includes('docs'),
    steps: await announceSteps(targetRoot, names.filter((name) => manager === 'npm' && name === 'package-lock.json')),
    toolchainRoot: null,
  };
}

// El wrapper y doctor exigen un lock de npm. Con otro gestor, las herramientas van en su propia carpeta y
// package.json solo recibe scripts.
export function isolateToolchain(adoption, entries, configuration) {
  const seed = (target) => entries.find((entry) => entry.target === target).content;
  const { scripts: _scripts, ...manifest } = JSON.parse(seed('package.json').toString('utf8'));
  const json = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
  adoption.files[`${TOOLCHAIN_ROOT}/package.json`] = json(manifest);
  adoption.files[`${TOOLCHAIN_ROOT}/package-lock.json`] = seed('package-lock.json');
  adoption.notes.push(
    `Tu proyecto usa ${adoption.manager}: las herramientas de PEOS se instalan aparte, en ${TOOLCHAIN_ROOT}, con npm. No se escribe un package-lock.json en la raíz.`,
    'No se agregó el workflow project-constructor de GitHub, y `project-os upgrade` todavía falla: esperan package-lock.json en la raíz.',
  );
  return {
    configuration: { ...configuration, toolchainRoot: TOOLCHAIN_ROOT },
    entries: entries.map((entry) => (entry.target === CONFIG_RELATIVE_PATH
      ? { ...entry, content: json({ ...JSON.parse(entry.content.toString('utf8')), toolchainRoot: TOOLCHAIN_ROOT }) }
      : entry)),
  };
}

// Reformatear los archivos de PEOS los convierte en conflictos para sync y rollback.
export function protectFromFormatters(adoption, items) {
  const own = items.filter(({ stateRecord, target }) => !['.gitignore', 'package.json'].includes(target)
    && (['constructor', 'human-overlay'].includes(stateRecord?.owner) || stateRecord?.seeded === true));
  const paths = (pattern, list) => [...new Set(list.map(({ target }) => pattern.exec(target)?.[0] ?? target))].sort();
  if (adoption.prettier) {
    // Un Markdown compartido no va en la lista: su bloque ya lleva prettier-ignore.
    const listed = paths(/^(?:\.project-[^/]+|docs\/engineering)\//, own.filter(({ stateRecord }) => stateRecord.owner !== 'human-overlay'));
    adoption.files['.prettierignore'] = (content) => (content.includes('# project-os:start') ? content : appendText(content, [
      ...(content.length > 0 ? [''] : []),
      '# project-os:start (archivos de PEOS: si se reformatean, sync y rollback se detienen)',
      ...[...listed, ...adoption.generatedGlobs, '.*/skills/openspec-*/'].map((target) => `/${target}`),
      '# project-os:end',
    ].join('\n')));
  }
  if (adoption.eslint) {
    adoption.notes.push(`Si tus reglas de ESLint usan tipos, agrega en ${adoption.eslint}: globalIgnores(['.project-*']). Se importa de 'eslint/config'.`);
  }
  if (adoption.biome) {
    const excluded = paths(/^(?:docs\/engineering|[^/]+)(?=\/)/, own).map((target) => `"!${target}"`);
    adoption.notes.push(`Biome revisaría los archivos de PEOS. En ${adoption.biome}, dentro de "files", deja: "includes": ["**", ${excluded.join(', ')}]`);
  }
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
  const isolated = adoption.toolchainRoot;
  const additions = { scripts: {}, devDependencies: {}, overrides: {} };

  for (const [name, value] of Object.entries(seed.scripts ?? {})) {
    const command = isolated
      ? value.replace(/^project-os /, `node ./${isolated}/node_modules/${PACKAGE_NAME}/bin/project-os.mjs `)
        .replaceAll('npm run ', `${adoption.manager} run `)
      : value;
    if (!Object.hasOwn(own.scripts ?? {}, name)) additions.scripts[name] = command;
    else if (own.scripts[name] !== command) {
      adoption.notes.push(`Se conserva tu script "${name}". El de PEOS no se agregó: ${command}`);
    }
  }
  for (const [name, version] of Object.entries(isolated ? {} : seed.devDependencies ?? {})) {
    if (!Object.hasOwn(direct, name)) additions.devDependencies[name] = version;
    else if (direct[name] !== version) {
      adoption.notes.push(`Se conserva tu ${name} ${direct[name]}. PEOS se prueba con ${version}.`);
    }
  }
  for (const [name, version] of Object.entries(isolated ? {} : seed.overrides ?? {})) {
    const current = own.overrides?.[name];
    if (Object.hasOwn(direct, name)) {
      // npm rechaza forzar un paquete del que el proyecto depende directamente (EOVERRIDE).
      adoption.notes.push(`Tu proyecto ya declara ${name} ${direct[name]}; PEOS recomienda ${version} por seguridad.`);
    } else if (current === undefined) {
      additions.overrides[name] = version;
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

function adoptGitignore(content, seedContent, adoption) {
  // `/node_modules` no cubre la carpeta de herramientas separada.
  const plain = (line) => line.trim().replace(adoption.toolchainRoot ? /\/$/ : /^\/|\/$/g, '');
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

// Lo que empieza a actuar por su cuenta en GitHub no debe descubrirse después.
function activeSurfaces(created, { sharesDocs }) {
  const templates = created.filter((target) => /^\.github\/(?:ISSUE_TEMPLATE\/|PULL_REQUEST)/.test(target));
  return [
    created.includes(WORKFLOW_RELATIVE_PATH)
      ? 'GitHub ejecutará el workflow project-constructor en los PR que toquen archivos de PEOS o package.json.' : null,
    templates.length > 0
      ? 'Los issues y PR nuevos usarán las plantillas de PEOS, y GitHub dejará de ofrecer issues en blanco.' : null,
    sharesDocs && created.some((target) => target.startsWith('docs/'))
      ? 'Si publicas un sitio desde docs/, también publicará docs/engineering/.' : null,
  ].filter(Boolean);
}

export const nextSteps = (install, run, { init = true, adapt = init } = {}) => `Falta: ${[
  install,
  ...(init ? [`${run} openspec:init`] : []),
  ...(adapt ? [`${run} project-os:opsx:adapt`] : []),
  `${run} project-os:check`,
  `${CLI} hooks, una vez por clon: revisa cada commit`,
  'guarda todo con un commit',
].map((step, index) => `${index + 1}) ${step}`).join(' ')}.`;

export const REVIEW = 'Revisa con `git status` y `git diff`.';
export const DIFF_HINT = 'El contenido de los cambios sale con `--diff` (con `npm run`, `-- --diff`).';
export const REGISTRY = `También cambia ${STATE_RELATIVE_PATH}, el registro de PEOS.`;

/** La orden sirve desde la misma carpeta donde se ejecutó este comando. */
export function undoHint(transactionId, targetRoot = '.') {
  const typed = resolve(targetRoot) === process.cwd() ? '.' : targetRoot.replaceAll(sep, '/');
  return `Para deshacer: npx --yes ${PACKAGE_NAME}@${CONSTRUCTOR_VERSION} rollback --target ${
    /^[\w./:-]+$/.test(typed) ? typed : `"${typed}"`} --transaction ${transactionId}`;
}

/** Sobre un corte no vale borrar ni adoptar: la transacción exige encontrar cada archivo como lo dejó. */
export const cutAdvice = ({ command }) => `Se cortó \`${command === 'upgrade' ? 'upgrade --apply' : clean(command)}\`. `
  + 'Si no editaste nada desde entonces, repítelo con las mismas opciones. Si editaste algo: guarda aparte lo tuyo, '
  + 'devuelve el archivo con `git restore` (o bórralo si es nuevo) y usa el «Para deshacer» de arriba.';

/** Todos los nombres, una carpeta por línea. */
export function grouped(title, targets) {
  const folders = Map.groupBy(targets, (target) => target.slice(0, target.lastIndexOf('/') + 1));
  return targets.length === 0 ? [] : [
    `${title} (${targets.length}):`,
    ...[...folders].map(([folder, paths]) => `  ${folder && `${folder}: `}${paths.map((target) => target.slice(folder.length)).join(', ')}`),
  ];
}

/**
 * Lo que muestra el plan. Los nombres vienen de state.json, que cualquiera edita: uno con saltos de línea fingiría otra
 * línea. Tras un corte, el plan no dice qué escribió el primer intento: eso lo sabe el registro de la transacción.
 */
export function shownPlan(plan, journal) {
  const all = (plan?.operations ?? []).map((item) => ({ ...item, target: clean(item.target) }));
  const kinds = new Map(all.map(({ operation, target }) => [target, operation]));
  const done = (journal?.operations ?? []).map((item) => ({ ...item, target: clean(item.target) })).filter(({ status, target }) => (
    kinds.get(target) === 'resume-applied'
    || (status === 'applied' && !['conflict', 'create', 'delete', 'update'].includes(kinds.get(target)))));
  const written = done.map(({ target }) => target);
  return {
    done: grouped('Ya hecho antes del corte', done.map(({ afterHash, target }) => (afterHash === null ? `${target} (borrado)` : target))),
    operations: all.filter(({ target }) => !written.includes(target)),
    written,
  };
}

export function adoptionText({ adoption, dryRun = false, incompleteTransaction, plan, transaction }, { diff = false, journal, targetRoot } = {}) {
  const { done, operations, written } = shownPlan(plan, journal);
  const targets = (name) => operations.filter((item) => item.operation === name).map((item) => item.target);
  const created = targets('create');
  const changed = plan.hasDrift || Boolean(transaction?.transactionId);
  const lines = [
    dryRun ? 'Plan para agregar PEOS. No se escribió nada.'
      : changed ? 'PEOS quedó agregado a tu proyecto.' : 'PEOS ya estaba agregado. No se escribió nada.',
  ];
  if (incompleteTransaction) lines.push(`Transacción incompleta: ${incompleteTransaction}`, undoHint(incompleteTransaction, targetRoot));
  for (const list of [done, grouped('Archivos nuevos', created), grouped('Sin tocar', targets('adopt'))]) {
    if (list.length > 0) lines.push('', ...list);
  }
  const updates = operations.filter(({ operation }) => operation === 'update');
  if (diff) {
    // De lo que crea, solo sorprende el .prettierignore: decide qué deja de formatear Prettier.
    const shown = operations.filter((item) => updates.includes(item) || (item.operation === 'create' && item.target === '.prettierignore'));
    lines.push(...shown.flatMap((item) => ['', item.diff]));
  } else if (updates.length > 0) {
    lines.push('', `Cambian (${updates.length}):`, ...updates.map((item) => {
      const [added, removed] = ['+', '-'].map((sign) => item.diff.split('\n').slice(2).filter((line) => line.startsWith(sign)).length);
      return item.diff.includes(ADOPTED_SECTION.start)
        ? `  ${item.target}: tu texto queda igual; el bloque de PEOS va entre sus marcas (${added} líneas).`
        : `  ${item.target}: +${added} −${removed} líneas.`;
    }), ...(dryRun ? [DIFF_HINT] : []));
  }
  if (plan.summary.stateUpdate) lines.push('', REGISTRY);
  for (const { reason, target } of operations.filter(({ operation }) => operation === 'conflict')) {
    lines.push('', `Conflicto en ${target}: ${reason}`);
  }
  if (incompleteTransaction) lines.push('', cutAdvice(journal));
  else if (dryRun && targets('conflict').length === 0) lines.push('', 'Para aplicarlo: repite sin `--dry-run`.');
  const notes = [...adoption.notes, ...activeSurfaces([...created, ...written], adoption)];
  if (changed && notes.length > 0) lines.push('', 'Avisos:', ...notes.map((note) => `- ${note}`));
  if (changed && adoption.steps.length > 0) lines.push('', ...adoption.steps);
  if (changed && !dryRun) {
    const run = `${adoption.manager} run`;
    lines.push(
      '',
      REVIEW,
      nextSteps(adoption.next, run),
      `Guía: ${DOCS}/EXISTING_PROJECTS.md`,
      undoHint(transaction.transactionId, targetRoot),
    );
  }
  return `${lines.join('\n')}\n`;
}
