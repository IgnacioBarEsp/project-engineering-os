import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { inspectTools, isOlder } from '../blueprint/core/project-constructor/toolchain.mjs';
import { formatLike } from './json.mjs';
import { resolveInside } from './paths.mjs';

const OPENSPEC = '@fission-ai/openspec';
const HOME = `node_modules/${OPENSPEC}`;
// Dependencias de OpenSpec con avisos de seguridad en la versión que sembró 1.0.0. La corregida es la del lock sembrado hoy.
export const CORRECTED = Object.freeze(['cross-spawn', 'zod']);

const rangesOf = (entry, name) => ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
  .map((field) => entry[field]?.[name]).filter(Boolean);

// Solo `^x.y.z` de la misma versión mayor, lo que escribe npm. De otra forma no se supone nada.
const accepts = (range, version) => range.split('||').some((part) => {
  const [, base] = /^\^(\d[\d.]*)$/.exec(part.trim()) ?? [];
  return base !== undefined && Number.parseInt(base, 10) === Number.parseInt(version, 10) && !isOlder(version, base);
});

/** La copia de `name` que usa el paquete de `from`: la más cercana hacia arriba, como la busca Node. */
function copyFor(packages, from, name) {
  for (let folder = from; ; folder = folder.slice(0, Math.max(0, folder.lastIndexOf('node_modules/') - 1))) {
    const at = `${folder && `${folder}/`}node_modules/${name}`;
    if (packages[at] || folder === '') return at;
  }
}

/** Pone en `package.json` y su lock las versiones corregidas de lo que usa OpenSpec. Lo que fijó la persona no cambia. */
export function secureOpenSpec(manifest, lockfile, seedPackages) {
  const packages = { ...lockfile.packages };
  const asked = packages[HOME]?.dependencies ?? {};
  const [kept, secured] = [[], []];
  let { overrides } = manifest;
  for (const name of CORRECTED) {
    const { integrity, resolved, version } = seedPackages[`node_modules/${name}`];
    const at = copyFor(packages, HOME, name);
    const found = packages[at]?.version;
    if (!asked[name] || (found !== version && !isOlder(found, version))) continue;
    // El nuestro no cuenta como fijado por la persona: al reanudar ya puede estar escrito.
    const own = JSON.stringify(overrides ?? {}).replaceAll(`"${name}":"${version}"`, '');
    if (new RegExp(`"(?:${name}["@]|${OPENSPEC}(?:@|":"))`).test(own)) {
      if (found !== version) kept.push({ found, name, user: 'overrides', version });
      continue;
    }
    if (found !== version) {
      const blocker = Object.entries(packages).find(([key, entry]) => key !== HOME && copyFor(packages, key, name) === at
        && rangesOf(entry, name).some((range) => !key.includes('node_modules/') || !accepts(range, version)));
      const target = blocker ? `${HOME}/node_modules/${name}` : at;
      if (blocker) {
        kept.push({ found, name, user: blocker[0], version });
        // Con lo que lleva dentro: arriba puede haber otra versión de sus dependencias.
        for (const key of Object.keys(packages).filter((item) => `${item}/`.startsWith(`${at}/`))) {
          packages[key.replace(at, target)] = { ...packages[key], dev: packages[HOME].dev };
        }
      }
      packages[target] = { ...packages[target], integrity, resolved, version };
      secured.push({ found, name, version });
    }
    // OpenSpec pide una versión exacta: sin `overrides`, npm rechazaría la corregida.
    if (!accepts(asked[name], version) && overrides?.[name] !== version) {
      overrides = { ...overrides, [OPENSPEC]: { ...overrides?.[OPENSPEC], [name]: version } };
    }
  }
  return { files: [overrides ? { ...manifest, overrides } : manifest, { ...lockfile, packages }], kept, secured };
}

/** La versión que usa el OpenSpec instalado, con cualquier gestor que llene node_modules. */
function installedVersion(directory, name) {
  try {
    const folders = createRequire(path.join(realpathSync(path.join(directory, HOME)), 'package.json')).resolve.paths(name);
    return JSON.parse(readFileSync(folders.map((folder) => path.join(folder, name, 'package.json')).find(existsSync), 'utf8')).version;
  } catch { return null; }
}

