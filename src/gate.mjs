import { existsSync } from 'node:fs';
import path from 'node:path';

import { ConstructorError } from './errors.mjs';
import {
  FULL_HISTORY, cannotCompare, changedFiles, commitLog, committedVersions, countLines, countText, findBase, isInside, listChanges, listFiles, looksBinary,
  openRepository, pendingFiles, readBlobs, readFiles, runCommand, splitNul,
} from './gate-git.mjs';
import { normalizeLf, sha256 } from './hash.mjs';
import { order } from './order.mjs';
import { BLOCKED_ADVICE } from '../blueprint/core/project-constructor/run.mjs';
import { argument, bare } from '../blueprint/core/project-constructor/toolchain.mjs';

// La regla: el código que ningún pedido declarado cubre debe caber en `lineas` y no tocar zona sensible.
// Todo se calcula del diff de git; nadie lo declara. docs/CLI_GUIDE.md dice lo que esto no puede ver.

const EXIT = Object.freeze({ PASA: 0, FALLA: 1, NO_EVALUADA: 2, FALTA_PERSONA: 3 }); // Para un bucle, solo 0 es «terminado».
const POLICY = '.project-os/gate.json';
const DEFAULT_POLICY = Object.freeze({ lineas: 80, minutos: 10, noSensible: [], rama: null, sensible: [] });
const CHANGES = 'openspec/changes/';
const ARCHIVE = `${CHANGES}archive/`;
const ARCHIVER = '.project-constructor/openspec.mjs';
const CLOSED = 'cierre: comprobado';
const MANIFEST = /(?:^|\/)package\.json$/;
const PROPOSAL = /^openspec\/changes\/(?!archive\/)([^/]+)\/proposal\.md$/;

const TEST = /(?:^|\/)(?:tests?|__tests__|e2e|fixtures?)\/|[._](?:test|spec)\.|(?:^|\/)test_[^/]*\.py$/i;
const CODE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|cs|php|swift|dart|exs?)$/i;
// Se enumera lo que NO es producto: una carpeta con nombre inesperado cuenta como código, no se escapa.
const NOT_CODE = [
  /\.(?:png|jpe?g|gif|webp|avif|heic|ico|svg|woff2?|ttf|otf|eot|mp3|m4a|wav|ogg|mp4|webm|mov|pdf|glb|gltf)$/i,
  /^(?:openspec|docs)\/|\.(?:md|mdx|txt)$/i,
];
const NOT_PRODUCT = [
  ...NOT_CODE,
  TEST,
  /^\.(?:project-os|project-constructor|claude|cursor|codex|opencode|agents)\/|^(?:\.mcp|opencode)\.json$/,
  /^\.github\/(?!workflows\/|actions\/)/,
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum)$|\.(?:lock|snap)$/i,
  /(?:^|\/)(?:package\.json|LICENSE|NOTICE|CODEOWNERS|\.(?:git|prettier)ignore|\.gitattributes|\.editorconfig|\.nvmrc)$/,
  /^\.yarn\/releases\/|(?:^|\/)\.pnp\.[\w.]+$|(?:^|\/)(?:next-env\.d|worker-configuration\.d|routeTree\.gen)\.ts$/,
];
const PRESENTATION = /\.(?:tsx|jsx|vue|svelte|astro|html)$/i;
const NEVER_SENSITIVE = /\.(?:css|s[ac]ss|less|styl)$|(?:^|\/)(?:(?:locales|i18n)\/|messages\/.*\.(?:json|ya?ml|po)$)/i;
// Se buscan como palabras sueltas de la ruta: `AuthForm.tsx` y `lib/auth.ts` sí, `author.ts` no.
const SENSITIVE = [
  ['los datos que guarda tu web', /\b(?:db|databases?|migrations?|migracion(?:es)?|prisma|drizzle|supabase|firestore|sql)\b|\brules$/],
  ['cómo entra la gente a tu web', /\b(?:o?auth|authentication|authorization|autenticacion|autorizacion|log ?in|sign ?(?:in|up)|passwords?|contrasenas?|sessions?|sesion(?:es)?|middleware|permissions?|permisos?|roles?|rol|rls|jwt)\b/],
  ['el dinero que pasa por tu web', /\b(?:payments?|billing|checkout|stripe|paypal|pagos?|cobros?|mercadopago|web ?pay|transbank|facturas?|invoices?|suscripcion(?:es)?|subscriptions?|reembolsos?|refunds?)\b/],
];
const OWN_ZONE = 'algo que marcaste como sensible';
const CONTROL = [
  /^\.github\/(?:workflows|actions)\/|^\.(?:githooks|husky)\/|^\.(?:agents|codex|cursor)\/hooks\.json$/,
  /^\.claude\/(?:settings(?:\.local)?\.json$|hooks\/)/,
  /^\.project-os\/(?:gate|profiles)\.json$|^\.project-constructor\/state\.json$/,
];

const fail = (codigo, texto, accion, archivo = null) => ({ accion, archivo, arregla: 'agente', codigo, texto });
const ask = (codigo, texto, accion, archivo = null) => ({ accion, archivo, arregla: 'persona', codigo, texto });
const warn = (codigo, texto, archivo = null) => ({ archivo, codigo, texto });
// Junto a una orden, un nombre con comillas invertidas parecería otra.
const shown = (name) => name.replaceAll('`', '');
const list = (names, limit = 6) => names.slice(0, limit).join(', ') + (names.length > limit ? ` y ${names.length - limit} más` : '');
const when = (condition, ...items) => (condition ? items : []);

export const isProduct = (file) => !NOT_PRODUCT.some((pattern) => pattern.test(file));
const isTest = (file) => TEST.test(file) && CODE.test(file);
const isCode = (file) => CODE.test(file) || PRESENTATION.test(file);

export function sensitiveZone(file, { noSensible, sensible } = DEFAULT_POLICY) {
  const listed = (patterns) => patterns.some((pattern) => matchesScope(pattern, file));
  if (listed(sensible)) return OWN_ZONE;
  if (!isProduct(file) || NEVER_SENSITIVE.test(file) || listed(noSensible)) return null;
  if (/(?:^|\/)\.env(?:\.|$)(?!(?:.*\.)?(?:example|sample|template)$)/.test(file)) return 'las claves de tu web';
  const words = file.normalize('NFD').replace(/\p{M}/gu, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  return SENSITIVE.find(([, pattern]) => pattern.test(words))?.[0] ?? null;
}

// Un archivo que se movió sigue siendo de la zona de la que salió.
const zoneOf = ({ file, previous }, policy) => sensitiveZone(file, policy) ?? (previous && sensitiveZone(previous, policy));

// Sin expresiones regulares: el patrón lo escribe el PR y no debe poder colgar la CI. `reach[i]`: cubre los primeros `i`.
function matchWildcard(pattern, text, star, equal) {
  let reach = [true, ...text.map(() => false)];
  for (const item of pattern) {
    const first = reach.indexOf(true);
    if (first < 0) return false;
    reach = reach.map((_, index) => (item === star ? index >= first : index > 0 && reach[index - 1] && equal(item, text[index - 1])));
  }
  return reach.at(-1);
}

const matchSegment = (pattern, segment) => matchWildcard([...pattern], [...segment], '*', (left, right) => left === right);
export const normalizeScope = (raw) => raw.trim().replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '').replace(/\/+$/, '').normalize('NFC');

// `src/cart`, `src/cart/` y `src/cart/**` cubren lo mismo: la carpeta y todo lo que hay debajo.
export function matchesScope(scope, file) {
  const pattern = normalizeScope(scope).split('/');
  const target = file.normalize('NFC').split('/');
  return matchWildcard(pattern, target, '**', matchSegment)
    || (!pattern.at(-1).includes('*') && matchWildcard([...pattern, '**'], target, '**', matchSegment));
}

// `**`, `*/x` o `.` no nombran ninguna carpeta: no valen como alcance.
export function namesNoFolder(scope) {
  const [first, ...rest] = normalizeScope(scope).split('/');
  return ['', '.'].includes(first) || first.startsWith('*') || (first.includes('*') && rest.length > 0);
}

