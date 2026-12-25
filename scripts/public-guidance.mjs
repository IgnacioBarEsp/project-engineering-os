import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';

// Bounded public entry surfaces, not immutable historical SDD records. Offline checks validate
// coherence and local reachability; release authenticity still requires the recorded GitHub check.
export const GUIDANCE_FILES = [
  'README.md', 'PRODUCT.md', 'docs/README.md', 'docs/USER_GUIDE.md', 'docs/CLI_GUIDE.md',
  'docs/PROJECT_STATUS.md', 'docs/REPOSITORY_MAP.md', 'docs/RELEASES.md',
  'docs/COMPATIBILITY.md', 'docs/ISOLATED_TOOLCHAIN.md', 'docs/TOOL_CATALOG.md',
  'docs/architecture/OWNERSHIP.md', 'docs/companion/DESKTOP.md',
  'docs/companion/INSTALLER.md', 'docs/companion/ARCHITECTURE.md',
  'docs/companion/GRAPH_TOOLS.md', 'docs/companion/EXPERIENCE.md',
  'docs/companion/ENVIRONMENT.md', 'docs/companion/SCREENSHOTS.md',
];

export function guidanceContractFailures(files, imageHash) {
  const failures = [];
  const readme = files['README.md'] ?? '';
  const status = files['docs/PROJECT_STATUS.md'] ?? '';
  const captures = files['docs/companion/SCREENSHOTS.md'] ?? '';
  const firstDownload = readme.indexOf('/releases/tag/companion-v');
  const firstCommand = readme.indexOf('```sh');
  if (firstDownload < 0 || firstCommand < 0 || firstDownload > firstCommand) failures.push('companion-first');
  for (const destination of ['docs/USER_GUIDE.md', 'docs/CLI_GUIDE.md', 'docs/REPOSITORY_MAP.md',
    'docs/PROJECT_STATUS.md', 'docs/companion/INSTALLER.md', 'docs/companion/SCREENSHOTS.md']) {
    const repositoryUrl = `https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/${destination}`;
    if (!readme.includes(`](${destination})`) && !readme.includes(`](${repositoryUrl})`)) {
      failures.push(`entry ${destination}`);
    }
  }
  const releaseTags = [...readme.matchAll(/\/releases\/tag\/(companion-v\d+\.\d+\.\d+)/g)].map(m => m[1]);
  if (new Set(releaseTags).size !== 1 || !status.includes(`/releases/tag/${releaseTags[0]})`)) failures.push('release identity');
  if (!/Revisión: \*\*\d{1,2} de [a-záéíóú]+ de \d{4}\*\*/.test(status) ||
    !/\*\*\d+\.\d+\.\d+ publicado\*\*/.test(status) || !status.includes('Núcleo CLI') ||
    !/\| Nueva landing \|[^\n]*página final y publicación pendientes \|/.test(status)) failures.push('delivery distinction');
  // El entorno declarado debe estar escrito. Que además sea cierto lo comprueba screenshot-provenance.mjs,
  // que exige que el motor y la forma de ejecutar de los registros aparezcan en esta misma página.
  if (!/\/tree\/[a-f0-9]{40}\)/.test(captures) || !captures.includes('ventana real de la aplicación') ||
    !captures.includes('No es una captura del instalador') || !captures.includes('Ejecución UTC')) failures.push('capture provenance');
  if (!/^[a-f0-9]{64}$/.test(imageHash ?? '') || !captures.includes(`\`${imageHash}\``)) failures.push('capture hash');
  if (!readme.includes('No es una captura del instalador')) failures.push('visible capture qualifier');
  return failures;
}

