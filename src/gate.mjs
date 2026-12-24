import { ConstructorError } from './errors.mjs';
import {
  FULL_HISTORY, cannotCompare, changedFiles, countLines, countText, findBase, openRepository, pendingFiles, readBlobs,
  readFiles, runCommand, splitNul,
} from './gate-git.mjs';
import { normalizeLf, sha256 } from './hash.mjs';

// La regla: el código que ningún pedido declarado cubre debe caber en `lineas` y no tocar zona sensible.
// Todo se calcula del diff de git; nadie lo declara. docs/CLI_GUIDE.md dice lo que esto no puede ver.

const EXIT = Object.freeze({ PASA: 0, FALLA: 1, NO_EVALUADA: 2, FALTA_PERSONA: 3 }); // Para un bucle, solo 0 es «terminado».
const POLICY = '.project-os/gate.json';
const DEFAULT_POLICY = Object.freeze({ lineas: 80, minutos: 10, rama: null, sensible: [] });
const CHANGES = 'openspec/changes/';
const ARCHIVE = `${CHANGES}archive/`;
const MANIFEST = /(?:^|\/)package\.json$/;
const PROPOSAL = /^openspec\/changes\/(?!archive\/)([^/]+)\/proposal\.md$/;
const SMALL_TOUCH = 10; // Hasta aquí, un retoque visual en una pantalla sensible solo se avisa.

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
  /(?:^|\/)(?:package\.json|LICENSE|NOTICE|CODEOWNERS|\.gitignore|\.gitattributes|\.editorconfig|\.nvmrc)$/,
  /^\.yarn\/releases\/|(?:^|\/)(?:next-env\.d|worker-configuration\.d|routeTree\.gen)\.ts$/,
];
const PRESENTATION = /\.(?:tsx|jsx|vue|svelte|astro|html)$/i;
const NEVER_SENSITIVE = /\.(?:css|s[ac]ss|less|styl)$|(?:^|\/)(?:(?:locales|i18n)\/|messages\/.*\.(?:json|ya?ml|po)$)/i;
// Se buscan como palabras sueltas de la ruta: `AuthForm.tsx` y `lib/auth.ts` sí, `author.ts` no.
const SENSITIVE = [
  ['los datos que guarda tu web', /\b(?:db|databases?|migrations?|migracion(?:es)?|prisma|drizzle|supabase|firestore|sql)\b|\brules$/],
  ['cómo entra la gente a tu web', /\b(?:o?auth|authentication|authorization|autenticacion|autorizacion|log ?in|sign ?(?:in|up)|passwords?|contrasenas?|sessions?|sesion(?:es)?|middleware|permissions?|permisos?|roles?|rol|rls|jwt)\b/],
  ['el dinero que pasa por tu web', /\b(?:payments?|billing|checkout|stripe|paypal|pagos?|cobros?|mercadopago|web ?pay|transbank|tarjetas?|facturas?|invoices?|suscripcion(?:es)?|subscriptions?|reembolsos?|refunds?)\b/],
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
const list = (names, limit = 6) => names.slice(0, limit).join(', ') + (names.length > limit ? ` y ${names.length - limit} más` : '');
const when = (condition, ...items) => (condition ? items : []);

export const isProduct = (file) => !NOT_PRODUCT.some((pattern) => pattern.test(file));
const isTest = (file) => TEST.test(file) && CODE.test(file);

export function sensitiveZone(file, ownPatterns = []) {
  if (ownPatterns.some((pattern) => matchesScope(pattern, file))) return OWN_ZONE;
  if (!isProduct(file) || NEVER_SENSITIVE.test(file)) return null;
  if (/(?:^|\/)\.env(?:\.|$)/.test(file)) return 'las claves de tu web';
  const words = file.normalize('NFD').replace(/\p{M}/gu, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  return SENSITIVE.find(([, pattern]) => pattern.test(words))?.[0] ?? null;
}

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

// Un título más hondo es parte de la sección; uno de la misma altura la cierra.
function section(markdown, title) {
  let depth = 0;
  return markdown.split('\n').filter((line) => {
    const [, marks, name] = line.match(/^(#+)\s+\**(\p{L}*)/u) ?? [];
    const known = /^(?:pedido|alcance)s?$/i.test(name);
    if (!known && !(marks?.length <= depth)) return depth > 0 && line.trim() !== '';
    depth = known && name.toLowerCase().startsWith(title) ? marks.length : 0;
    return false;
  });
}

// Un pedido empieza por P1, con o sin viñeta, o a mitad de línea tras otro. Lo que está más adentro es su continuación.
function parseRequests(lines) {
  const [found, unread] = [[], []];
  for (const line of lines.flatMap((text) => text.split(/(?=\*{0,2}P\d+\*{0,2}\s?[:(])(?<=[;,»]\s?|\D\.\s?)/))) {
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

// Una ruta va entre comillas invertidas o se reconoce por su barra o su extensión.
function parseScope(lines) {
  const [scope, unread] = [[], []];
  const clean = (word) => word.replace(/(?<!\.)\.+$/, '').replace(/^\*\*(?=\w)|(?<=[^/*])\*\*$/g, '').replace(/\*{3,}/g, '**')
    .replace(/^\(([^()]*)\)?$|^([^()]*)\)$/, '$1$2');
  let outside = false;
  for (const line of lines) {
    // «Fuera: `src/auth`» o «no toca `src/auth`» no amplían el alcance; un título «Fuera:» excluye lo que sigue.
    const [included] = line.split(/(?<![\p{L}\d`/._-])(?:fuera|no|sin|salvo|excepto|not|except|out)(?![\p{L}\d`/._-])/iu);
    const words = [...included.matchAll(/`([^`]+)`|[^\s`,;:«»"']+/g)].map(([text, quoted]) => quoted ?? clean(text))
      .filter((word) => included.includes(`\`${word}\``) || /\/|\.[a-z]\w*$/i.test(word));
    outside ||= included !== line && !/[`/]/.test(line) && /^\s*#|[:*]\s*$|fuera/i.test(line);
    if (words.length === 0 || outside) unread.push(line.trim());
    else scope.push(...words);
  }
  return { scope, unread };
}

export function parseProposal(text) {
  const markdown = visibleMarkdown(text);
  const { scope, unread: unreadScope } = parseScope(section(markdown, 'alcance'));
  return { ...parseRequests(section(markdown, 'pedido')), scope, unreadScope };
}

function parseProof(text) {
  const [, file, title] = text.match(/^`([^`]+)`\s*::\s*(\S.*)$/) ?? [];
  if (file) return { file: normalizeScope(file), title: title.trim().replace(/^[`'"«](.+)[`'"»]$/, '$1') };
  const manual = text.match(/^manual:\s*(\S.*)$/i)?.[1];
  return manual ? { manual } : { invalid: text };
}

export function parseScenarios(text = '') {
  const kept = visibleMarkdown(text).split(/^(?=## )/m).filter((part) => !/^## REMOVED/i.test(part)).join('');
  return kept.split(/^#### Scenario:/m).slice(1).map((block) => {
    const [body] = block.split(/^#{1,4}\s/m);
    const [title, ...lines] = body.split('\n');
    const proofs = lines.flatMap((line) => line.match(/^\s*[-*+]\s+\*\*PRUEBA\*\*:?\s*(.+)$/)?.[1] ?? []);
    return {
      body: body.replace(/\s+/g, ' ').trim(),
      proofs: proofs.map((proof) => parseProof(proof.trim())),
      requests: [...title.matchAll(/\((P\d+(?:\s*[,y]\s*P\d+)*)\)/g)].flatMap((match) => match[1].match(/P\d+/g)),
      title: title.trim(),
    };
  });
}

// Los cambios abiertos y los que se archivan aquí: ampliar uno archivado antes no declara nada.
function readChanges(repository, mode, branch, base) {
  const tracked = repository.git(mode === 'base' ? ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', CHANGES] : ['ls-files', '-z', '--', CHANGES]);
  const arrived = branch.filter(({ previous, status }) => 'AR'.includes(status) && !previous?.startsWith(ARCHIVE)).map(({ file }) => file);
  const contents = readFiles(repository, mode, [...splitNul(tracked).filter((file) => !file.startsWith(ARCHIVE)), ...arrived]
    .filter((file) => file.startsWith(CHANGES) && /\/(?:proposal|spec)\.md$/.test(file)));
  const files = [...contents.keys()].sort();
  // OpenSpec obliga a copiar enteros los requisitos que se modifican: un escenario igual al publicado no es de este cambio.
  const published = (file) => file.replace(/^.*?(?=\/specs\/)/, 'openspec');
  const old = readBlobs(repository, base, files.map(published));
  return files.filter((file) => file.endsWith('/proposal.md')).map((proposal) => {
    const folder = proposal.slice(0, -'proposal.md'.length);
    return {
      folder,
      id: folder.split('/').at(-2).replace(/^\d{4}-\d{2}-\d{2}-/, ''),
      proposal,
      ...parseProposal(contents.get(proposal)),
      scenarios: files.filter((file) => file.startsWith(`${folder}specs/`)).flatMap((file) => {
        const copied = parseScenarios(old.get(published(file))).map(({ body }) => body);
        return parseScenarios(contents.get(file)).filter(({ body }) => !copied.includes(body)).map((scenario) => ({ ...scenario, file }));
      }),
    };
  });
}

const VALID = {
  lineas: (value) => Number.isSafeInteger(value) && value >= 0,
  minutos: (value) => typeof value === 'number' && value > 0 && value <= 1440,
  rama: (value) => value === null || /^[^\s~^:]+$/.test(value),
  schemaVersion: () => true,
  sensible: (value) => Array.isArray(value) && value.every((item) => typeof item === 'string' && normalizeScope(item) !== ''),
};

export function readPolicy(text = '{}') {
  try {
    const policy = { ...DEFAULT_POLICY, ...JSON.parse(text) };
    const wrong = Object.keys(policy).filter((key) => !VALID[key]?.(policy[key]));
    return wrong.length > 0 ? { invalid: `revisa «${wrong.join('», «')}»`, policy: DEFAULT_POLICY } : { policy };
  } catch (error) {
    return { invalid: error.message, policy: DEFAULT_POLICY };
  }
}

const covers = (change, file) => change.scope.some((scope) => !namesNoFolder(scope) && matchesScope(scope, file));
// Para cubrir hace falta algo pedido y un escenario con título: un alcance solo no dice qué se hace ni cómo se comprueba.
const isComplete = ({ requests, scenarios }) => requests.some(({ dropped, words }) => !dropped && words !== '')
  && scenarios.some(({ title }) => /\p{L}/u.test(title.replace(/\(P\d[^)]*\)/g, '')));

// `uncovered` es lo que ningún cambio cubre; `hint` dice por qué un cambio que nombra esas rutas no las cubre.
function reviewCoverage(uncovered, { declared, hint, moved, policy, since, size }) {
  const product = uncovered.filter(({ file }) => isProduct(file));
  const [names, lines] = [product.map(({ file }) => file), size(product)];
  const findings = [
    ...when(lines > policy.lineas, fail(
      'GATE_UNCOVERED',
      `${since} ${lines} líneas que no están anotadas en ningún pedido (máximo ${policy.lineas}): ${list(names)}.`,
      `dile al agente: «separa lo que yo pedí de lo que no; quita lo segundo y anota lo primero en ${CHANGES}».${hint(names)}${moved ? ' Si solo moviste archivos, haz `git add -A` y repite.' : ''}`,
      names[0],
    )),
    ...when(lines <= policy.lineas && lines > 0 && declared, warn('GATE_OUTSIDE_CHANGE', `Fuera del cambio, dentro del límite: ${list(names)}.`, names[0])),
    ...product.filter(({ repository }) => repository).map(({ file }) => (
      fail('GATE_REPOSITORY', `${file} es otro repositorio y su código no se puede medir aquí.`, 'añade su ruta a «## Alcance» de un cambio, o ignóralo en .gitignore.', file)
    )),
  ];
  for (const entry of uncovered) {
    const { file, previous } = entry;
    const zone = sensitiveZone(file, policy.sensible) ?? (previous && sensitiveZone(previous, policy.sensible));
    // En una pantalla, un retoque pequeño suele ser un color o un texto; en lógica, una línea ya importa.
    const small = zone !== OWN_ZONE && PRESENTATION.test(file) && size([entry]) <= SMALL_TOUCH;
    findings.push(...when(zone, small
      ? warn('GATE_SENSITIVE', `${file} tiene que ver con ${zone}. Son pocas líneas y lo dejo pasar.`, file)
      : fail('GATE_SENSITIVE', `${file} tiene que ver con ${zone}.`, `pide al agente que anote qué cambia y cómo se comprueba, en un cambio de ${CHANGES} con esa ruta en «## Alcance».${hint([file])}`, file)));
  }
  return findings;
}

const reviewScope = ({ id, proposal, scope, unreadScope }) => [
  ...when(scope.length === 0, `${id}: no veo ninguna ruta en «## Alcance», así que no cubre nada.`),
  ...scope.filter(namesNoFolder).map((item) => `${id}: el alcance «${item}» no nombra una carpeta y no cuenta.`),
  ...unreadScope.map((line) => `${id}: esta línea de «## Alcance» no cuenta, porque no le veo una ruta o dice que queda fuera: ${line}`),
].map((text) => warn('GATE_SCOPE_IGNORED', text, proposal));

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
  const { names, off } = testShape(now);
  if (off.includes(title) && !names.includes(title)) return fail('GATE_TEST_DISABLED', `${prefix} cita una prueba desactivada ${cited}.`, 'quita .skip, .todo o el .only de otra prueba, y haz que pase.', file);
  if (!names.includes(title)) return fail('GATE_CLOSURE', `${prefix} cita una prueba que no existe ${cited}.`, 'escribe la prueba, o copia su título exacto.', spec);
  const source = testSource(now, title);
  return when(source && before.includes(source), warn('GATE_TEST_EXISTING', `PARA LA PERSONA: ${prefix} cita una prueba que ya existía y no cambió ${cited}. ¿De verdad comprueba lo que pediste?`, file));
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
      return when(!answered, problem(`${id} no tiene ningún escenario`, `escribe uno cuyo título termine en (${id}), o márcalo (descartado: motivo).`));
    }),
    ...scenarios.flatMap(({ file, proofs, title }) => [
      ...when(proofs.length === 0, problem(`«${title}» no tiene prueba`, 'añade - **PRUEBA** `archivo` :: título, o - **PRUEBA** manual: qué.', file)),
      ...proofs.flatMap((proof) => reviewProof(proof, tests, file, `${change}: «${title}»`)),
    ]),
  ];
}

// Lo que pidió la persona no se borra ni se reescribe sin ella.
function reviewRequests(change, before, after, file) {
  const confirm = 'Si sí, haz el commit; si no, pide que lo devuelvan.';
  const lost = before.filter(({ id }) => !after.some((request) => request.id === id));
  return [
    ...lost.map(({ id, text }) => ask('GATE_REQUEST_LOST', `Desapareció un pedido de «${change}»: ${text}.`, `pide que devuelvan ${id}. Si ya no lo quieres, que lo marquen (descartado: motivo).`, file)),
    ...after.flatMap(({ dropped, id, text, words }) => {
      const old = before.find((request) => request.id === id);
      if (old && old.words !== words) return [ask('GATE_REQUEST_CHANGED', `Cambió un pedido de «${change}»: decía ${old.text} y ahora dice ${text}.`, `¿lo cambiaste tú? ${confirm}`, file)];
      return when(dropped && !old?.dropped, ask('GATE_REQUEST_DROPPED', `${change}: ${id} descartado: ${dropped}.`, `¿estás de acuerdo? ${confirm}`, file));
    }),
  ];
}

function parseManifest(text) {
  try {
    return JSON.parse(text) ?? {};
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
      : ask('GATE_SCRIPT_CHANGED', `En ${file} el comando «${name}» pasó de ${command(before, name)} a ${command(after, name) ?? 'nada'}.`, '¿sigue comprobando lo mismo? Si sí, haz el commit; si no, pide que lo devuelvan.', file))),
  ];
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
    // Cambiar el título no es perderla, si siguen siendo las mismas y comprobando algo.
    const renamed = after.names.length >= before.names.length && after.checked.length >= before.checked.length;
    const report = (names, one, many) => when(names.length > 0, ask(
      'GATE_TEST_REDUCED', `${names.length === 1 ? one : many} ${list(names.map((name) => `«${name}»`), 3)} (${file}).`,
      '¿fue a propósito? Si sí, haz el commit; si no, pide que lo devuelvan.', file,
    ));
    return [
      ...report(renamed ? [] : gone, 'Se quitó la prueba', 'Se quitaron las pruebas'),
      ...report(emptied.filter((name) => !gone.includes(name)), 'Ya no comprueba nada la prueba', 'Ya no comprueban nada las pruebas'),
    ];
  });
}

const checksNothing = (script) => script.split(/&&|\|\||[;&|]/).every((part) => /^(?:exit(?: 0)?|true|:|echo\b.*)?$/.test(part.trim()));
const hidesFailure = (script) => /\|\|\s*(?:true\b|:|echo\b|exit 0)|(?:;|(?<!&)&)\s*(?:true|:|exit 0)\s*$/.test(script);

// Un ajuste suelto sin pruebas solo se avisa. Un cambio declarado tiene que decir cómo se comprueba.
async function runScripts(root, minutes, changes) {
  const manifest = parseManifest(readFiles({ root }, 'worktree', ['package.json']).get('package.json') ?? null);
  const test = command(manifest, 'test');
  const byHand = changes.every(({ scenarios }) => scenarios.every(({ proofs }) => proofs.length > 0 && proofs.every(({ manual }) => manual)));
  const none = 'Este proyecto no tiene pruebas automáticas';
  const hollow = test !== undefined && (checksNothing(test) ? 'no comprueba nada' : hidesFailure(test) && 'esconde los fallos');
  const findings = [
    ...when(test === undefined, byHand
      ? warn('GATE_TEST_MISSING', `${none}. No inventes una: pregunta a la persona si quiere agregarlas.`, 'package.json')
      : fail('GATE_TEST_MISSING', `${none} y un escenario no dice cómo se comprueba a mano.`, 'no inventes una: pregunta a la persona si quiere agregarlas. Si no, escribe en el escenario - **PRUEBA** manual: qué.', 'package.json')),
    ...when(hollow, changes.length > 0
      ? fail('GATE_TEST_HOLLOW', `El comando de pruebas ${hollow}: «${test}».`, 'pon el que corre las pruebas de verdad. Si no hay pruebas, quítalo y dilo.', 'package.json')
      : warn('GATE_TEST_HOLLOW', `El comando de pruebas ${hollow}: «${test}».`, 'package.json')),
  ];
  const failures = [];
  const ran = ['typecheck', 'lint', 'test', 'build'].filter((name) => command(manifest, name) && !(name === 'test' && hollow));
  for (const name of ran) {
    const { failures: seen, status, tail, timedOut } = await runCommand(`npm run -s ${name}`, { cwd: root, timeoutMs: minutes * 60_000 });
    if (status === 0 && !timedOut) continue;
    const silent = tail.length === 0 ? ' No escribió nada.' : '';
    failures.push(name, ...seen);
    findings.push({
      ...(timedOut
        ? fail('GATE_RUN_TIMEOUT', `npm run ${name} no terminó en ${minutes} min y lo corté.${silent}`, `busca qué se queda esperando; si de verdad tarda más, sube «minutos» en ${POLICY}.`)
        : fail('GATE_RUN_FAILED', `npm run ${name} terminó con ${status ?? 'una interrupción'}.${silent}`, 'arréglalo y repite.')),
      salida: tail,
    });
  }
  return { failures, findings, ran };
}

const NOTHING = { base: null, cambios: [], corrio: [], cubiertas: {}, limite: DEFAULT_POLICY.lineas, modo: null, producto: 0, sinCubrir: 0 };

function buildResult(findings, details = NOTHING, { failures = [], verdict } = {}) {
  const fallas = findings.filter((item) => item.arregla);
  const settled = fallas.some((item) => item.arregla === 'persona') ? 'FALTA_PERSONA' : 'FALLA';
  const veredicto = verdict ?? (fallas.length > 0 ? settled : 'PASA');
  const parts = [...fallas.map(({ archivo, codigo }) => `${codigo} ${archivo}`), ...new Set(failures)].sort();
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

// Los archivos que PEOS sembró y siguen iguales no son trabajo de nadie.
function findSeeds(repository, mode, names) {
  const state = '.project-constructor/state.json';
  const seeds = parseManifest(readFiles(repository, mode, [state]).get(state) ?? null).files ?? {};
  const contents = readFiles(repository, mode, names.filter((name) => typeof seeds[name]?.hash === 'string'));
  return new Set([...contents].filter(([name, text]) => sha256(normalizeLf(text)) === seeds[name].hash).map(([name]) => name));
}

function measure(repository, mode, from, files) {
  const sizes = countLines(repository, mode, from, files);
  // Lo que viene de una carpeta que no es producto cuenta entero.
  const outside = files.filter(({ previous }) => previous && !isProduct(previous)).map(({ file }) => file);
  readFiles(repository, mode, outside).forEach((text, file) => sizes.set(file, countText(text)));
  return (entries) => entries.reduce((sum, { file }) => sum + (sizes.get(file) ?? 0), 0);
}

// Lo que ya estaba y este trabajo quita o cambia: pruebas, comandos y pedidos.
function reviewRemovals(repository, mode, commit, files, known) {
  const pairs = files.map(({ file, previous }) => ({ file, source: previous ?? file }))
    .filter(({ file, source }) => isTest(file) || isTest(source) || MANIFEST.test(file) || PROPOSAL.test(source));
  const old = readBlobs(repository, commit, pairs.map(({ source }) => source));
  const current = readFiles(repository, mode, pairs.map(({ file }) => file));
  const texts = pairs.map(({ file, source }) => ({ after: current.get(file) ?? null, before: old.get(source) ?? null, file, source }));
  return [
    ...texts.filter(({ file }) => MANIFEST.test(file)).flatMap(({ after, before, file }) => reviewManifest(file, before, after)),
    ...reviewTests(texts.filter(({ file, source }) => isTest(file) || isTest(source))),
    ...texts.filter(({ source }) => PROPOSAL.test(source)).flatMap(({ before, source }) => {
      const id = source.match(PROPOSAL)[1];
      return reviewRequests(id, parseProposal(before ?? '').requests, known.find((change) => change.id === id)?.requests ?? [], source);
    }),
  ];
}

async function review({ base: requested = null, changeId = null, closure = false, run = false, staged = false, targetRoot }) {
  if (staged && requested !== null) {
    throw cannotCompare('GATE_MODE_CONFLICT', '--staged y --base no van juntos.', 'Usa --staged al hacer commit y --base en la CI.');
  }
  const mode = requested !== null ? 'base' : staged ? 'staged' : 'worktree';
  const repository = openRepository(targetRoot);
  const policyAt = (commit) => readBlobs(repository, commit, [POLICY]).get(POLICY);
  const base = findBase(repository, requested, (commit) => (
    readPolicy(policyAt(commit) ?? readFiles(repository, 'worktree', [POLICY]).get(POLICY)).policy.rama
  ));
  if (base === null) {
    if (!closure && !run && changeId === null) return buildResult([warn('GATE_FIRST_COMMIT', 'Primer commit: no hay nada con qué comparar.')]);
    throw cannotCompare('GATE_FIRST_COMMIT', 'Todavía no hay ningún commit con qué comparar.', 'Haz el primer commit y repite.');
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
  const { invalid, policy } = readPolicy(policyAt(base.tip)); // Subir el límite en la propuesta no sirve para pasar.
  const proposed = readPolicy(readFiles(repository, mode, [POLICY]).get(POLICY));
  const known = readChanges(repository, mode, branch, base.commit);
  const asked = known.filter(({ id }) => id === changeId);
  if (changeId !== null && asked.length === 0) {
    throw cannotCompare('GATE_CHANGE_MISSING', `No encuentro el cambio «${changeId}» en ${CHANGES}.`, `Cambios que veo: ${list(known.map(({ id }) => id)) || 'ninguno'}.`);
  }
  // Un cambio cuenta solo si este trabajo lo actualiza: uno viejo no puede cubrir código que nadie anotó.
  const touched = ({ folder }) => branch.some(({ file }) => file.startsWith(folder));
  const changes = known.filter((change) => touched(change) || asked.includes(change));
  const covering = changes.filter((change) => touched(change) && isComplete(change));
  const uncovered = ({ file }) => !covering.some((change) => covers(change, file));
  const hint = (names) => known.filter((change) => !covering.includes(change) && names.some((file) => covers(change, file))).map((change) => (
    ` «${change.id}» cubre esta ruta, pero ${touched(change) ? 'le falta un pedido o un escenario nuevo con título' : 'este trabajo no lo actualiza: marca en su tasks.md lo que avanzaste o anota ahí el pedido'}.`
  )).join('');
  const product = files.filter(({ file }) => isProduct(file));
  const size = measure(repository, mode, from, files);
  const total = mode === 'staged' && ahead ? measure(repository, mode, base.commit, branch)(branch.filter((entry) => isProduct(entry.file) && uncovered(entry))) : 0;
  const cited = changes.flatMap(({ scenarios }) => scenarios.flatMap(({ proofs }) => proofs.flatMap(({ file }) => file ?? [])));
  // Un commit vacío o solo de documentación no tiene nada que cerrar. Para saber si un cambio terminó está --cambio.
  const nothing = closure && changeId === null && product.length === 0;
  const closing = closure && !nothing ? changes : asked;
  const citedNow = readFiles(repository, mode, closing.length > 0 ? cited : []);
  const citedBefore = readBlobs(repository, base.commit, [...citedNow.keys()]);
  const tests = (file) => ({ before: citedBefore.get(file), now: citedNow.get(file) });
  const findings = [
    // Avisa sin bloquear: el PR que la repara también se compara contra la rama rota.
    ...when(invalid, warn('GATE_POLICY_INVALID', `${POLICY} de la rama base no es válido; uso ${policy.lineas} líneas y ninguna ruta propia (${invalid}).`, POLICY)),
    ...when(proposed.invalid, fail('GATE_POLICY_INVALID', `${POLICY} no es válido: ${proposed.invalid}.`, 'corrígelo antes de fusionar.', POLICY)),
    ...reviewCoverage(files.filter(uncovered), {
      declared: covering.length > 0, hint, moved: files.some((entry) => entry.untracked) && files.some(({ status }) => status === 'D'), policy, since: mode === 'staged' ? 'En este commit hay' : `Desde ${base.name} cambiaron`, size,
    }),
    ...when(total > policy.lineas, warn('GATE_BRANCH_TOTAL', `En esta rama llevas ${total} de ${policy.lineas} líneas sin anotar; la CI lo pedirá al unir.`)),
    ...changes.flatMap(reviewScope),
    // «No hay nada que revisar» no es «terminado», y escribir la propuesta no es hacer el trabajo.
    ...asked.filter((change) => !branch.some(({ file, previous }) => !file.startsWith(CHANGES) && (covers(change, file) || (previous && covers(change, previous)))))
      .map(({ id, proposal }) => fail('GATE_NO_WORK', `${id}: nada de su «## Alcance» cambió.`, 'haz el trabajo del cambio, o corrige las rutas de «## Alcance».', proposal)),
    ...closing.flatMap((change) => reviewClosure(change, tests)),
    ...when(nothing, warn('GATE_NOTHING_TO_CLOSE', 'No cambió código de producto: no hay nada que cerrar.')),
  ];

  // Un .skip lo quita el agente; mientras siga ahí no se puede saber si además falta algo.
  const disabled = new Set(findings.filter(({ codigo }) => codigo === 'GATE_TEST_DISABLED').map(({ archivo }) => archivo));
  // Frente al último commit aún se puede decidir; lo que ya tiene commit se decidió, salvo un pedido que falta.
  const undecided = mode === 'worktree' ? reviewRemovals(repository, mode, base.head, pending, known).filter(({ arregla }) => arregla) : [];
  const decided = reviewRemovals(repository, mode, from, files, known)
    .filter(({ texto }) => !undecided.some((item) => item.texto === texto))
    .map((item) => (item.codigo === 'GATE_REQUEST_LOST' ? item : forThePerson(item)));
  findings.push(...[...undecided, ...decided].filter(({ archivo }) => !disabled.has(archivo)));

  const control = files.filter(({ file, previous }) => CONTROL.some((pattern) => pattern.test(file) || pattern.test(previous))).map(({ file }) => file);
  const dirty = mode === 'base' || (run && staged) ? splitNul(repository.git(['status', '--porcelain', '--no-renames', '-z'])) : [];
  const skip = run && files.every(({ file }) => NOT_CODE.some((pattern) => pattern.test(file)));
  const execution = run && !skip ? await runScripts(repository.root, policy.minutos, changes) : { findings: [], ran: [] };
  findings.push(
    ...when(control.length > 0, warn('GATE_CONTROL', `CONTROL MODIFICADO: ${list(control)}. Revísalo antes de fusionar.`, control[0])),
    ...when(base.onItself, warn('GATE_COMMITTED_UNSEEN', `Estás en ${base.name} y no hay remoto: lo que ya tiene commit no lo reviso.`)),
    ...when(dirty.some((entry) => mode === 'base' || entry[1] !== ' '), warn('GATE_UNCOMMITTED', `Hay trabajo sin commit y esta revisión no lo mira${run ? ', aunque los comandos corrieron con él' : ''}.`)),
    ...when(skip, warn('GATE_RUN_SKIPPED', 'No cambió código: no corrí ningún comando.')),
    ...execution.findings,
  );
  // Quitar una prueba o cambiar un comando a veces es legítimo: detiene el trabajo en curso, no el commit ni la CI.
  return buildResult(mode === 'worktree' ? findings : findings.map(forThePerson), {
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
    ...when(base, `${producto} archivo(s) de producto`, `${sinCubrir} de ${limite} líneas sin anotar`),
    ...when(base, `cambios: ${cambios.map((id) => (id in cubiertas ? `${id} cubre ${cubiertas[id]} líneas` : id)).join(', ') || 'ninguno'}`),
    ...when(corrio.length > 0, `corrió: ${corrio.join(', ')}`),
    ...when(base, `contra ${base?.name} ${base?.commit.slice(0, 7)}`),
    ...when(huella, `huella ${huella}`),
  ].join(' · ');
  return `${[...failures, ...avisos.map(({ texto }) => `AVISO ${texto}`), summary].map(clean).join('\n')}\n`;
}
