import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { inspectTools, isOlder, readProjectManifest, requestsOf } from '../blueprint/core/project-constructor/toolchain.mjs';
import { formatLike } from './json.mjs';
import { resolveInside } from './paths.mjs';

const OPENSPEC = '@fission-ai/openspec';
const HOME = `node_modules/${OPENSPEC}`;
// Dependencias de OpenSpec con avisos en la versión que sembró 1.0.0, y la primera sin ellos. Se pone la del lock sembrado hoy.
export const CORRECTED = Object.freeze({ 'cross-spawn': '7.1.1', zod: '4.6.6' });

const rangesOf = (entry, name) => requestsOf(entry).filter(([key]) => key === name).map(([, range]) => range);

// No hay semver a mano: solo lo que escribe npm y lo habitual en `peerDependencies`. De otra forma no se supone nada.
const accepts = (range, version) => range.split('||').some((part) => part.trim().split(/\s+/).every((rule) => {
  const [, sign, base] = /^(\^|>=|<)(\d[\d.]*)$/.exec(rule) ?? [];
  if (!sign) return rule === '*' || rule === version;
  return isOlder(version, base) === (sign === '<') && (sign !== '^' || Number.parseInt(base, 10) === Number.parseInt(version, 10));
}));

/** La copia de `name` que usa el paquete de `from`: la más cercana hacia arriba, como la busca Node. */
function copyFor(packages, from, name) {
  for (let folder = from; ; folder = folder.slice(0, Math.max(0, folder.lastIndexOf('node_modules/') - 1))) {
    const at = `${folder && `${folder}/`}node_modules/${name}`;
    if (packages[at] || folder === '') return at;
  }
}

/** Lo que `overrides` fija para el `name` de OpenSpec, buscado como npm: primero dentro de él, después arriba. */
function ruleFor(overrides, name, found) {
  const keysOf = (scope, item) => Object.keys(scope ?? {}).filter((key) => key === item || key.startsWith(`${item}@`));
  const [home = OPENSPEC] = keysOf(overrides, OPENSPEC);
  const [, value] = [overrides?.[home], overrides]
    .flatMap((scope) => keysOf(scope, name).map((key) => [key, scope[key]?.['.'] ?? scope[key]]))
    // `zod@3` solo alcanza a quien pide esa: si lo instalado es otra cosa, no es la de OpenSpec.
    .find(([key, item]) => typeof item === 'string' && (key === name || accepts(item, found))) ?? [];
  return { home, value };
}