// `project-os` no es nuestro en npm: con `npx` y similares, si PEOS no está en la raíz, se ejecutaría el paquete de quien lo
// registre. Por eso esa forma falla en cualquier línea. A secas solo existe dentro de `npm run`; como en prosa también es
// un nombre, ahí cuenta como orden en un bloque de comandos o tras un verbo que la pide.
const RUNNER = /\b(?:npx|bunx|dlx|exec|install|add)\b/;
const SPLIT_ORDER = new RegExp(`(${RUNNER.source}(?: +-\\S+){0,5}) *\\r?\\n[ \\t>]*(?=project-os)`, 'g');
const REGISTRY_NAME = /[\s"'=]project-os(?![:/-]|\.\w)/;
const INLINE_ORDER = /\b(?:ejecut[a-zé]+|repite|usa|run|with)\s+(?:\S+\s+)?`project-os\s+[a-z][^`]*`/gi;

function unsafeCommands(markdown) {
  // Una orden partida, con `\`, con la comilla invertida de PowerShell o por el ajuste de línea, se lee como una sola.
  const text = markdown.replace(/(?:\\| `)\r?\n/g, ' ').replace(SPLIT_ORDER, '$1 ');
  const found = [];
  let fence = '', example = false, help = false, prose = '';
  for (const line of text.split('\n')) {
    const body = line.replace(/^(?:\s|>|[-*+]\s|\d+[.)]\s)*/, '').trimEnd();
    const [, mark, info] = /^(`{3,}|~{3,})([^`]*)$/.exec(body) ?? [];
    if (mark && !fence) {
      fence = mark; example = /^\s*(?:json|ya?ml|diff)/.test(info); help = false;
    } else if (mark?.startsWith(fence) && !info) fence = '';
    if (!fence) prose += `${line}\n`;
    help = body === 'Uso:' || (help && body !== '');
    const order = fence && !example && !help && !/^#|^project-os [a-z -]+: (?:PASS|FAIL)/.test(body) &&
      /(?<![./\\])project-os\s+[a-z]/.test(line);
    const fetched = line.split('`').some((part) => RUNNER.test(part) && REGISTRY_NAME.test(part.slice(part.search(RUNNER))));
    if (order || fetched) found.push(line);
  }
  return [...found, ...prose.match(INLINE_ORDER) ?? []].map((order) => order.trim().replace(/\s+/g, ' '));
}

export async function inspectPublicGuidance(root) {
  const files = {}, failures = [];
  for (const relative of GUIDANCE_FILES) {
    try { files[relative] = await readFile(path.join(root, relative), 'utf8'); }
    catch { failures.push(`missing ${relative}`); }
  }
  // Los cambios archivados y las specs son historia o contrato: nadie copia comandos de ahí.
  const tracked = spawnSync('git', ['ls-files', '-z', '*.md', ':!openspec'], { cwd: root, encoding: 'utf8' });
  const documents = tracked.stdout.split('\0').filter((relative) => relative && existsSync(path.join(root, relative)));
  if (documents.length === 0) failures.push('no tracked documents');
  for (const relative of documents) {
    for (const line of unsafeCommands(await readFile(path.join(root, relative), 'utf8'))) {
      failures.push(`bare command ${relative}: «${line}»; usa «node .project-constructor/project-os.mjs …»`);
    }
  }
  let imageHash;
  try { imageHash = createHash('sha256').update(await readFile(path.join(root, 'docs/assets/companion-current-home.png'))).digest('hex'); }
  catch { failures.push('missing companion capture'); }
  failures.push(...guidanceContractFailures(files, imageHash));
  for (const [relative, text] of Object.entries(files)) {
    for (const [, href] of text.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith('#')) continue;
      let decoded;
      try { decoded = decodeURIComponent(href.split('#')[0]); }
      catch { failures.push(`invalid link encoding ${relative}: ${href}`); continue; }
      const target = path.resolve(root, path.dirname(relative), decoded);
      const inside = path.relative(root, target);
      if (inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) { failures.push(`outside link ${relative}`); continue; }
      try { await access(target); } catch { failures.push(`link ${relative}: ${href}`); }
    }
  }
  return failures;
}