const list = (items) => items.join(' y ');
// El nombre sale del lock del proyecto: solo se muestra si es de los que admite npm. Las versiones ya las filtra `isOlder`.
const shown = (user) => /^[\w.@/~-]{1,214}$/.exec(user.split('node_modules/').at(-1))?.[0] ?? 'otro paquete';

function keptNotice({ found, name, user, version }, install) {
  if (user === 'overrides') {
    return `tu \`overrides\` deja a OpenSpec con ${name} ${found}, que tiene avisos de seguridad, y no lo cambié. `
      + `Si puedes, pon ahí ${version} y ejecuta \`${install}\`.`;
  }
  return `${name} ${found} tiene avisos de seguridad y no lo cambié, porque lo pide ${
    user === '' ? 'tu package.json' : shown(user)}. OpenSpec ya usa ${version}.${
    user === '' ? ` Cuando quieras corregir el tuyo: \`${install} ${name}@${version}\`.` : ''}`;
}

function otherManagerNotice(manager, old, install) {
  const add = manager === 'pnpm'
    ? `a pnpm-workspace.yaml:\noverrides:\n${old.map(({ name, version }) => `  '${OPENSPEC}>${name}': ${version}`).join('\n')}\n`
    : `a package.json:\n"resolutions": { ${old.map(({ name, version }) => `"${OPENSPEC}/${name}": "${version}"`).join(', ')} }\n`;
  return `OpenSpec usa ${list(old.map(({ found, name }) => `${name} ${found}`))}, con avisos de seguridad que PEOS no puede quitar `
    + `cuando instala ${manager}. Agrega esto ${add}y ejecuta \`${install}\`.`;
}

/** Los archivos de las herramientas ya corregidos, o qué hacer si los lleva otro gestor. */
export async function secureTools({ from, identity, location, seedLock, targetRoot }) {
  const seed = JSON.parse(seedLock.toString('utf8')).packages;
  const installed = CORRECTED.map((name) => ({ found: installedVersion(location.directory, name), name, version: seed[`node_modules/${name}`].version }));
  // Vale en la carpeta donde se ejecutó, como las demás. Sin versión pedida, solo dice cómo instalar.
  const install = inspectTools(location, null, from).command.replace(/^npm ci/, 'npm install');
  if (location.manager !== 'npm') {
    const old = installed.filter(({ found, version }) => isOlder(found, version));
    return { files: {}, identity, notices: old.length > 0 ? [otherManagerNotice(location.manager, old, install)] : [], secured: [] };
  }
  const folder = location.isolated ? `${location.relative}/` : '';
  const current = await Promise.all(['package.json', 'package-lock.json'].map(async (file) => (
    identity.find(({ target }) => target === folder + file)
      ?? { raw: await readFile(resolveInside(targetRoot, folder + file)), target: folder + file })));
  const before = current.map(({ content, raw }) => JSON.parse(content ?? raw));
  const { files, kept, secured } = secureOpenSpec(...before, seed);
  const next = current.map((file, index) => (isDeepStrictEqual(before[index], files[index])
    ? file : { ...file, content: Buffer.from(formatLike(file.raw, files[index]), 'utf8') }));
  const { packages } = files[1];
  return {
    // Estos dos no están en el estado; van siempre, para poder reanudar si ya se escribieron.
    files: location.isolated ? Object.fromEntries(next.map(({ content, raw, target }) => [target, () => content ?? raw])) : {},
    identity: location.isolated ? identity : next.filter(({ content }) => content),
    notices: kept.map((item) => keptNotice(item, install)),
    // También lo que ya decía el lock y falta instalar: pasa al reanudar, o al repetir sin haber hecho `npm ci`.
    secured: installed.map(({ found, name }) => ({
      found: secured.find((item) => item.name === name)?.found ?? found, name, version: packages[copyFor(packages, HOME, name)]?.version,
    })).filter(({ found, version }) => isOlder(found, version)),
  };
}