/** Pone en `package.json` y su lock las versiones corregidas de lo que usa OpenSpec. Lo que fijó la persona no cambia. */
export function secureOpenSpec(manifest, lockfile, seedPackages) {
  const packages = { ...lockfile.packages };
  const asked = packages[HOME]?.dependencies ?? {};
  const [kept, secured] = [[], []];
  let { overrides } = manifest;
  for (const [name, safe] of Object.entries(CORRECTED)) {
    const { integrity, resolved, version } = seedPackages[`node_modules/${name}`];
    const at = copyFor(packages, HOME, name);
    const found = packages[at]?.version;
    if (!asked[name] || (found !== version && !isOlder(found, safe))) continue;
    const { home, value } = ruleFor(overrides, name, found);
    if (value !== undefined && !accepts(value, version)) {
      if (found !== version) kept.push({ found, name, users: rangesOf(packages[''] ?? {}, name).length > 0 ? [''] : [], value, version });
      continue;
    }
    if (found !== version) {
      const users = Object.keys(packages).filter((key) => key !== HOME && copyFor(packages, key, name) === at
        && rangesOf(packages[key], name).some((range) => !key.includes('node_modules/') || !accepts(range, version)));
      const target = users.length > 0 ? `${HOME}/node_modules/${name}` : at;
      if (users.length > 0) {
        kept.push({ found, name, users, version });
        // Con lo que lleva dentro: arriba puede haber otra versión de sus dependencias.
        for (const key of Object.keys(packages).filter((item) => `${item}/`.startsWith(`${at}/`))) {
          packages[key.replace(at, target)] = { ...packages[key], dev: packages[HOME].dev };
        }
      }
      packages[target] = { ...packages[target], integrity, resolved, version };
      secured.push({ found, name, version });
    }
    // OpenSpec pide una versión exacta: sin `overrides`, npm rechazaría la corregida.
    if (value === undefined && !accepts(asked[name], version)) {
      overrides = { ...overrides, [home]: { ...(typeof overrides?.[home] === 'string' ? { '.': overrides[home] } : overrides?.[home]), [name]: version } };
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
// Sale del lock del proyecto: solo se muestra, o entra en una orden, si lleva lo que admite npm. Las versiones las filtra `isOlder`.
const shown = (user) => /^(?!-)[\p{L}\p{N} _.@/~-]{1,214}$/u.exec(user.split('node_modules/').at(-1))?.[0];
const LATER = ' Hazlo con la actualización ya guardada en un commit: después, `rollback` no podrá deshacerla.';

function keptNotice({ found, name, users, value, version }, install) {
  const order = (user) => `\`${install} ${name}@${version}${user && ` -w "${user}"`}\``;
  if (value !== undefined) {
    // npm no admite que `overrides` y una dependencia directa pidan versiones distintas: con `$` siguen siempre iguales.
    const [put, run] = users.length > 0 ? [`"$${name}"`, order('')] : [version, `\`${install}\``];
    return `tu \`overrides\` deja a OpenSpec con ${name} ${found}, que tiene avisos de seguridad, y no lo cambié. Si puedes, ${
      value === `$${name}` ? '' : `pon ahí ${put} y `}ejecuta ${run}.${LATER}`;
  }
  const mine = users.filter((user) => user === '' || (!user.includes('node_modules/') && shown(user)));
  const names = new Set(users.map((user) => (user === '' ? 'tu package.json' : shown(user) ?? 'otro paquete')));
  return `${name} ${found} tiene avisos de seguridad y no lo cambié, porque lo pide ${list([...names])}. OpenSpec ya usa ${version}.${
    mine.length > 0 ? ` Cuando quieras corregir el tuyo: ${list(mine.map(order))}.${LATER}` : ''}`;
}

function otherManagerNotice({ directory, manager, projectRoot }, old, install) {
  const { pnpm, resolutions } = readProjectManifest(projectRoot);
  const modules = path.join(directory, 'node_modules/.modules.yaml');
  const [, used] = /packageManager"?: "?pnpm@([\d.]+)/.exec(existsSync(modules) ? readFileSync(modules, 'utf8') : '') ?? [];
  // pnpm lee `overrides` de este archivo desde la 10.5.2, y solo de ahí desde la 11. Entre las dos, lo de package.json lo anula.
  const yaml = manager === 'pnpm' && !isOlder(used, '10.5.2') && !(isOlder(used, '11') && (resolutions || pnpm?.overrides));
  const lines = old.map(({ name, version }) => (yaml ? `\n  '${OPENSPEC}>${name}': ${version}`
    : ` "${OPENSPEC}${manager === 'pnpm' ? '>' : '/'}${name}": "${version}"`));
  return `OpenSpec usa ${list(old.map(({ found, name }) => `${name} ${found}`))}, con avisos de seguridad que PEOS no puede quitar cuando instala ${manager}. Agrega esto a ${
    yaml ? `pnpm-workspace.yaml, sin repetir \`overrides:\` si ya lo tienes:\noverrides:${lines.join('')}`
      : `package.json, sin repetir \`resolutions\` si ya lo tienes:\n"resolutions": {${lines.join()} }`}\ny ejecuta \`${install}\`.`;
}

/** Los archivos de las herramientas ya corregidos, o qué hacer si los lleva otro gestor. */
export async function secureTools({ from, identity, location, seedLock, targetRoot }) {
  const seed = JSON.parse(seedLock.toString('utf8')).packages;
  const installed = Object.entries(CORRECTED).map(([name, safe]) => (
    { found: installedVersion(location.directory, name), name, safe, version: seed[`node_modules/${name}`].version }));
  // Vale en la carpeta donde se ejecutó, como las demás. Sin versión pedida, solo dice cómo instalar.
  const install = inspectTools(location, null, from).command.replace(/^npm ci/, 'npm install');
  if (location.manager !== 'npm') {
    const old = installed.filter(({ found, safe }) => isOlder(found, safe));
    return { files: {}, identity, notices: old.length > 0 ? [otherManagerNotice(location, old, install)] : [], secured: [] };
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
