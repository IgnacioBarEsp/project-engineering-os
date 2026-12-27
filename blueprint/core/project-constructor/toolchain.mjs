import { Buffer } from 'node:buffer';
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

export const PINNED_OPENSPEC_VERSION = '1.6.0';
const CONFIG = '.project-constructor/config.json';
const STATE = '.project-constructor/state.json';
const PEOS = 'create-project-engineering-os';
const OPENSPEC = '@fission-ai/openspec';
const PACKAGE_ENTRIES = Object.freeze({
  [OPENSPEC]: 'bin/openspec.js',
  [PEOS]: 'bin/project-os.mjs',
});
const LOCKS = Object.freeze({ 'package-lock.json': 'npm', 'bun.lock': 'bun', 'bun.lockb': 'bun', 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn' });

function fail(code, message, remediation = 'Revisa toolchainRoot y restaura la instalación local exacta; no uses una CLI global.') {
  throw Object.assign(new Error(message), { code, remediation });
}
function inside(root, candidate) {
  const back = path.relative(root, candidate);
  return back === '' || (!path.isAbsolute(back) && back !== '..' && !back.startsWith(`..${path.sep}`));
}
function localPath(root, relative) {
  const absolute = path.resolve(root, ...relative.split('/'));
  if (!inside(root, absolute)) fail('TOOLCHAIN_PATH_UNSAFE', 'La ruta de herramientas sale de su ubicación local.');
  let cursor = root;
  for (const segment of relative.split('/')) {
    cursor = path.join(cursor, segment);
    try {
      if (lstatSync(cursor).isSymbolicLink() && !inside(root, realpathSync(cursor))) {
        fail('TOOLCHAIN_PATH_UNSAFE', 'Un enlace de herramientas apunta fuera de la ubicación local.');
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return absolute;
}
const attempt = (read) => { try { return read(); } catch { return null; } };
function readJson(root, relative, maxBytes = 16 * 1024 * 1024) {
  const absolute = localPath(root, relative);
  let fd;
  try { fd = openSync(absolute, 'r'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) fail('TOOLCHAIN_METADATA_INVALID', `${relative} debe ser JSON regular de hasta ${maxBytes} bytes.`);
    const data = Buffer.alloc(stat.size + 1); let count = 0;
    while (count < data.length) {
      const read = readSync(fd, data, count, data.length - count, count);
      if (!read) break;
      count += read;
    }
    if (count > stat.size) fail('TOOLCHAIN_METADATA_INVALID', `${relative} cambió durante la lectura; vuelve a verificarlo.`);
    let value;
    try { value = JSON.parse(data.subarray(0, count).toString('utf8')); }
    catch {
      fail('TOOLCHAIN_METADATA_INVALID', `No puedo leer ${relative}: si dentro ves \`<<<<<<<\`, quedó una mezcla de Git a medias.`,
        `Corrige ${relative}, guárdalo en UTF-8 sin BOM y repite el comando.`);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('TOOLCHAIN_METADATA_INVALID', `${relative} debe contener un objeto.`);
    return value;
  } finally { closeSync(fd); }
}

// Entre comillas, en Windows, `;` es parte del nombre. En Linux y macOS un PATH vacío sería la carpeta actual; sin PATH, no.
const [ENTRIES, NONE] = path.sep === '\\' ? [/(?:"[^"]*"?|[^;"])+/g, ''] : [/[^:]+/g, undefined];
// Los programas del sistema (`git`, `gh`, `npm`, `node`) nunca salen del proyecto: un repositorio ajeno puede traer los suyos.
// Windows busca primero en la carpeta actual, salvo con esta variable: para Node vale la de este proceso y para cmd, la que
// hereda. En el PATH tampoco cuentan los `node_modules/.bin` que agrega npm ni lo que depende de la carpeta actual, como `.`.
export function programEnvironment(environment = process.env) {
  process.env.NoDefaultCurrentDirectoryInExePath = '1';
  const system = (folder) => path.isAbsolute(folder.replaceAll('"', '')) && !/[\\/]node_modules[\\/]+\.bin[\\/"]*$/i.test(folder);
  return Object.fromEntries(Object.entries({ ...environment, NoDefaultCurrentDirectoryInExePath: '1' }).map(([name, value]) => (
    [name, name.toUpperCase() === 'PATH' && value !== undefined ? value.match(ENTRIES)?.filter(system).join(path.delimiter) || NONE : value])));
}

// Lo que viene de un archivo, una rama o una carpeta entra en una orden solo si está hecho de signos que bash, PowerShell y
// cmd leen igual, y que se ven. Si trae otro, no se limpia ni se escapa: va `missing`, que dice qué falta escribir.
const PLAIN = /^(?!-)[\w./:-]{1,128}$/;
const PLACE = /^(?!-)(?:(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{M}\p{N} ._/:()'[\]+,=@~#-])+$/u;
const fits = (pattern, value) => typeof value === 'string' && pattern.test(value);
/** Un identificador, tal cual. */
export const bare = (value, missing) => (fits(PLAIN, value) ? value : missing);
/** Una ruta, entre comillas: dentro de ellas ninguna de las tres interpreta los signos de `PLACE`. */
export const quoted = (value, missing) => (fits(PLACE, value) ? `"${value}"` : missing);
/** Una ruta o una rama, con comillas solo si hacen falta. */
export const argument = (value, missing) => bare(value, quoted(value, missing));

const isControl = (character) => character < ' ' || ['\x7f', '\u2028', '\u2029'].includes(character);

export function validateToolchainRoot(value) {
  if (typeof value !== 'string' || value.length > 2048 || value.length === 0
    || /[\\:"$`%!]/.test(value) || [...value].some(isControl)
    || value.split('/').some(segment => !segment || segment === '.' || segment === '..'
      || ['.git', '.project-constructor'].includes(segment.toLowerCase()) || /[. ]$/.test(segment))) {
    fail('TOOLCHAIN_LOCATION_INVALID', 'toolchainRoot debe ser una subcarpeta relativa normalizada, fuera de metadatos reservados.');
  }
  return value;
}

/** packageManager manda; después el lock. Un package-lock.json gana a un lock viejo de otro gestor. */
export function projectManager(root) {
  const declared = /^(npm|pnpm|yarn|bun)@/.exec(attempt(() => readJson(root, 'package.json').packageManager))?.[1];
  return declared ?? LOCKS[Object.keys(LOCKS).find((name) => existsSync(path.join(root, name)))] ?? 'npm';
}

export function resolveLocalToolchain(projectRoot) {
  // Canonicalize the known project root, preserving common /var aliases and explicit project aliases.
  const root = realpathSync(projectRoot);
  const config = readJson(root, CONFIG, 64 * 1024);
  const declared = config && Object.hasOwn(config, 'toolchainRoot');
  const relative = declared ? validateToolchainRoot(config.toolchainRoot) : '.';
  let directory = root;
  if (declared) {
    for (const segment of relative.split('/')) {
      directory = path.join(directory, segment);
      try {
        const stat = lstatSync(directory);
        if (stat.isSymbolicLink() || !stat.isDirectory()) fail('TOOLCHAIN_LOCATION_INVALID', 'La ubicación de herramientas debe ser una carpeta local sin enlaces.');
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  return { projectRoot: root, directory, relative, isolated: Boolean(declared), configuration: config, manager: declared ? 'npm' : projectManager(root) };
}

/** Lo que pide una entrada de un lock, como `[nombre, rango]`. */
export const requestsOf = (entry) => ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
  .flatMap((field) => Object.entries(entry[field] ?? {}));

// Un lock ilegible vale como ausente: instalar lo rehace. Solo se lee el de npm.
export function inspectLocalToolchain({ isolated, manager, projectRoot, relative }) {
  const folder = isolated ? `${relative}/` : '';
  const lockfile = manager === 'npm' ? attempt(() => readJson(projectRoot, `${folder}package-lock.json`)) : null;
  // npm tampoco entiende una entrada que no es un objeto, ni una versión o un rango que no es texto.
  const sound = attempt(() => Object.values(lockfile.packages ?? {})
    .every((entry) => [['', entry.version ?? ''], ...requestsOf(entry)].every(([, text]) => typeof text === 'string')));
  return { manifest: readJson(projectRoot, `${folder}package.json`), lockfile: sound ? lockfile : null };
}

export function readProjectManifest(projectRoot) {
  return readJson(realpathSync(projectRoot), 'package.json');
}

const VERSION = /^\d[\w.+-]*$/;
// `npm install` guarda `^x.y.z`: con el lock en x.y.z es la misma versión.
export const pinsVersion = (range, version) => range === version || range === `^${version}` || range === `~${version}`;
export const isOlder = (version, other) => VERSION.test(version) && VERSION.test(other) && version.localeCompare(other, 'en', { numeric: true }) < 0;

/** Qué herramientas hay y el comando que deja todas las que PEOS fija, escrito para ejecutarse en `from`. */
export function inspectTools(location, expected = attempt(() => readJson(location.projectRoot, STATE).packageVersion), from = process.cwd()) {
  const version = VERSION.test(expected) ? expected : null;
  const { lockfile, manifest } = inspectLocalToolchain(location);
  const installed = attempt(() => JSON.parse(readFileSync(path.join(location.directory, 'node_modules', PEOS, 'package.json'), 'utf8')).version);
  // En la raíz de un proyecto con herramientas aparte, solo PEOS es asunto nuestro.
  const wanted = version === null ? [] : [[PEOS, version], ...(location.product ? [] : [[OPENSPEC, PINNED_OPENSPEC_VERSION]])];
  const tools = wanted.map(([name, exact]) => ({ exact, name, ...attempt(() => inspectLocalPackage(location, name, exact)) }));
  const loose = tools.filter(({ pinned }) => !pinned).map(({ exact, name }) => `${name}@${exact}`);
  const { isolated, manager } = location;
  const locked = manager === 'npm' && existsSync(path.join(location.directory, 'package-lock.json'));
  // `npm install` cambiaría el lock, y con él ya no se podría revertir.
  const verb = loose.length > 0 ? `${manager === 'npm' ? 'install' : 'add'} -D -E` : locked ? 'ci' : 'install';
  const folder = path.relative(realpathSync(from), location.directory).replaceAll(path.sep, '/');
  const option = { npm: '--prefix', pnpm: '--dir' }[manager] ?? '--cwd';
  return {
    broken: locked && !lockfile ? path.posix.join(location.relative, 'package-lock.json') : null,
    command: [manager, verb, ...(isolated ? ['--ignore-scripts'] : []), ...(folder ? [`${option} ${quoted(folder, '<carpeta>')}`] : []), ...loose].join(' '),
    declared: manifest?.devDependencies?.[PEOS] ?? manifest?.dependencies?.[PEOS] ?? null,
    installed,
    loose,
    missing: tools.filter(({ ok }) => !ok).map(({ exact, installed: found, name }) => (
      `${name} ${exact}${[undefined, exact].includes(found?.version) ? '' : ` (hay ${found.version})`}`)),
    outdated: isOlder(installed, version),
    ready: tools.every(({ ok }) => ok),
    version,
  };
}

export function inspectLocalPackage(location, packageName, expectedVersion) {
  const entry = PACKAGE_ENTRIES[packageName];
  if (!entry) fail('TOOLCHAIN_PACKAGE_INVALID', 'La herramienta no pertenece al contrato local permitido.');
  const { manifest, lockfile } = inspectLocalToolchain(location);
  const relative = `node_modules/${packageName}`;
  const installed = readJson(location.directory, `${relative}/package.json`);
  const binary = localPath(location.directory, `${relative}/${entry}`);
  const declared = manifest?.devDependencies?.[packageName] ?? manifest?.dependencies?.[packageName] ?? null;
  const locked = lockfile?.packages?.[relative]?.version ?? lockfile?.dependencies?.[packageName]?.version ?? null;
  const reasons = [];
  if (!(packageName === PEOS ? pinsVersion(declared, expectedVersion) : declared === expectedVersion)) reasons.push(`manifest=${declared ?? '<missing>'}`);
  // El lock de pnpm, yarn o bun no se lee: ahí valen el manifiesto y lo instalado.
  if (location.manager === 'npm' && locked !== expectedVersion) reasons.push(`lockfile=${locked ?? '<missing>'}`);
  // Un lock de npm 6 se entiende, pero upgrade no puede fijar nada en él: instalar lo renueva.
  const pinned = reasons.length === 0 && (location.manager !== 'npm' || Boolean(lockfile.packages));
  if (installed?.name !== packageName || installed?.version !== expectedVersion) reasons.push(`installed=${installed?.name ?? '<missing>'}@${installed?.version ?? '<missing>'}`);
  const entryPresent = existsSync(binary) && lstatSync(realpathSync(binary)).isFile();
  if (!entryPresent) reasons.push('expected package entry missing');
  return { ok: reasons.length === 0, pinned, reasons, declared, locked, installed, binary, entryPresent, location: location.relative, manifest, lockfile };
}

export function resolvePinnedOpenSpec(projectRoot) {
  const location = resolveLocalToolchain(projectRoot);
  const inspected = inspectLocalPackage(location, OPENSPEC, PINNED_OPENSPEC_VERSION);
  if (!inspected.ok) fail('TOOLCHAIN_OPENSPEC_INVALID', `OpenSpec ${PINNED_OPENSPEC_VERSION} no está verificado en ${location.relative}: ${inspected.reasons.join('; ')}.`,
    `Ejecuta \`${inspectTools(location).command}\`.`);
  return inspected.binary;
}