// Un comentario o un bloque de código sin cerrar llega hasta el final, como en Markdown.
const visibleMarkdown = (text) => text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
  .replace(/<!--[\s\S]*?(?:-->|$(?![\s\S]))/g, '').replace(/^(```|~~~)[\s\S]*?(?:^\1.*$|$(?![\s\S]))/gm, '');

// Un título más hondo es parte de la sección; uno de la misma altura la cierra, salvo un «## No tocar» junto a «## Alcance».
function section(markdown, title) {
  let depth = 0;
  const height = title === 'alcance' && markdown.match(/^(#+)[ \t]+\**alcances?(?!\p{L})/imu)?.[1].length;
  return markdown.split('\n').filter((line) => {
    const [, marks, name] = line.match(/^(#+)\s+\**(\p{L}*)/u) ?? [];
    const known = /^(?:pedido|alcance)s?$/i.test(name);
    if (known ? name.toLowerCase().startsWith(title) : marks && marks.length === height && ORDER.test(line)) depth = Math.min(depth || marks.length, marks.length);
    else if (known || marks?.length <= depth) depth = 0;
    return depth > 0 && !(known && title === 'pedido');
  });
}

// Un pedido empieza por P1, con o sin viñeta, o a mitad de línea tras otro. Lo que está más adentro es su continuación.
function parseRequests(lines) {
  const [found, unread] = [[], []];
  for (const line of lines.filter((text) => text.trim() !== '').flatMap((text) => text.split(/(?=\*{0,2}P\d+\*{0,2}\s?[:(])(?<=[;,»]\s?|\D\.\s?)/))) {
    const [, { length: indent }, body] = line.match(/^(\s*)(?:(?:[-*+>]|\d+[.)]|\[[ xX]\])\s+)*(.*)$/);
    const text = body.replace(/\*\*|~~/g, '').trim();
    if (/^P\d+\b/.test(text)) found.push({ indent, text });
    else if (indent > (found.at(-1)?.indent ?? Infinity)) found.at(-1).text += ` ${text}`;
    else unread.push(line.trim());
  }
  const requests = found.map(({ text }) => {
    const [, id, rest] = text.match(/^(P\d+)(.*)$/);
    // El motivo se busca fuera de las palabras de la persona, que van entre comillas.
    const [note, reason] = rest.replace(/«[^«»]*»|"[^"]*"/g, '').match(/\(?descartado:([^()]*)\)?/i) ?? ['', ''];
    const words = rest.replace(note, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
    return { dropped: reason.trim() || null, id, text, words };
  });
  return { requests, unread };
}

// En «## Alcance» van rutas. Prohíbe solo una línea que empieza por la orden, o un título que es la orden. Lo que niega o
// exceptúa de otra forma queda en duda y se avisa: adivinarlo dejaría pasar en silencio lo que la persona prohibió.
const ORDER = /^(?:[^\p{L}\p{N}~]|\d+[.)]\s|\[x\])*(?:alcances?[^\p{L}\p{N}]+)?(?:no\s+(?:tocar|se\s+tocan?)|(?:rutas\s+)?prohibid[oa]s?|fuera(?:\s+del?\s+alcance)?|do\s+not\s+touch|don['’]t\s+touch|forbidden(?:\s+paths)?|out\s+of\s+scope)[^\p{L}\p{N}]*$/iu;
// Sin tildes: así valen «evítalo» y «jamas».
const WORDS = 'no|ni|sin|nunca|jamas|tampoco|nadie|nada(?! mas)|(?<!al )menos|a?fuera|aparte|salvo|salvando|quitando|siguen?[ \0]+iguale?s?|quedan?[ \0]+iguale?s?|todo[ \0]+igual|tal cual|ojo(?= con)|ojo(?=[:,])|cuidado(?= con)|cuidado(?=[:,])|solo lectura|solo de lectura|lectura(?=:)|solo leer|como estan?|not|never|nothing|none|cannot|dont|without|unless|but|out|off|avoid|leave|keep|skip|as is|read[- ]?only|stay away|non[- ]goals?|apart from';
const STEMS = 'excep|prohib|exclu(?!siv)|evit|intoca|intact|respet|conserv|preserv|proteg|congel|bloquead|bloquear|vetad|restring|inalterad|manten|mantien|ignor|omit|salta|dej|ningun|forbid|disallow|untouched|unchanged|blocked|locked|restricted|frozen|protect';
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '');
const DOUBT = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${WORDS})(?![\\p{L}\\p{N}])|${STEMS})|n['’]t|~~|!\0|[🚫⛔❌✗✘✖🔒🛑🙅⚠]`, 'iu');
const JOINED = /^[ \t,*_`'"“”‘’«»)\]/+&-]*(?:(?:y|e|ni|o|u|and|or|nor)[\s*_`'"“‘«[]+)?$/iu; // Entre dos rutas de la misma lista.
const SPEAKS = /^(?:[^\p{L}\p{N}.,;(—–]*(?!(?:y|e|ni|o|u|and|or|nor)\s)[\p{L}\p{N}]|\P{L}*(?:sí|yes)(?!\p{L}))/iu; // Habla de la última: «`src/a` sí».

// Una ruta va entre comillas invertidas o se reconoce por su barra o su extensión. `gaps` es lo que hay entre ellas, con lo
// que niega pegado a sus bordes: «!src/a», «src/a(no tocar)», «Excluido/intocable: `src/a`».
function splitPaths(text) {
  const clean = (word) => word.replace(/(?<!\.)\.+$/, '').replace(/^\*\*(?=\w)|(?<=[^\\/*])\*\*$/g, '').replace(/\*{3,}/g, '**')
    .replace(/^\(([^()]*)\)?$|^([^()]*)\)$/, '$1$2');
  const isPath = (word) => /[\\/]\S|\S[\\/]|\.[a-z]\w*$/i.test(word);
  const paths = [];
  const gaps = text.replace(/`([^`]+)`|[^\s`,;:«»"'“”‘’¡!…]+/g, (token, quoted, offset) => {
    const [, lead, core, tail] = (quoted ?? token).match(/^((?:[^\\/]*\s)?[^\p{L}\p{N}./\\*]*)(.*?)((?:(?<=[^\\/])[(—–][^\\/.(—–]*|~~)?)$/su);
    const glued = isPath(core) && DOUBT.test(plain(`${lead}\0${tail}`));
    const path = glued ? core.trim() : quoted ?? clean(token);
    if (quoted === undefined && !isPath(path)) return token;
    const after = text.slice(offset + token.length, offset + token.length + 80);
    if (quoted === undefined && /^:[\s*_]*(?:`|\S*[\\/])/.test(after) && DOUBT.test(plain(`${token.split('/')[0]}:`))) return token.replaceAll('/', ': ');
    paths.push(path);
    return `${glued ? lead : ''}\0${glued ? tail : ''}${token.endsWith('.') ? '.' : ''}`;
  }).split('\0');
  return { gaps, limits: paths.length > 0 && ORDER.test(gaps[0]), paths };
}

// Una viñeta se lee entera con lo que cuelga de ella, salvo la hija que empieza por la orden y trae su ruta. Una línea
// partida va con su continuación, que conserva el salto. Un encabezado termina en su línea.
const scopeBlocks = (lines) => lines.join('\n').replace(/^#.*\n/gm, '$&\n').replace(/^([ \t]*)(?:[-*+•]|\d+[.)])\s.*(?:\s*\n\1[ \t]+\S.*)*/gm, (item) => {
  const own = [];
  const rest = item.replace(/\n([ \t]*)(?:[-*+•]|\d+[.)])\s.*(?:\s*\n\1[ \t]+\S.*)*/g, (child) => (splitPaths(child).limits ? own.push(child) && '' : child));
  return [rest, ...own].map((text) => text.replace(/\s+/g, ' ')).join('\n');
})
  .split(/\n(?=[ \t]*(?:$|(?:#{1,6}|[-*+•]|\d+[.)])\s)|[^\n`/]*:[ \t*_]*$)/m).map((text) => text.trim()).filter(Boolean);

function parseScope(lines) {
  const [doubtful, forbidden, scope, unreadScope] = [[], [], [], []];
  let title = { level: 0, state: 'scope' };
  for (const text of scopeBlocks(lines)) {
    const { gaps, paths } = splitPaths(text);
    const [named, said, titled] = [paths.length > 0, plain(gaps.join('\0')), /:[\s*_]*$/.test(text)];
    const main = /^#+\s+\**alcances?(?!\p{L})/iu.test(text); // El de la sección empieza de cero.
    const level = text.match(/^#+(?=\s)/)?.[0].length ?? (/^(?:[-*+•]|\d+[.)])\s/.test(text) ? 8 : 7); // Encabezado, viñeta o párrafo.
    // «Este cambio no toca los precios.» es una frase, no un título.
    const own = ORDER.test(gaps[0]) ? 'forbidden' : DOUBT.test(said) && (named || level !== 7 || !text.endsWith('.')) ? 'doubt' : 'scope';
    const line = (title.state === 'scope' ? text : `${title.line} › ${text}`).slice(0, 200);
    if (named) {
      // Bajo «No tocar» también se escribe lo que sí se toca, o un párrafo que ya no es de la lista.
      const vague = title.state === 'forbidden' && ((level === 7 && title.used) || /(?<!\p{L})(?:si|solo|yes|only)(?!\p{L})|✅/iu.test(said));
      const state = own !== 'scope' ? own : vague ? 'doubt' : title.state;
      let count = state === 'forbidden' ? 1 : 0;
      while (count > 0 && count < paths.length && JOINED.test(gaps[count]) && !SPEAKS.test(gaps[count + 1])) count += 1;
      for (const path of state === 'scope' ? paths : []) scope.push(path);
      for (const path of paths.slice(0, count)) forbidden.push({ line, path: path.replace(/(?<=[\\/])\*$/, '**') });
      if (state !== 'scope' && count < paths.length) doubtful.push({ line, paths: paths.slice(count), title: own === 'scope' && !vague && title.line });
      title.used = true;
    } else if (own !== 'forbidden' && !(own === 'scope' && (main || (title.state === 'forbidden' && /fuera|out\s+of/i.test(title.line))))) unreadScope.push(text);
    // Un título vale hasta el siguiente. Si no se ve qué lista abre o cierra, lo que sigue queda en duda.
    if (named ? (titled && own !== 'scope') || (level === 8 && text.includes('\n')) : titled || level < 8 || own === 'forbidden') {
      const closes = main || title.state === 'scope' || ((titled || level < 7) && title.used && level <= title.level);
      const state = own === 'forbidden' && !named && level < 8 ? own : own === 'scope' && closes ? own : 'doubt';
      title = { level: closes ? level : title.level, line, state, used: named };
    }
  }
  return { doubtful, forbidden, scope, unreadScope };
}

export function parseProposal(text) {
  const markdown = visibleMarkdown(text);
  return { ...parseRequests(section(markdown, 'pedido')), ...parseScope(section(markdown, 'alcance')) };
}

// Las casillas de tasks.md, como las escriba el agente: «- [ ]», «1. []», «[ ]». Con texto y ninguna casilla que se
// entienda no se sabe si está terminado. En un comentario, una sin marcar cuenta y una marcada no.
const BLANK = '[^\\S\\r\\n\\u2028\\u2029]*';
const TASK = new RegExp(`^${BLANK}(?:(?:[-*+]|\\d+[.)])${BLANK})?\\[(?:${BLANK}|([xX]))\\](?!\\()${BLANK}(.*)$`, 'gm');
export function readTasks(text) {
  const pendientes = [...(text ?? '').matchAll(TASK)].filter(([, done]) => !done).map(([, , task]) => task);
  return { ilegible: Boolean(text?.trim()) && pendientes.length === 0 && visibleMarkdown(text).search(TASK) < 0, pendientes };
}

function parseProof(text) {
  const [, file, title] = text.match(/^`([^`]+)`\s*::\s*(\S.*)$/) ?? [];
  if (file) return { file: normalizeScope(file), title: title.trim().replace(/^[`'"«](.+)[`'"»]$/, '$1') };
  const manual = text.match(/^manual:\s*(\S.*)$/i)?.[1];
  return manual ? { manual } : { invalid: text };
}

export function parseScenarios(text = '') {
  const parts = visibleMarkdown(text).split(/^(?=## )/m);
  const removed = parts.filter((part) => /^## REMOVED/i.test(part));
  // Quitar una función no deja escenario: responde a un pedido el requisito retirado que lo nombra, y se mira a mano.
  const retired = removed.flatMap((part) => part.split(/^### Requirement:/m).slice(1)).map((body) => ({
    body, proofs: [{ manual: 'que ya no esté' }], requests: body.match(/\bP\d+\b/g) ?? [], retired: true, title: `se quita ${body.split('\n')[0].trim()}`,
  })).filter(({ requests }) => requests.length > 0);
  const kept = parts.filter((part) => !removed.includes(part)).join('');
  return retired.concat(kept.split(/^#### Scenario:/m).slice(1).map((block) => {
    const [body] = block.split(/^#{1,4}\s/m);
    const [title, ...lines] = body.split('\n');
    const proofs = lines.flatMap((line) => line.match(/^\s*[-*+]\s+\*\*PRUEBA\*\*:?\s*(.+)$/)?.[1] ?? []);
    return {
      body: body.replace(/\s+/g, ' ').trim(),
      proofs: proofs.map((proof) => parseProof(proof.trim())),
      requests: [...title.matchAll(/\((P\d+(?:\s*[,y]\s*P\d+)*)\)/g)].flatMap((match) => match[1].match(/P\d+/g)),
      title: title.trim(),
    };
  }));
}

const isNote = (file) => file.startsWith(CHANGES) && /\/(?:proposal|spec)\.md$/.test(file);
const publishedAs = (file) => file.replace(/^.*?(?=\/specs\/)/, 'openspec');
const openFiles = (repository, mode) => (mode === 'base' ? splitNul(repository.git(['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', CHANGES])) : listFiles(repository, mode).tracked)
  .filter((file) => !file.startsWith(ARCHIVE));

// Los cambios abiertos y los que se archivan aquí: ampliar uno archivado antes no declara nada.
function readChanges(repository, mode, branch, base) {
  const arrived = branch.filter(({ previous, status }) => 'AR'.includes(status) && !previous?.startsWith(ARCHIVE)).map(({ file }) => file);
  const contents = readFiles(repository, mode, [...openFiles(repository, mode), ...arrived].filter(isNote));
  const files = [...contents.keys()].sort();
  // OpenSpec obliga a copiar enteros los requisitos que se modifican: un escenario igual al publicado no es de este cambio.
  const old = readBlobs(repository, base, files.map(publishedAs)); // De una propuesta, la versión de la rama principal.
  return files.filter((file) => file.endsWith('/proposal.md')).map((proposal) => {
    const folder = proposal.slice(0, -'proposal.md'.length);
    return {
      folder,
      id: folder.split('/').at(-2).replace(/^\d{4}-\d{2}-\d{2}-/, ''),
      former: parseProposal(old.get(proposal) ?? '').scope,
      proposal,
      ...parseProposal(contents.get(proposal)),
      scenarios: files.filter((file) => file.startsWith(`${folder}specs/`)).flatMap((file) => {
        const copied = parseScenarios(old.get(publishedAs(file))).map(({ body }) => body);
        return parseScenarios(contents.get(file)).filter(({ body }) => !copied.includes(body)).map((scenario) => ({ ...scenario, file }));
      }),
    };
  });
}

// Un archivo o una carpeta de dos niveles o más: `src` o `**` apagarían casi toda la protección.
const isNarrow = (item) => {
  const place = typeof item === 'string' ? normalizeScope(item).replace(/\/\*\*$/, '') : '*';
  return !place.includes('*') && /\/|\.\w+$/.test(place);
};
const VALID = {
  lineas: (value) => Number.isSafeInteger(value) && value >= 0,
  minutos: (value) => typeof value === 'number' && value > 0 && value <= 1440,
  noSensible: (value) => Array.isArray(value) && value.every(isNarrow),
  rama: (value) => value === null || /^[^\s~^:]+$/.test(value),
  schemaVersion: () => true,
  sensible: (value) => Array.isArray(value) && value.every((item) => typeof item === 'string' && normalizeScope(item) !== ''),
};

export function readPolicy(text = '{}') {
  try {
    const policy = { ...DEFAULT_POLICY, ...JSON.parse(text) };
    const wrong = Object.keys(policy).filter((key) => !VALID[key]?.(policy[key]));
    const wide = wrong.includes('noSensible') ? `: no vale ${JSON.stringify(Array.isArray(policy.noSensible) ? policy.noSensible.filter((item) => !isNarrow(item)) : policy.noSensible)}. Es una lista de archivos o de carpetas de dos niveles o más, como ["src/ui"], sin asteriscos` : '';
    return wrong.length > 0 ? { invalid: `revisa «${wrong.join('», «')}»${wide}`, policy: DEFAULT_POLICY } : { policy };
  } catch (error) {
    return { invalid: error.message, policy: DEFAULT_POLICY };
  }
}

const covers = (change, file) => change.scope.some((scope) => !namesNoFolder(scope) && matchesScope(scope, file));
// Para cubrir hace falta algo pedido y un escenario con título: un alcance solo no dice qué se hace ni cómo se comprueba.
const isComplete = ({ requests, scenarios }) => requests.some(({ dropped, words }) => !dropped && words !== '')
  && scenarios.some(({ title }) => /\p{L}/u.test(title.replace(/\(P\d[^)]*\)/g, '')));

// `uncovered` es lo que ningún cambio cubre; `hint` dice por qué un cambio que nombra esas rutas no las cubre.
function reviewCoverage(uncovered, { declared, hint, moved, policy, since, size, sizes, unclear }) {
  const product = uncovered.filter(({ file }) => isProduct(file));
  const [names, lines] = [product.map(({ file }) => file), size(product)];
  const findings = [
    ...when(lines > policy.lineas, fail(
      'GATE_UNCOVERED',
      `${since} ${lines} líneas que no están anotadas en ningún pedido (máximo ${policy.lineas}): ${list(names)}.`,
      unclear(names, `dile al agente: «separa lo que yo pedí de lo que no; quita lo segundo y anota lo primero en ${CHANGES}».${hint(names)}`) + `${moved ? ' Si solo moviste archivos, haz `git add -A` y repite.' : ''}`,
      names[0],
    )),
    ...when(lines <= policy.lineas && lines > 0 && declared, warn('GATE_OUTSIDE_CHANGE', `Fuera del cambio, dentro del límite: ${list(names)}.`, names[0])),
    ...product.filter(({ repository }) => repository).map(({ file }) => (
      fail('GATE_REPOSITORY', `${file} es otro repositorio y su código no se puede medir aquí.`, 'añade su ruta a «## Alcance» de un cambio, o ignóralo en .gitignore.', file)
    )),
  ];
  const named = (file, zone) => (zone === OWN_ZONE || !sensitiveZone(file, policy) ? '' : ` Si solo es el nombre, ${SENSITIVE.slice(1).some(([name]) => name === zone)
    ? `dilo tú en ${POLICY}: "noSensible": ["${file}"]. Vale cuando está en la rama principal.` : 'pregunta a la persona.'}`); // Los datos y las claves, no.
  for (const entry of uncovered) {
    const { file } = entry;
    const zone = zoneOf(entry, policy);
    // Mover o reindentar no cambia nada (un binario sí está en `sizes`, con 0). En una pantalla, un retoque pequeño suele
    // ser un color o un texto; en lógica, una línea ya importa.
    const same = !sizes.has(file);
    const small = same || (zone !== OWN_ZONE && PRESENTATION.test(file) && size([entry]) <= 10);
    findings.push(...when(zone, small
      ? warn('GATE_SENSITIVE', `${file} tiene que ver con ${zone}. ${same ? 'No cambió ninguna línea' : 'Son pocas líneas'} y lo dejo pasar.`, file)
      : fail('GATE_SENSITIVE', `${file} tiene que ver con ${zone}.`, unclear([file], `pide al agente que anote qué cambia y cómo se comprueba, en un cambio de ${CHANGES} con esa ruta en «## Alcance».${hint([file])}${named(file, zone)}`), file)));
  }
  return findings;
}

// Que `outer` cubra todo lo que cubre `inner`: `src/a/*` no cubre `src/a/**`, que baja más de una carpeta.
const contains = (outer, inner) => matchesScope(outer, normalizeScope(inner).replaceAll('**', '\0/\0'));

// Una ruta prohibida que no existe, o que Git ignora, no la vigila nadie, y la persona cree que sí.
function reviewBlind(repository, mode, { forbidden, id, proposal }, names) {
  const present = forbidden.length > 0 ? [...names, ...listFiles(repository, mode).tracked] : [];
  const lost = [...new Set(forbidden.map(({ path }) => normalizeScope(path)))].filter((path) => !present.some((name) => matchesScope(path, name)));
  const ignored = lost.length > 0 ? splitNul(repository.git(['check-ignore', '-z', '--stdin'], { allowed: [0, 1, 128], input: lost.join('\0') })) : [];
  return lost.map((path) => warn('GATE_SCOPE_IGNORED', `${id}: prohíbes ${path}, pero ${ignored.includes(path) ? 'Git lo ignora y no puedo vigilarlo' : 'ningún archivo coincide: revisa la ruta y sus mayúsculas'}.`, proposal));
}

// Cómo aclarar una duda. Decide la persona: borrar la frase a ciegas abre lo que ella cerró.
export const clearUp = ({ line, title }) => `${title ? `La duda viene del título «${title}»: quita ese título o usa ### No tocar.`
  : `La línea: ${line}. Si no se puede tocar, escribe \`- No tocar: ruta\`. Si se puede, quita la frase que niega.`} Si no lo sabes, pregunta a la persona.`;
const reviewScope = ({ doubtful, id, proposal, scope, unreadScope }) => [
  ...when(scope.length === 0, `${id}: no veo ninguna ruta en «## Alcance», así que no cubre nada.`),
  ...doubtful.map((item) => `${id}: no sé si permites o prohíbes ${list(item.paths)}. ${clearUp(item)}`),
  ...scope.filter(namesNoFolder).map((item) => `${id}: el alcance «${item}» no nombra una carpeta y no cuenta.`),
  ...unreadScope.map((line) => `${id}: esta línea de «## Alcance» no cuenta, porque no le veo una ruta: ${line}`),
].map((text) => warn('GATE_SCOPE_IGNORED', text, proposal));

// Las rutas de un alcance que caen dentro de otra. En un empate no la abren, salvo que se pida.
const inside = (scope, path, same = false) => scope.filter((item) => contains(path, item) && (same || !contains(item, path)));

const bans = ({ scope }, path, name) => matchesScope(path, name) && !covers({ scope: inside(scope, path) }, name);

// Qué archivos se tocaron con su prohibición ya escrita: en el commit que la trae o en uno posterior. Lo de antes y lo que llega
// de otra rama no cuentan. Quitarla para tocar y volver a ponerla, sí.
function touchedAfterBan(repository, from, to, proposals) {
  const log = commitLog(repository, from, to);
  const trees = new Set(log.flatMap(({ commit, parents }) => [commit, ...parents]));
  const texts = readBlobs(repository, null, [...trees].flatMap((tree) => proposals.map((file) => `${tree}:${file}`)));
  const rules = Map.groupBy([...texts].map(([name, text]) => ({ ...parseProposal(text), tree: name.split(':')[0] })), ({ tree }) => tree);
  return (name) => {
    const written = new Set([...trees].filter((tree) => rules.get(tree)?.some((change) => change.forbidden.some(({ path }) => bans(change, path, name)))));
    return log.some(({ commit, files, parents }) => {
      if (parents.some((parent) => written.has(parent))) written.add(commit);
      return written.has(commit) && files.includes(name);
    });
  };
}

// Lo que un cambio abierto prohíbe, lo actualice o no este trabajo: o se devuelve, o la persona acepta y la ruta se suma al alcance.
// Si otro cambio ya la pedía en la rama principal, se dice y no frena; uno que nace aquí no la abre. El de otro trabajo (`elsewhere`)
// se amplía en la rama principal: tocarlo aquí obligaría a cerrarlo.
function reviewForbidden(change, covering, names, elsewhere) {
  return change.forbidden.flatMap(({ line, path }) => {
    const asked = covering.filter((other) => other !== change).flatMap(({ former }) => inside(former, path, true));
    const touched = names.filter((name) => bans(change, path, name));
    const open = touched.filter((name) => !contains(name, path));
    const item = ask('GATE_FORBIDDEN', `«${change.id}» dice que esto no se toca, y cambió: ${list(touched)}. La línea: ${line}`,
      `¿lo pediste tú? Si no, pide que lo devuelvan. Si sí, pide que en «## Alcance» de ${change.proposal}${elsewhere ? ', en la rama principal,' : ''} ${open.length > 0 ? `dejen esa línea y sumen: ${list(open.map((name) => `- \`${name}\``))}` : 'quiten esa línea'}.`, touched[0]);
    return when(touched.length > 0, touched.every((name) => covers({ scope: asked }, name)) ? forThePerson(item) : item);
  });
}

// El trozo del archivo que corresponde a esa prueba: desde su título hasta la siguiente.
const testSource = (text, title) => {
  const start = [`'${title}'`, `"${title}"`, `\`${title}\``, ` ${title}(`].map((name) => text.indexOf(name)).find((index) => index >= 0);
  return start === undefined ? null : text.slice(start).split(/\n\s*(?:[xf]?(?:it|test|describe)\b|def |func |@)/)[0].trim();
};

function reviewProof({ invalid, file, manual, title }, tests, spec, prefix) {
  if (manual) return warn('GATE_MANUAL', `SIN PROBAR POR MÁQUINA: ${prefix}: ${manual}.`, spec);
  if (invalid) return fail('GATE_CLOSURE', `${prefix} tiene una PRUEBA mal escrita (${invalid}).`, 'usa - **PRUEBA** `archivo` :: título, o - **PRUEBA** manual: qué.', spec);
  const cited = `(${file} :: ${title})`;
  if (!isTest(file)) return fail('GATE_CLOSURE', `${prefix} no cita un archivo de pruebas ${cited}.`, 'cita la prueba que lo comprueba.', spec);
  const { before = '', now } = tests(file);
  const { checked, names, off } = testShape(now);
  if (off.includes(title) && !names.includes(title)) return fail('GATE_TEST_DISABLED', `${prefix} cita una prueba desactivada ${cited}.`, 'quita .skip, .todo o el .only de otra prueba, y haz que pase.', file);
  if (!names.includes(title)) return fail('GATE_CLOSURE', `${prefix} cita una prueba que no existe ${cited}.`, 'escribe la prueba, o copia su título exacto.', spec);
  const source = testSource(now, title);
  return [
    ...when(source && before.includes(source), warn('GATE_TEST_EXISTING', `PARA LA PERSONA: ${prefix} cita una prueba que ya existía y no cambió ${cited}. ¿De verdad comprueba lo que pediste?`, file)),
    ...when(!checked.includes(title), warn('GATE_TEST_EMPTY', `PARA LA PERSONA: ${prefix} cita una prueba en la que no veo ninguna comprobación ${cited}. Puede estar vacía.`, file)),
  ];
}

function reviewClosure({ id: change, proposal, requests, scenarios, unread }, tests) {
  const problem = (message, action, file = proposal) => fail('GATE_CLOSURE', `${change}: ${message}.`, action, file);
  return [
    ...when(requests.length + unread.length === 0, problem('falta «## Pedido»', 'escribe lo que pidió la persona, con sus palabras: - P1: «…».')),
    ...unread.map((line) => problem(`«${line}» no tiene número en «## Pedido»`, 'empieza cada cosa pedida con P1:, P2:… y sangra lo que la continúe.')),
    ...requests.flatMap(({ dropped, id, words }, index) => {
      if (requests.findIndex((request) => request.id === id) < index) return problem(`${id} está repetido`, 'usa un número distinto para cada cosa pedida.');
      if (words === '') return problem(`${id} está vacío`, 'copia lo que pidió la persona.');
      const answered = dropped || scenarios.some((scenario) => scenario.requests.includes(id));
      return when(!answered, problem(`${id} no tiene ningún escenario`, `escribe uno cuyo título termine en (${id}), o márcalo (descartado: motivo). Si solo quitas algo, nombra ${id} bajo el requisito de «## REMOVED Requirements».`));
    }),
    ...scenarios.flatMap(({ file, proofs, title }) => [
      ...when(proofs.length === 0, problem(`«${title}» no tiene prueba`, 'añade - **PRUEBA** `archivo` :: título, o - **PRUEBA** manual: qué.', file)),
      ...proofs.flatMap((proof) => reviewProof(proof, tests, file, `${change}: «${title}»`)),
    ]),
  ];
}

const CONFIRM = 'Si sí, haz el commit y únelo tú a la rama principal; si no, pide que lo devuelvan.';

// Lo que pidió la persona no se borra ni se reescribe sin ella.
function reviewRequests(change, before, after, file) {
  return [
    ...before.filter(({ id }) => !after.some((request) => request.id === id)).map(({ id, text }) => (
      ask('GATE_REQUEST_LOST', `Desapareció un pedido de «${change}»: ${text}.`, `pide que devuelvan ${id}. Si ya no lo quieres, que lo marquen (descartado: motivo).`, file)
    )),
    ...after.flatMap(({ dropped, id, text, words }) => {
      const old = before.find((request) => request.id === id);
      if (old && old.words !== words) return [ask('GATE_REQUEST_CHANGED', `Cambió un pedido de «${change}»: decía ${old.text} y ahora dice ${text}.`, `¿lo cambiaste tú? ${CONFIRM}`, file)];
      return when(dropped && !old?.dropped, ask('GATE_REQUEST_DROPPED', `${change}: ${id} descartado: ${dropped}.`, `¿estás de acuerdo? ${CONFIRM}`, file));
    }),
  ];
}

// Tampoco se quita ni se afloja un límite suyo. Decirlo con otras palabras o ampliarlo no lo cambia.
function reviewLimits(id, past, change, file) {
  const before = new Map(past.flatMap((proposal) => proposal.forbidden.map((item) => [item.path, { ...item, open: inside(proposal.scope, item.path) }])).reverse());
  // Una duda que se vuelve permiso no deja otro rastro.
  const closed = change ? [...change.forbidden.map(({ path }) => path), ...change.doubtful.flatMap(({ paths }) => paths)] : [];
  const opens = (path) => change?.scope.some((item) => contains(item, path) || contains(path, item)) && !closed.some((item) => contains(item, path));
  const doubts = new Map(past.flatMap(({ doubtful }) => doubtful.map(({ line, paths }) => [line, paths])));
  return [...[...doubts].map(([line, paths]) => [line, paths.filter(opens)]).filter(([, paths]) => paths.length > 0).map(([line, paths]) => warn('GATE_FORBIDDEN_LOST', `PARA LA PERSONA: «${id}» ahora permite ${list(paths)}. Antes decía: ${line}`, file)), ...[...before.values()].flatMap(({ line, open, path }) => {
    const kept = change?.forbidden.some((item) => contains(item.path, path));
    const added = kept ? inside(change.scope, path).filter((item) => !open.includes(item)) : [];
    const text = `«${id}» ${kept ? `ahora permite ${list(added)}` : `ya no prohíbe ${path}`}. Antes decía: ${line}`;
    return when(!kept || added.length > 0, ask('GATE_FORBIDDEN_LOST', text, `¿lo cambiaste tú? ${CONFIRM}`, file));
  })];
}

function parseManifest(text) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) ?? {}; // npm también lo acepta.
  } catch {
    return {};
  }
}
// El `test` que deja `npm init` no es una prueba.
const command = ({ scripts }, name) => (/no test specified/.test(scripts?.[name]) ? undefined : scripts?.[name]);

const packages = (manifest) => ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].flatMap((key) => Object.keys(manifest[key] ?? {}));

export function reviewManifest(file, ...texts) {
  const [before, after] = texts.map(parseManifest);
  const added = [...new Set(packages(after))].filter((name) => !packages(before).includes(name));
  const scripts = Object.keys({ ...before.scripts, ...after.scripts })
    .filter((name) => /^(?:pre|post)?(?:typecheck|lint|test|build)(?::|$)/.test(name) && command(before, name) !== command(after, name));
  return [
    ...when(added.length > 0, warn('GATE_DEPENDENCIES', `Dependencias nuevas: ${list(added, 12)}.`, file)),
    ...scripts.map((name) => (command(before, name) === undefined
      ? warn('GATE_SCRIPT_NEW', `Comando nuevo en ${file}: «${name}» corre ${command(after, name)}`, file)
      : ask('GATE_SCRIPT_CHANGED', `En ${file} el comando «${name}» pasó de ${command(before, name)} a ${command(after, name) ?? 'nada'}.`, `¿sigue comprobando lo mismo? ${CONFIRM}`, file))),
  ];
}

// Quitar una zona sensible se dice igual que borrar una prueba.
function reviewPolicy(...texts) {
  const [before, after] = texts.map((text) => readPolicy(text).policy);
  const lost = (paths, others) => paths.filter((path) => !others.some((other) => contains(other, path)));
  const opened = [...new Set([...lost(before.sensible, after.sensible), ...lost(after.noSensible, before.noSensible)])];
  return when(opened.length > 0, ask('GATE_SENSITIVE_REDUCED', `${POLICY} deja de tratar como sensible: ${list(opened)}.`, `¿lo pediste tú? ${CONFIRM}`, POLICY));
}

// Comentarios, textos y expresiones regulares. Cada alternativa empieza por su carácter: así el recorrido es lineal.
const LITERAL = new RegExp([
  String.raw`\/\/.*|\/\*[\s\S]*?(?:\*\/|$(?![\s\S]))|#(?<=^[ \t]*#)(?!\[).*`,
  String.raw`'(?:\\[\s\S]|[^'\\\n])*'?|"(?:\\[\s\S]|[^"\\\n])*"?`,
  '`(?:\\\\[\\s\\S]|\\$\\{(?:[^`{}]|`(?:\\\\[\\s\\S]|[^`\\\\])*`|\\{[^{}]*\\})*\\}|[^`\\\\])*`?', // Una plantilla puede llevar otra dentro.
  String.raw`\/(?<=(?:[(,=:[!&|?{};>\n]|\breturn)\s*\/)(?:\\.|\[(?:\\.|[^\]\\\n]){1,200}\]|[^/\\\n[])+\/\w*`,
].join('|'), 'gm');
const STEP = new RegExp([
  // Una prueba o un grupo, con sus modificadores: `test(`, `t.test(`, `describe.skip(`, `test.each`tabla`(`, `it 'título'`.
  String.raw`(?<![\w$]|(?<!\bt)\.)([xf]?(?:it|test|describe|context|suite|specify))\b((?:\s*\.\s*(?:concurrent|describe|each|fails|failing|fixme|only|parallel|runIf|sequential|serial|skip|skipIf|todo)\b)*)\s*(?:<[^()]{0,200}>\s*)?(?:'\d+'\s*(?=\())?(?:\(|(?='))`,
  String.raw`\)(?:\s*\()?|\(|\bclass\b`,
  String.raw`(\b(?:expect|assert\w*|should)\b|\.(?:\w*[eE]qual\w*|ok|match|throws|rejects|to[A-Z]\w*)(?=\s*\())`,
  String.raw`[@[]\s*([A-Za-z][\w.:]*)`, // `@pytest.mark.skip`, `#[test]`
  String.raw`\b(?:def|func|fn|fun|void|public function)\s+(\w+)`,
].join('|'), 'g');
const TITLE = /\s*'(\d+)'(?:\s*,\s*\{([^{}]*)\})?/y;

// Títulos de las pruebas que corren (`names`), de las desactivadas (`off`) y de las que comprueban algo (`checked`).
// Es una señal, no un análisis del código: no ve un `skip` llamado dentro de la prueba ni un título calculado.
export function testShape(text) {
  const [strings, tests, stack] = [[], [], []];
  const code = (text ?? '').replace(LITERAL, (token) => (/^['"`]/.test(token) ? `'${strings.push(token) - 1}'` : ' '));
  let [current, note, classOff] = [undefined, '', false];
  for (const { 0: token, 1: word, 2: chain, 3: check, 4: mark, 5: name, index } of code.matchAll(STEP)) {
    if (check) {
      const owner = stack.at(-1)?.test ?? current;
      if (owner) owner.checked = true;
    } else if (mark) {
      note += ` ${mark}`;
    } else if (name || token === 'class') {
      const off = /skip|ignore|disabled/i.test(note);
      if (!name) classOff = off;
      current = name && (/^test/i.test(name) || /\b(?:test|fact)$/i.test(note)) ? { name, off: off || classOff } : undefined;
      tests.push(...when(current, current));
      note = '';
    } else {
      const closed = token[0] === ')' ? stack.pop() : undefined;
      if (token === ')') continue;
      const call = word ? word + chain : closed?.call;
      const frame = { ...stack.at(-1), call };
      TITLE.lastIndex = index + token.length;
      const [, id, options = ''] = (call && TITLE.exec(code)) || [];
      if (id !== undefined) { // Si no, es `test.each(tabla)('título')` y el título llega en el siguiente paréntesis.
        frame.off ||= /^x|skip|todo|fixme|fail|runIf/i.test(call) || /\b(?:skip|todo)\s*:\s*(?:true\b|')/.test(options);
        frame.only ||= /^f|only/.test(call) || /\bonly\s*:\s*true\b/.test(options);
        if (!/describe|context|suite/.test(call)) {
          frame.test = { name: strings[id].slice(1, -1).replace(/\\(.)/g, '$1'), off: frame.off, only: frame.only };
          tests.push(frame.test);
        }
        frame.call = undefined;
      }
      if (token.endsWith('(')) stack.push(frame);
      else current = frame.test;
    }
  }
  const focused = tests.some(({ only }) => only);
  const runs = ({ off, only }) => !off && (!focused || only);
  const titles = (filter) => tests.filter(filter).map(({ name }) => name);
  return { checked: titles((item) => runs(item) && item.checked), names: titles(runs), off: titles((item) => !runs(item)) };
}

// `tests` lleva el texto anterior (null si es nuevo) y el actual (null si se borró) de cada archivo de prueba.
export function reviewTests(tests) {
  const shapes = tests.map(({ after, before, file }) => ({ after: testShape(after), before: testShape(before), file }));
  // Se suma entre archivos: lo que pasó a otro archivo de prueba no se perdió.
  const balance = new Map();
  const add = (key, amount) => (name) => balance.set(`${key} ${name}`, (balance.get(`${key} ${name}`) ?? 0) + amount);
  for (const key of ['names', 'checked']) {
    shapes.forEach(({ after, before }) => { after[key].forEach(add(key, 1)); before[key].forEach(add(key, -1)); });
  }
  return shapes.flatMap(({ after, before, file }) => {
    const [gone, emptied] = ['names', 'checked'].map((key) => [...new Set(before[key])].filter((name) => balance.get(`${key} ${name}`) < 0));
    // Si siguen siendo las mismas y comprobando algo, parece un cambio de título: se dice y no frena.
    const renamed = after.names.length >= before.names.length && after.checked.length >= before.checked.length;
    const report = (names, one, many) => when(names.length > 0, ask(
      'GATE_TEST_REDUCED', `${names.length === 1 ? one : many} ${list(names.map((name) => `«${name}»`), 3)} (${file}).`,
      `¿fue a propósito? ${CONFIRM}`, file,
    ));
    const lost = report(gone, 'Se quitó la prueba', 'Se quitaron las pruebas');
    return [
      ...(renamed ? lost.map(forThePerson) : lost),
      ...report(emptied.filter((name) => !gone.includes(name)), 'Ya no comprueba nada la prueba', 'Ya no comprueban nada las pruebas'),
    ];
  });
}

const checksNothing = (script) => script.split(/&&|\|\||[;&|]/).every((part) => /^(?:exit(?: 0)?|true|:|echo\b.*)?$/.test(part.trim()));
const hidesFailure = (script) => /\|\|\s*(?:true\b|:|echo\b|exit 0)|(?:;|(?<!&)&)\s*(?:true|:|exit 0)\s*$/.test(script);
const checksForReal = (script) => script !== undefined && !checksNothing(script) && !hidesFailure(script);
const inFolder = (folder, file) => folder === '' || file.startsWith(`${folder}/`);

// `npm test --prefix site` en la raíz ya corre las de `site`. Con `;` o `|` su fallo se perdería y no cuenta.
const runsFolder = (script, folder, manifest) => checksForReal(script) && !/[;|&]/.test(script.replaceAll('&&', '')) && script.split('&&').some((part) => {
  const words = part.trim().split(/[\s=]+/);
  return words.some((word) => /^test(?::|$)/.test(word) && checksForReal(command(manifest, word)))
    && words.some((word, index) => /^(?:--(?:prefix|cwd|dir|workspace)|-[Cw])$/.test(words[index - 1]) && normalizeScope(word) === folder);
});

// La raíz y cada subcarpeta con su propio `package.json`, de fuera hacia dentro. `runs`: un comando, suyo o de la raíz, corre sus
// pruebas de verdad; si no, `gap` dice qué hay en su lugar. Sin `speaks`, ahí nadie habló de pruebas: vale el de la raíz si es de
// verdad, sin saber si las incluye. Uno sin nombre ni comandos solo dice cómo leer esa carpeta.
function findProjects(repository, files) {
  const changed = files.flatMap(({ file, previous }) => [file, previous ?? file]);
  const code = changed.filter((file) => !NOT_CODE.some((pattern) => pattern.test(file)));
  const manifests = [...splitNul(repository.git(['ls-files', '-z', '--', '*package.json'])), ...changed]
    .filter((file) => /.\/package\.json$/.test(file) && !/(?:^|\/)(?:node_modules|fixtures?)\//.test(file));
  const texts = new Map([['package.json', null], ...readFiles(repository, 'worktree', ['package.json', ...manifests])]);
  const main = command(parseManifest(texts.get('package.json')), 'test');
  return [...texts].flatMap(([file, text]) => {
    const [folder, manifest, name] = [file.slice(0, -'/package.json'.length), parseManifest(text), shown(file)];
    if (folder && !manifest.name && !manifest.scripts) return [];
    const [test, named] = [command(manifest, 'test'), Object.keys(manifest.scripts ?? {}).filter((name) => name.startsWith('test:'))];
    const others = named.filter((name) => !name.includes('watch'));
    const byRoot = folder !== '' && (runsFolder(main, folder, manifest) || (test === undefined && named.length === 0 && checksForReal(main)));
    const runs = byRoot || checksForReal(test);
    const gap = test !== undefined
      ? { action: 'pon el que corre las pruebas de verdad. Si no hay pruebas, quítalo y dilo.', code: 'GATE_TEST_HOLLOW', firm: folder === '' || hidesFailure(test), text: `el comando «test» de ${file} ${checksNothing(test) ? 'no comprueba nada' : 'esconde los fallos'}: «${test}»` }
      : { action: `${text === null ? 'crea package.json y ' : ''}agrega en "scripts" de ${name}: "test": "${others.map((name) => `npm run ${bare(name, '<comando>')}`).join(' && ') || '…'}"${others.length > 0 ? '' : ', con el comando que la corre'}.`, code: 'GATE_TEST_MISSING', text: text === null ? 'no hay package.json' : `${name} ${others.length > 0 ? `tiene ${others.map((name) => `«${name}»`).join(', ')}, pero no` : 'no tiene'} «test»` };
    return { byRoot, file, folder, gap: !runs && gap, manifest, runs, speaks: test !== undefined || others.length > 0, touched: code.some((name) => inFolder(folder, name)) };
  }).sort((left, right) => left.folder.length - right.folder.length);
}

// La prueba que cita un cambio tiene que correr, esté donde esté. Un ajuste suelto sin pruebas solo se avisa.
function reviewProjects(repository, changes, files) {
  const proofs = changes.flatMap(({ scenarios }) => scenarios.flatMap((scenario) => (scenario.proofs.length > 0 ? scenario.proofs : [{}])));
  const cited = [...readFiles(repository, 'worktree', proofs.flatMap(({ file }) => file ?? [])).keys()]; // Una que aún no existe la pide el cierre.
  const projects = findProjects(repository, files);
  const used = projects.map((project) => ({ ...project, own: cited.filter((name) => projects.findLast(({ folder }) => inFolder(folder, name)) === project) }))
    .filter(({ own, touched }) => own.length > 0 || touched);
  const strict = !used.some(({ own, runs }) => runs || own.length > 0) && !proofs.every(({ manual }) => manual);
  const report = (firm, code, text, action, file, blame = fail) => (firm ? blame(code, text, action, file) : warn(code, text, file));
  const findings = used.filter(({ gap, own, speaks }) => gap && (speaks || own.length > 0)).map(({ file, folder, gap, own }) => (
    report(own.length > 0 || strict || (gap.firm && changes.length > 0), gap.code, `No corrí ${list(own) || `las pruebas de ${shown(folder) || 'la raíz'}`}: ${gap.text}.`, gap.action, file)));
  return { findings: [...findings, ...when(findings.length === 0 && !used.some(({ runs }) => runs), report(strict, 'GATE_TEST_MISSING', `${projects.some(({ speaks }) => speaks) ? 'Lo que cambió' : 'Este proyecto'} no tiene pruebas automáticas. No inventes una: pregunta a la persona si quiere agregarlas.`, 'si la persona no quiere, escribe en cada escenario - **PRUEBA** manual: qué se mira.', 'package.json', ask))], used };
}

// En la raíz, los cuatro comandos; en una subcarpeta, sus pruebas.
async function runScripts(repository, minutes, changes, files) {
  const { root } = repository;
  const { findings, used } = reviewProjects(repository, changes, files);
  const jobs = used.flatMap(({ byRoot, folder, manifest }) => (folder ? ['test'] : ['typecheck', 'lint', 'test', 'build'])
    .filter((name) => (name === 'test' ? !byRoot && checksForReal(command(manifest, name)) : command(manifest, name)))
    .map((name) => ({ cwd: path.join(root, folder), folder, manifest, name, title: folder ? `${name} (${folder})` : name })));
  const slashes = (text) => text.replace(/[\\/]+/g, '/'); // La huella no depende de en qué carpeta está el proyecto.
  let failures = [];
  for (const { cwd, folder, manifest, name, title } of jobs) {
    // Con Yarn Plug'n'Play no hay `node_modules/.bin`: solo yarn encuentra los comandos del proyecto.
    const [runner, quiet] = [cwd, root].some((place) => existsSync(path.join(place, '.pnp.cjs'))) ? ['yarn run', 'yarn run'] : ['npm run', 'npm run -s'];
    const { alive, blocked, failures: seen, status, tail, timedOut } = await runCommand(`${quiet} ${name}`, { cwd, timeoutMs: minutes * 60_000 });
    if (status === 0 && !timedOut && !blocked) continue; // Hay corredores que no pueden lanzar nada y terminan con 0.
    const silent = tail.length === 0 ? ' No escribió nada.' : '';
    const left = alive ? ' Este entorno no me dejó cerrar todo: puede quedar un programa corriendo. Ciérralo en el Administrador de tareas; suele llamarse «Node.js».' : '';
    const manager = ['pnpm', 'yarn'].find((tool) => existsSync(path.join(cwd, `${tool}${tool === 'pnpm' ? '-lock.yaml' : '.lock'}`))) ?? 'npm';
    const install = folder && packages(manifest).length > 0 && !existsSync(path.join(cwd, 'node_modules'))
      ? ` Si falta instalar lo que usa, corre «${manager} install» dentro de «${folder}»; en la CI va en el paso «Instalar».` : '';
    // En Windows, un programa de la carpeta actual se llama con `.\` delante.
    const [, missing] = tail.join('\n').match(/^["']([\w.-]+)["'] (?:is not recognized|no se reconoce)/m) ?? [];
    const near = missing ? ` Si «${missing}» es un archivo de tu proyecto, y no algo que se instala, llámalo con \`.\\${missing}\`.` : '';
    const failure = blocked
      ? fail(RUN_BLOCKED, `${runner} ${title} no pudo lanzar sus procesos: este entorno no lo deja (EPERM). No sé si está bien o mal.${left}`, `no cambies el código ni las pruebas por esto. ${BLOCKED_ADVICE}`)
      : timedOut
        ? fail('GATE_RUN_TIMEOUT', `${runner} ${title} no terminó en ${minutes} min y lo corté: no es una prueba rota, no sé si está bien o mal.${silent}${left}`, `si el equipo está ocupado, repite cuando se libere. Si no, busca qué se queda esperando; si siempre tarda más, sube «minutos» en ${POLICY}: vale cuando ese cambio está en la rama principal.`)
        : fail('GATE_RUN_FAILED', `${runner} ${title} terminó con ${status ?? 'una interrupción'}.${silent}`, `arréglalo y repite.${install}${near}`);
    failures = [...failures, title, ...seen.map((line) => slashes(line).replaceAll(`${slashes(root)}/`, ''))]; // Con `push(...)`, miles de fallos desbordan la pila.
    findings.push({ ...failure, salida: tail });
  }
  return { failures, findings, ran: jobs.map(({ title }) => title) };
}

const RUN_BLOCKED = 'GATE_RUN_BLOCKED';

const NOTHING = { base: null, cambios: [], corrio: [], cubiertas: {}, limite: DEFAULT_POLICY.lineas, modo: null, producto: 0, sinCubrir: 0 };

function buildResult(findings, details = NOTHING, { failures = [], verdict } = {}) {
  const fallas = findings.filter((item) => item.arregla);
  const settled = fallas.some((item) => item.arregla === 'persona') ? 'FALTA_PERSONA' : 'FALLA';
  // Si lo único que el agente tiene pendiente es un comando que no pudo correr, no hay veredicto: ni bien ni mal.
  const unknown = fallas.some(({ codigo }) => codigo === RUN_BLOCKED) && fallas.every(({ arregla, codigo }) => codigo === RUN_BLOCKED || arregla === 'persona');
  const veredicto = verdict ?? (unknown ? 'NO_EVALUADA' : fallas.length > 0 ? settled : 'PASA');
  const parts = [...fallas.map(({ archivo, codigo, texto }) => `${codigo} ${archivo} ${texto}`), ...new Set(failures)].sort();
  return {
    ...details,
    avisos: findings.filter((item) => !item.arregla),
    command: 'gate',
    exitCode: EXIT[veredicto],
    fallas,
    huella: fallas.length > 0 ? sha256(parts.join('\n')).slice(0, 12) : null,
    mutationPerformed: false,
    veredicto,
  };
}

const forThePerson = (item) => (item.arregla === 'persona' ? warn(item.codigo, `PARA LA PERSONA: ${item.texto}`, item.archivo) : item);

const STATE = '.project-constructor/state.json';
const seedsIn = (found) => parseManifest(found.get(STATE) ?? null).files ?? {};

// Los archivos que PEOS sembró y siguen iguales no son trabajo de nadie.
function findSeeds(repository, mode, names) {
  const seeds = seedsIn(readFiles(repository, mode, [STATE]));
  const contents = readFiles(repository, mode, names.filter((name) => typeof seeds[name]?.hash === 'string'));
  return new Set([...contents].filter(([name, text]) => sha256(normalizeLf(text)) === seeds[name].hash).map(([name]) => name));
}

function measure(repository, mode, from, files) {
  const sizes = countLines(repository, mode, from, files, isCode);
  // Lo que viene de una carpeta que no es producto cuenta entero.
  const outside = files.filter(({ previous }) => previous && !isProduct(previous)).map(({ file }) => file);
  readFiles(repository, mode, outside).forEach((text, file) => sizes.set(file, looksBinary(text) && !isCode(file) ? 0 : countText(text)));
  // Lo que se lleva una actualización de PEOS no gasta el cupo: estaba como lo dejó y ya no figura en su registro.
  const [old, now] = [seedsIn(readBlobs(repository, from, [STATE])), seedsIn(readFiles(repository, mode, [STATE]))];
  const retired = files.filter(({ file, status }) => status === 'D' && old[file] && !now[file]).map(({ file }) => file);
  readBlobs(repository, from, retired).forEach((text, file) => { if (sha256(normalizeLf(text)) === old[file].hash) sizes.set(file, 0); });
  return { size: (entries) => entries.reduce((sum, { file }) => sum + (sizes.get(file) ?? 0), 0), sizes };
}

// Lo que ya estaba y este trabajo quita o cambia: pruebas, comandos, zonas sensibles y pedidos. Un pedido cuenta desde que se
// anotó: si se borró entre dos commits de la rama (`commit`..`head`), comparar solo los extremos no lo vería.
function reviewRemovals(repository, mode, { commit, files, head = commit, known }) {
  const pairs = files.map(({ file, previous }) => ({ file, source: previous ?? file }))
    .filter(({ file, source }) => isTest(file) || isTest(source) || MANIFEST.test(file) || PROPOSAL.test(source));
  const versions = committedVersions(repository, commit, head, CHANGES).filter(({ file }) => PROPOSAL.test(file));
  const sources = [...new Set([...pairs.map(({ source }) => source), ...versions.map(({ file }) => file)])];
  const at = (file) => `${commit}:${file}`;
  const old = readBlobs(repository, null, [...sources.map(at), at(POLICY), ...versions.map(({ blob }) => blob)]);
  const current = readFiles(repository, mode, [...pairs.map(({ file }) => file), POLICY]);
  const texts = pairs.map(({ file, source }) => ({ after: current.get(file) ?? null, before: old.get(at(source)) ?? null, file, source }));
  return [
    ...texts.filter(({ file }) => MANIFEST.test(file)).flatMap(({ after, before, file }) => reviewManifest(file, before, after)),
    ...when(files.some(({ file, previous }) => file === POLICY || previous === POLICY), ...reviewPolicy(old.get(at(POLICY)), current.get(POLICY))),
    ...reviewTests(texts.filter(({ file, source }) => isTest(file) || isTest(source))),
    ...sources.filter((file) => PROPOSAL.test(file)).flatMap((file) => {
      const [, id] = file.match(PROPOSAL);
      // De cada pedido vale la primera versión escrita. Descartarlo dentro de la rama también se dice.
      const past = [at(file), ...versions.filter((version) => version.file === file).map(({ blob }) => blob)].map((name) => parseProposal(old.get(name) ?? ''));
      const asked = past.flatMap(({ requests }, index) => requests.map((request) => ({ ...request, dropped: index === 0 && request.dropped })))
        .filter((request, index, all) => request.words !== '' && all.findIndex((other) => other.words !== '' && other.id === request.id) === index);
      const has = ({ requests }) => asked.every(({ words }) => requests.some((request) => request.words === words));
      const change = known.find((item) => item.id === id) ?? (asked.length > 0 && known.find(has)); // El mismo cambio con otro nombre.
      // El que otra rama ya archivó tampoco perdió nada.
      if (!change && listFiles(repository, mode).tracked.some((name) => name.startsWith(ARCHIVE) && /^.{4}-..-..$/.test(name.slice(ARCHIVE.length, ARCHIVE.length + 10)) && name.slice(ARCHIVE.length + 10) === `-${id}/proposal.md`)) return [];
      return [...reviewRequests(id, asked, change ? change.requests : [], file), ...reviewLimits(id, past, change, file)];
    }),
  ];
}

// Lo que la persona anotó o cambió en la rama principal después de que salió esta rama.
function reviewBehind(repository, { commit, name, tip }, { id, requests }) {
  if (commit === tip) return [];
  const file = `${CHANGES}${id}/proposal.md`;
  const [before, now] = [commit, tip].map((revision) => parseProposal(readBlobs(repository, revision, [file]).get(file) ?? '').requests);
  return now.filter(({ words }) => ![...before, ...requests].some((request) => request.words === words)).map(({ text }) => (
    fail('GATE_REQUEST_BEHIND', `${shown(name)} tiene un pedido de «${shown(id)}» que tu rama no tiene: ${text}.`, `trae ${shown(name)} a tu rama con \`git merge ${argument(name, '<rama>')}\` y repite.`, file)
  ));
}

// Pide de una vez los textos que esta revisión va a leer de los commits y del índice: arrancar Git cuesta más que leer de más. No
// decide nada: lo que falte en esta lista se pide después.
function readTogether(repository, mode, { commit, head, tip }) {
  const revisions = [repository.branches.get(repository.main), tip, commit, ...{ base: ['HEAD'], staged: [head, ''], worktree: [head] }[mode]];
  const touched = (mode === 'base' ? [commit] : [commit, head]).flatMap((from) => listChanges(repository, mode, from)).flatMap(({ file, previous }) => [file, previous ?? file]);
  const notes = [...openFiles(repository, mode), ...touched].filter(isNote);
  const cited = mode === 'worktree' ? [...readFiles(repository, mode, notes).values()].flatMap((text) => [...text.matchAll(/`([^`\n]+)`\s*::/g)]) : [];
  const names = [
    POLICY, '.project-constructor/state.json', ...notes, ...notes.map(publishedAs), ...notes.map((file) => file.replace(/proposal\.md$/, '.openspec.yaml')),
    ...touched.filter((file) => isTest(file) || MANIFEST.test(file)), ...cited.map(([, file]) => normalizeScope(file)),
  ].filter(isInside);
  const versions = mode === 'staged' ? [] : committedVersions(repository, commit, head, CHANGES).filter(({ file }) => PROPOSAL.test(file));
  readBlobs(repository, null, [...new Set([...revisions.flatMap((revision) => names.map((name) => `${revision}:${name}`)), ...versions.map(({ blob }) => blob)])]);
}

async function review({ base: requested = null, changeId = null, closure = false, policy: given = null, repository: opened, run = false, staged = false, targetRoot }) {
  if (staged && requested !== null) {
    throw cannotCompare('GATE_MODE_CONFLICT', '--staged y --base no van juntos.', 'Usa --staged al hacer commit y --base en la CI.');
  }
  const mode = requested !== null ? 'base' : staged ? 'staged' : 'worktree';
  const repository = opened ?? openRepository(targetRoot);
  const policyAt = (commit) => readBlobs(repository, commit, [POLICY]).get(POLICY);
  const saved = readFiles(repository, 'worktree', [POLICY]).get(POLICY);
  // Cuál es la rama principal lo dice la política que está en ella. Casi siempre es la que dice la carpeta: así se lee todo junto.
  try {
    readTogether(repository, mode, findBase(repository, requested, () => readPolicy(saved).policy.rama));
  } catch { /* Sin base, o si algo falla, lo dice quien lo pida después. */ }
  const base = findBase(repository, requested, (commit) => readPolicy(policyAt(commit) ?? saved).policy.rama);
  if (base === null) {
    if (!closure && !run && changeId === null) return buildResult([warn('GATE_FIRST_COMMIT', 'Primer commit: no hay nada con qué comparar.')]);
    throw cannotCompare('GATE_FIRST_COMMIT', 'Todavía no hay ningún commit con qué comparar.', 'Crea uno vacío con `git commit --allow-empty --only -m inicio` y repite: así tu trabajo se compara con él.');
  }

  // `branch` es todo el trabajo de la rama; `pending`, lo que aún no tiene commit. --staged juzga solo su commit.
  const all = changedFiles(repository, mode, base.commit);
  if (repository.shallow && base.commit === base.head && all.length === 0) {
    throw cannotCompare('GATE_SHALLOW', 'Este clon es superficial y no deja ver qué cambió.', `${FULL_HISTORY} Después usa --base <rama>.`);
  }
  const ahead = base.head !== base.commit;
  const uncommitted = ahead && mode !== 'base' ? pendingFiles(repository, mode, base) : all;
  const seeds = findSeeds(repository, mode, [...all, ...uncommitted].map(({ file }) => file));
  const [branch, pending] = [all, uncommitted].map((entries) => entries.filter(({ file }) => !seeds.has(file)));
  const [files, from] = mode === 'staged' ? [pending, base.head] : [branch, base.commit];
  const { invalid, policy } = given ? { policy: given } : readPolicy(policyAt(base.tip)); // Subir el límite en la propuesta no sirve para pasar.
  const proposed = readPolicy(readFiles(repository, mode, [POLICY]).get(POLICY));
  const known = readChanges(repository, mode, branch, base.commit);
  const moved = known.filter(({ folder, proposal }) => folder.startsWith(ARCHIVE) && files.some(({ file }) => file === proposal));
  const marks = readFiles(repository, mode, known.map(({ folder }) => `${folder}.openspec.yaml`));
  const closed = ({ folder }) => marks.get(`${folder}.openspec.yaml`)?.includes(CLOSED);
  // La orden de antes no dejaba marca: solo se exige si, justo antes de archivar ese cambio, la del proyecto ya la dejaba.
  const marking = ({ proposal }) => {
    const added = repository.git(['log', '-1', '--no-show-signature', '--diff-filter=A', '--format=%H', '--', proposal]).toString('utf8').trim();
    return readBlobs(repository, added ? `${added}^` : 'HEAD', [ARCHIVER]).get(ARCHIVER)?.includes(CLOSED);
  };
  const published = ({ folder }) => files.some(({ file }) => file.startsWith(`${folder}specs/`) && files.some((other) => other.file === `openspec/${file.slice(folder.length)}`));
  const asked = known.filter(({ id }) => id === changeId);
  if (changeId !== null && asked.length === 0) {
    throw cannotCompare('GATE_CHANGE_MISSING', `No encuentro el cambio «${changeId}» en ${CHANGES}.`, `Cambios que veo: ${list(known.map(({ id }) => id)) || 'ninguno'}.${repository.nested ? ` PEOS está en ${repository.nested}, dentro de un repositorio mayor, y solo leo los de la raíz.` : ''}`);
  }
  // Un cambio cuenta solo si este trabajo lo actualiza: uno viejo no puede cubrir código que nadie anotó.
  const touched = ({ folder }) => branch.some(({ file }) => file.startsWith(folder));
  const changes = known.filter((change) => touched(change) || asked.includes(change));
  const covering = changes.filter((change) => touched(change) && isComplete(change));
  const uncovered = ({ file }) => !covering.some((change) => covers(change, file));
  const hint = (names) => known.filter((change) => !covering.includes(change) && names.some((file) => covers(change, file))).map((change) => (
    ` «${change.id}» cubre esta ruta, pero ${touched(change) ? 'le falta un pedido o un escenario nuevo con título' : 'este trabajo no lo actualiza: marca en su tasks.md lo que avanzaste (créalo si falta) o anota el pedido en su proposal.md'}.`
  )).join('');
  // Lo que está en una línea dudosa ya se anotó: se cita la línea en vez de pedir otra vez lo mismo.
  const doubts = (file) => changes.flatMap(({ doubtful, id }) => doubtful.filter(({ paths }) => covers({ scope: paths }, file)).map((item) => `«${id}» ya nombra lo que cambió, pero no se entiende. ${clearUp(item)}`));
  const unclear = (names, fix) => [...[...new Set(names.flatMap(doubts))].slice(0, 3), ...when(names.length === 0 || names.some((file) => doubts(file).length === 0), fix)].join(' ');
  const product = files.filter(({ file }) => isProduct(file));
  // Primero lo que no tiene commit. Lo que se devolvió como estaba no se tocó, y las notas del cambio siempre se escriben.
  const [now, whole, seen] = [pending, branch, files].map((entries) => new Set(entries.flatMap(({ file, previous }) => [file, previous ?? file])));
  const names = [...new Set([...now, ...seen])].filter((name) => whole.has(name) && !name.startsWith(CHANGES));
  // Lo que ya tiene commit solo cuenta si la prohibición estaba escrita. Se mira solo si algo choca.
  const barred = names.filter((name) => known.some((change) => change.forbidden.some(({ path }) => bans(change, path, name))));
  const loose = (name) => mode !== 'base' && now.has(name);
  const late = barred.every(loose) ? null : touchedAfterBan(repository, base.commit, base.head, known.flatMap(({ id, proposal }) => [proposal, `${CHANGES}${id}/proposal.md`]));
  const { size, sizes } = measure(repository, mode, from, files);
  const total = mode === 'staged' && ahead ? measure(repository, mode, base.commit, branch).size(branch.filter((entry) => isProduct(entry.file) && uncovered(entry))) : 0;
  // Un commit vacío o solo de documentación no tiene nada que cerrar. Para saber si un cambio terminó está --cambio.
  const nothing = closure && changeId === null && product.length === 0;
  const closing = closure && !nothing ? changes : asked;
  const cited = closing.flatMap(({ scenarios }) => scenarios.flatMap(({ proofs }) => proofs.flatMap(({ file }) => file ?? [])));
  const citedNow = readFiles(repository, mode, cited);
  const citedBefore = readBlobs(repository, base.commit, [...citedNow.keys()]);
  const tests = (file) => ({ before: citedBefore.get(file), now: citedNow.get(file) });
  const findings = [
    // Avisa sin bloquear: el PR que la repara también se compara contra la rama rota.
    ...when(invalid, warn('GATE_POLICY_INVALID', `${POLICY} de la rama base no es válido; uso ${policy.lineas} líneas y ninguna ruta propia (${invalid}).`, POLICY)),
    ...when(proposed.invalid, fail('GATE_POLICY_INVALID', `${POLICY} no es válido: ${proposed.invalid}.`, 'corrígelo antes de fusionar.', POLICY)),
    ...reviewCoverage(files.filter(uncovered), {
      declared: covering.length > 0, hint, moved: files.some((entry) => entry.untracked) && files.some(({ status }) => status === 'D'), policy, since: mode === 'staged' ? 'En este commit hay' : `Desde ${base.name} cambiaron`, size, sizes, unclear,
    }),
    ...files.filter((entry) => !uncovered(entry) && zoneOf(entry, policy)).map((entry) => (
      warn('GATE_SENSITIVE_COVERED', `PARA LA PERSONA: el alcance de ${list(covering.filter((change) => covers(change, entry.file)).map(({ id }) => `«${id}»`))} incluye ${entry.file}, que tiene que ver con ${zoneOf(entry, policy)}. ¿Lo pediste?`, entry.file)
    )),
    ...known.flatMap((change) => reviewForbidden(change, covering, barred.filter((name) => loose(name) || late(name)), !changes.includes(change))),
    ...when(repository.nested, warn('GATE_NESTED', `PEOS está en ${repository.nested}, dentro de un repositorio mayor. Solo leo ${CHANGES} en la raíz del repositorio: los cambios de esa subcarpeta no cubren nada.`)),
    ...when(total > policy.lineas, warn('GATE_BRANCH_TOTAL', `En esta rama llevas ${total} de ${policy.lineas} líneas sin anotar; la CI lo pedirá al unir.`)),
    ...changes.flatMap((change) => [...reviewScope(change), ...reviewBlind(repository, mode, change, names)]),
    ...(mode === 'staged' ? [] : changes).flatMap((change) => reviewBehind(repository, base, change)),
    // «No hay nada que revisar» no es «terminado», y escribir la propuesta no es hacer el trabajo.
    ...asked.filter((change) => !branch.some(({ file, previous }) => !file.startsWith(CHANGES) && (covers(change, file) || (previous && covers(change, previous)))))
      .map(({ id, proposal }) => fail('GATE_NO_WORK', `${id}: nada de su «## Alcance» cambió.`, unclear(names, 'haz el trabajo del cambio, o corrige las rutas de «## Alcance».'), proposal)),
    ...closing.flatMap((change) => reviewClosure(change, tests)),
    // La marca la deja la orden de archivar: así se sabe sin volver a correr las pruebas.
    ...moved.filter((change) => !closed(change) && marking(change)).map((change) => (
      fail('GATE_ARCHIVE_UNCHECKED', `«${shown(change.id)}» se archivó sin pasar el cierre.`, `mueve ${shown(change.folder.slice(0, -1))} a ${CHANGES}${bare(change.id, '<id> (<id>: un nombre nuevo, con minúsculas sin tilde, números y guiones)')} y ejecuta \`node ${ARCHIVER} archive ${bare(change.id, '<id>')}${published(change) ? ' --skip-specs' : ''}\`${published(change)
        ? ', porque sus specs ya están en openspec/specs. Antes escribe ahí el «## Purpose» que falte y, si trabajas en la rama principal, haz commit.' : '.'} Si se archivó antes de actualizar PEOS y esto sale por un \`rebase\` o un \`--squash\`, deshazlo y une con \`git merge\`.`, change.proposal)
    )),
    ...known.filter((change) => !change.folder.startsWith(ARCHIVE) && closed(change)).map(({ folder, id }) => (
      warn('GATE_ARCHIVE_REOPENED', `«${id}» sigue abierto y dice «${CLOSED}», de cuando se cerró. Borra esa línea de ${folder}.openspec.yaml.`, `${folder}.openspec.yaml`)
    )),
    ...when(nothing, warn('GATE_NOTHING_TO_CLOSE', 'No cambió código de producto: no hay nada que cerrar.')),
  ];

  // Un .skip lo quita el agente; mientras siga ahí no se puede saber si además falta algo.
  const disabled = new Set(findings.filter(({ codigo }) => codigo === 'GATE_TEST_DISABLED').map(({ archivo }) => archivo));
  // Quitar una prueba o cambiar un comando a veces es legítimo: detiene el trabajo en curso, no el commit ni la CI.
  // Lo que ya tiene commit se decidió, salvo un pedido perdido. Con --cambio pregunta un bucle, y su commit no decide nada.
  const undecided = mode === 'worktree' ? reviewRemovals(repository, mode, { commit: base.head, files: pending, known }).filter(({ arregla }) => arregla) : [];
  const decided = reviewRemovals(repository, mode, { commit: from, files, head: base.head, known })
    .filter(({ texto }) => !undecided.some((item) => item.texto === texto))
    .map((item) => (mode === 'worktree' && (changeId !== null || /^GATE_(?:REQUEST_(?:LOST|CHANGED)|FORBIDDEN_LOST)$/.test(item.codigo)) ? item : forThePerson(item)));
  findings.push(...[...undecided, ...decided].filter(({ archivo }) => !disabled.has(archivo)));

  const control = files.filter(({ file, previous }) => CONTROL.some((pattern) => pattern.test(file) || pattern.test(previous))).map(({ file }) => file);
  const dirty = mode === 'base' || (run && staged) ? splitNul(repository.git(['status', '--porcelain', '--no-renames', '-z'])) : [];
  const skip = run && files.every(({ file }) => NOT_CODE.some((pattern) => pattern.test(file)));
  const unseen = base.onItself && (files.length === 0 || closure || changeId !== null);
  const previous = unseen && repository.git(['rev-parse', '-q', '--verify', 'HEAD~1'], { allowed: [0, 1, 128] }).length > 0;
  const execution = run && !skip ? await runScripts(repository, policy.minutos, changes, files) : { findings: [], ran: [] };
  findings.push(
    ...when(control.length > 0, warn('GATE_CONTROL', `CONTROL MODIFICADO: ${list(control)}. Revísalo antes de fusionar.`, control[0])),
    ...when(unseen, warn('GATE_COMMITTED_UNSEEN', `Estás en ${base.name}, sin remoto: solo miro lo que no tiene commit.${previous ? ` Para revisar el último commit: ${order('gate --base HEAD~1', repository.root)}` : ''}`)),
    ...when(dirty.some((entry) => mode === 'base' || entry[1] !== ' '), warn('GATE_UNCOMMITTED', `Hay trabajo sin commit y esta revisión no lo mira${run ? ', aunque los comandos corrieron con él' : ''}.`)),
    ...when(skip, warn('GATE_RUN_SKIPPED', 'No cambió código: no corrí ningún comando.')),
    ...execution.findings,
  );
  return buildResult(findings, {
    base: { commit: from, name: mode === 'staged' ? 'HEAD' : base.name },
    cambios: changes.map(({ id }) => id),
    corrio: execution.ran,
    cubiertas: Object.fromEntries(covering.map((change) => [change.id, size(product.filter(({ file }) => covers(change, file)))])),
    limite: policy.lineas,
    modo: mode,
    producto: product.length,
    sinCubrir: size(product.filter(uncovered)),
  }, execution);
}

export function gateError(error) {
  const finding = error instanceof ConstructorError
    ? fail(error.code, [error.message, ...error.details].join(' '), error.remediation ?? 'corrige la orden y repite.')
    : ask('GATE_UNEXPECTED', `La compuerta no pudo terminar: ${error?.message ?? error}.`, 'reporta este error.');
  return buildResult([finding], NOTHING, { verdict: 'NO_EVALUADA' });
}

export const runGate = (options) => review(options).catch(gateError);

const VERDICT_TEXT = { FALTA_PERSONA: 'FALTA EL VISTO DE LA PERSONA', NO_EVALUADA: 'NO EVALUADA · no lo tomes como aprobado' };

export function gateText({ avisos, base, cambios, corrio, cubiertas, fallas, huella, limite, producto, sinCubrir, veredicto }) {
  // Un nombre de archivo o la salida de un comando no pueden borrar la pantalla ni fingir otra línea.
  const clean = (text) => text.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, ' ');
  const failures = fallas.flatMap(({ accion, arregla, salida = [], texto }) => [
    `${arregla === 'persona' ? 'PERSONA' : 'FALLA'} ${texto}`, ...salida.map((line) => `      | ${line}`), `      Qué hacer: ${accion}`,
  ]);
  const summary = [
    VERDICT_TEXT[veredicto] ?? veredicto,
    ...when(veredicto !== 'NO_EVALUADA', `${producto} archivo(s) de producto`, `${sinCubrir} de ${limite} líneas sin anotar`),
    ...when(veredicto !== 'NO_EVALUADA', `cambios: ${cambios.map((id) => (id in cubiertas ? `${id} cubre ${cubiertas[id]} líneas` : id)).join(', ') || 'ninguno'}`),
    ...when(corrio.length > 0, `corrió: ${corrio.join(', ')}`),
    ...when(base, `contra ${base?.name} ${base?.commit.slice(0, 7)}`),
    ...when(huella, `huella ${huella}`),
  ].join(' · ');
  return `${[...failures, ...avisos.map(({ texto }) => `AVISO ${texto}`), summary].map(clean).join('\n')}\n`;
}
