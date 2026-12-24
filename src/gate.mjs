import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ConstructorError } from './errors.mjs';
import {
  cannotCompare, changedFiles, countLines, findBase, openRepository, readBlobs, readFiles, runCommand, splitNul,
} from './gate-git.mjs';
import { sha256 } from './hash.mjs';

// La regla: el código que ningún cambio declarado cubre debe caber en `lineas` y no tocar zona sensible.
// Todo se calcula del diff de git; nadie lo declara. docs/CLI_GUIDE.md dice lo que esto no puede ver.

// Para un bucle, solo 0 es «terminado».
const EXIT = Object.freeze({ PASA: 0, FALLA: 1, NO_EVALUADA: 2, FALTA_PERSONA: 3 });
const POLICY = '.project-os/gate.json';
const DEFAULT_POLICY = Object.freeze({ lineas: 80, minutos: 10, sensible: [] });
const CHANGES = 'openspec/changes/';
const ARCHIVE = `${CHANGES}archive/`;
const RUN_SCRIPTS = ['typecheck', 'lint', 'test', 'build'];
const RUN_TAIL_LINES = 40;

const ASSET = /\.(?:png|jpe?g|gif|webp|avif|ico|svg|woff2?|ttf|otf|eot|mp3|wav|ogg|mp4|webm|mov|pdf|glb)$/i;
const DOCUMENT = /^(?:openspec|docs)\/|\.(?:md|mdx|txt)$/i;
const TEST = /(?:^|\/)(?:tests?|__tests__|e2e|fixtures?)\/|\.(?:test|spec)\./i;
const CODE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|cs|php|swift|dart|exs?)$/i;
// Se enumera lo que NO es producto: una carpeta con nombre inesperado cuenta como código, no se escapa.
const NOT_PRODUCT = [
  ASSET,
  DOCUMENT,
  TEST,
  /^\.(?:project-os|project-constructor|claude|cursor|codex|opencode|agents)\/|^(?:\.mcp|opencode)\.json$/,
  /^\.github\/(?!workflows\/|actions\/)/,
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum)$|\.(?:lock|snap)$/i,
  /(?:^|\/)(?:package\.json|LICENSE|NOTICE|CODEOWNERS|\.gitignore|\.gitattributes|\.editorconfig|\.nvmrc)$/,
];
// Se buscan como palabras sueltas de la ruta: `AuthForm.tsx` y `lib/auth.ts` sí, `author.ts` no.
const SENSITIVE = {
  datos: /\b(?:migrations?|prisma|drizzle|supabase|firestore|sql|rules)\b/,
  acceso: /\b(?:o?auth|login|sessions?|sesion(?:es)?|middleware|permissions?|permisos?|rol(?:e?s)?|role|rls)\b/,
  dinero: /\b(?:payments?|billing|checkout|stripe|paypal|pagos?|cobros?)\b/,
};
const CONTROL = [
  /^\.github\/(?:workflows|actions)\//,
  /^\.project-os\/(?:gate|profiles)\.json$/,
  /^\.claude\/(?:settings(?:\.local)?\.json$|hooks\/)/,
  /^\.(?:codex|cursor)\/hooks\.json$/,
  /^\.(?:githooks|husky)\//,
];
const DISABLED_TEST = /^\s*(?:\/\/|\/?\*|#)|\b(?:it|test|describe)\.(?:skip|todo)\b|\bx(?:it|test|describe)\b|\b(?:skip|todo)\s*:\s*(?:true\b|['"`])/;
const ONLY_TEST = /(?:^|;)\s*(?:it|test|describe)(?:\.only\b|\(.*\bonly\s*:\s*true\b)/m;

// Una falla la arregla el agente o necesita a la persona. Un aviso no frena nada.
const fail = (codigo, texto, accion, archivo = null) => ({ accion, archivo, arregla: 'agente', codigo, texto });
const ask = (codigo, texto, accion, archivo = null) => ({ accion, archivo, arregla: 'persona', codigo, texto });
const warn = (codigo, texto, archivo = null) => ({ archivo, codigo, texto });
const list = (names, limit = 6) => (
  names.slice(0, limit).join(', ') + (names.length > limit ? ` y ${names.length - limit} más` : '')
);

// --- Rutas -----------------------------------------------------------------------------------------------

export const isProduct = (file) => !NOT_PRODUCT.some((pattern) => pattern.test(file));
const isControl = (file) => CONTROL.some((pattern) => pattern.test(file));

export function sensitiveZone(file, ownPatterns = []) {
  if (ownPatterns.some((pattern) => matchesScope(pattern, file))) return 'una ruta sensible del proyecto';
  if (!isProduct(file)) return null;
  const words = file.normalize('NFD').replace(/\p{M}/gu, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  return Object.keys(SENSITIVE).find((zone) => SENSITIVE[zone].test(words)) ?? null;
}

// Comodines sin expresiones regulares: el patrón lo escribe el propio PR y no debe poder colgar la CI.
function matchWildcard(pattern, text, star, equal) {
  let [p, t, starAt, resume] = [0, 0, -1, 0];
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === star) {
      [starAt, resume] = [p, t];
      p += 1;
    } else if (p < pattern.length && equal(pattern[p], text[t])) {
      p += 1;
      t += 1;
    } else if (starAt >= 0) {
      resume += 1;
      [p, t] = [starAt + 1, resume];
    } else {
      return false;
    }
  }
  return pattern.slice(p).every((item) => item === star);
}

const matchSegment = (pattern, segment) => (
  matchWildcard([...pattern], [...segment], '*', (left, right) => left === right)
);

export const normalizeScope = (raw) => (
  raw.trim().replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '').replace(/\/+$/, '').normalize('NFC')
);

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

// `src/**`, `app/**` o `apps/web/src/**` sí valen, pero dejan pasar casi todo el producto.
export function coversWholeRoot(scope, files) {
  const segments = normalizeScope(scope).split('/');
  const wildcard = segments.findIndex((segment) => segment.includes('*'));
  const folder = wildcard < 0 ? segments : segments.slice(0, wildcard);
  return files.some((file) => matchesScope(scope, file) && file.startsWith(`${folder.join('/')}/`))
    && (folder.length === 1
      || (folder.length === 2 && ['apps', 'packages'].includes(folder[0]))
      || ['src', 'app', 'lib'].includes(folder.at(-1)));
}

// --- Cambio de OpenSpec ----------------------------------------------------------------------------------

const visibleMarkdown = (text) => text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
  .replace(/<!--[\s\S]*?-->/g, '').replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, '');

function section(markdown, title) {
  const blocks = markdown.split(/^(?=#{1,2}\s)/m);
  const block = blocks.find((item) => item.split('\n')[0].trim().toLowerCase() === `## ${title}`);
  return block?.split('\n').slice(1) ?? [];
}

function parseRequest(line) {
  const text = line.replaceAll('**', '').trim();
  const [, id, rest] = text.match(/^(P\d+)\b(.*)$/) ?? [null, null, text];
  // El motivo se busca fuera de las palabras de la persona, que van entre comillas.
  const dropped = rest.replace(/«[^»]*»|"[^"]*"/g, '').match(/descartado:([^()]*)/i)?.[1].trim() || null;
  return { dropped, empty: !/[\p{L}\p{N}]/u.test(rest), id, text };
}

export function parseProposal(text) {
  const markdown = visibleMarkdown(text);
  return {
    requests: section(markdown, 'pedido').flatMap((line) => {
      const item = line.match(/^[-*+]\s+(.+)$/)?.[1];
      return item ? [parseRequest(item)] : [];
    }),
    // Solo cuentan las rutas con las que empieza la viñeta: «- Fuera: `src/auth`» no amplía el alcance.
    scope: section(markdown, 'alcance').flatMap((line) => {
      const paths = line.match(/^\s*[-*+]\s+((?:`[^`]+`(?:\s*(?:,|y)\s*)?)+)/)?.[1] ?? '';
      return [...paths.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    }),
  };
}

function parseProof(text) {
  const manual = text.match(/^manual:\s*(\S.*)$/i)?.[1];
  const [, file, title] = text.match(/^`([^`]+)`\s*::\s*(\S.*)$/) ?? [];
  if (manual) return { manual };
  return file
    ? { file: normalizeScope(file), title: title.trim().replace(/^[`'"«](.+)[`'"»]$/, '$1') }
    : { invalid: text };
}

export function parseScenarios(text) {
  const kept = visibleMarkdown(text).split(/^(?=## )/m).filter((part) => !/^## REMOVED/i.test(part)).join('');
  return kept.split(/^#### Scenario:/m).slice(1).map((block) => {
    const [title, ...lines] = block.split(/^#{1,4}\s/m)[0].split('\n');
    const groups = [...title.matchAll(/\((P\d+(?:\s*[,y]\s*P\d+)*)\)/g)];
    return {
      proofs: lines.flatMap((line) => line.match(/^\s*[-*+]\s+\*\*PRUEBA\*\*:?\s*(.+)$/)?.[1] ?? [])
        .map((proof) => parseProof(proof.trim())),
      requests: groups.flatMap((match) => match[1].match(/P\d+/g)),
      title: title.trim(),
    };
  });
}

// `contents` relaciona cada proposal.md y spec.md con su texto.
export function buildChanges(contents) {
  const files = [...contents.keys()].sort();
  return files.filter((file) => /^openspec\/changes\/(?:archive\/)?[^/]+\/proposal\.md$/.test(file)).map((proposal) => {
    const folder = proposal.slice(0, -'proposal.md'.length);
    return {
      folder,
      id: folder.split('/').at(-2).replace(/^\d{4}-\d{2}-\d{2}-/, ''),
      proposal,
      ...parseProposal(contents.get(proposal)),
      scenarios: files.filter((file) => file.startsWith(`${folder}specs/`))
        .flatMap((file) => parseScenarios(contents.get(file)).map((scenario) => ({ ...scenario, file }))),
    };
  });
}

function changeFiles({ git }, mode, files) {
  const tracked = mode === 'base'
    ? git(['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', CHANGES])
    : git(['ls-files', '-z', '--', CHANGES]);
  // Un cambio archivado cubre solo si se archiva aquí: ampliar uno viejo no declara nada.
  const archivedHere = files.filter(({ file, previous, status }) => (
    file.startsWith(ARCHIVE) && file.endsWith('/proposal.md') && 'AR'.includes(status) && !previous?.startsWith(ARCHIVE)
  )).map(({ file }) => file.slice(0, -'proposal.md'.length));
  return splitNul(tracked).concat(files.map(({ file }) => file)).filter((file) => (
    file.startsWith(CHANGES) && /\/(?:proposal|spec)\.md$/.test(file)
    && (!file.startsWith(ARCHIVE) || archivedHere.some((folder) => file.startsWith(folder)))
  ));
}

// --- Regla principal -------------------------------------------------------------------------------------

export function parsePolicy(text) {
  const value = text === null ? {} : JSON.parse(text);
  const { lineas, minutos, schemaVersion, sensible, ...unknown } = { ...DEFAULT_POLICY, ...value };
  if (
    Object.prototype.toString.call(value) !== '[object Object]' || Object.keys(unknown).length > 0
    || !Number.isSafeInteger(lineas) || lineas < 0
    || typeof minutos !== 'number' || !(minutos > 0 && minutos <= 1440)
    || !Array.isArray(sensible) || !sensible.every((item) => typeof item === 'string' && normalizeScope(item) !== '')
  ) {
    throw new Error('«lineas» es un número entero, «minutos» un número hasta 1440 y «sensible» una lista de rutas; no hay más campos');
  }
  return { lineas, minutos, sensible };
}

function loadPolicy(baseText, proposedText) {
  const findings = [];
  let policy = DEFAULT_POLICY;
  try {
    policy = parsePolicy(baseText);
  } catch (error) {
    // Avisa sin bloquear: el PR que lo repara también se compara contra la rama rota.
    findings.push(warn('GATE_POLICY_INVALID', `${POLICY} de la rama base no es válido; uso ${policy.lineas} líneas y ninguna ruta propia (${error.message}).`, POLICY));
  }
  try {
    parsePolicy(proposedText);
  } catch (error) {
    findings.push(fail('GATE_POLICY_INVALID', `${POLICY} no es válido: ${error.message}.`, 'corrígelo antes de fusionar.', POLICY));
  }
  return { findings, policy };
}

const covers = (change, file) => (
  change.scope.some((scope) => !namesNoFolder(scope) && matchesScope(scope, file))
);

export function uncoveredFiles(files, changes) {
  return files.filter(({ file }) => isProduct(file) && !changes.some((change) => covers(change, file)));
}

export function reviewCoverage({ changes, files, lines, policy }) {
  const uncovered = uncoveredFiles(files, changes);
  const names = uncovered.map(({ file }) => file);
  const findings = [];
  if (lines > policy.lineas) {
    const moved = files.some((entry) => entry.untracked) && files.some((entry) => entry.status === 'D');
    findings.push(fail(
      'GATE_UNCOVERED',
      `${lines} líneas que ningún cambio cubre (máximo ${policy.lineas}): ${list(names)}.`,
      `quítalas, o añade su ruta a «## Alcance» de un cambio en ${CHANGES}.${moved ? ' Si solo moviste archivos, haz `git add -A` y repite.' : ''}`,
      names[0],
    ));
  } else if (names.length > 0 && changes.length > 0) {
    findings.push(warn('GATE_OUTSIDE_CHANGE', `Fuera del cambio, dentro del límite: ${list(names)}.`, names[0]));
  }
  for (const { file } of uncovered.filter((entry) => entry.repository)) {
    findings.push(fail('GATE_REPOSITORY', `${file} es otro repositorio y su código no se puede medir aquí.`, 'añade su ruta a «## Alcance» de un cambio, o ignóralo en .gitignore.', file));
  }
  for (const { file, previous } of files) {
    const zone = sensitiveZone(file, policy.sensible) ?? (previous && sensitiveZone(previous, policy.sensible));
    if (zone && !changes.some((change) => change.scenarios.length > 0 && covers(change, file))) {
      findings.push(fail('GATE_SENSITIVE', `${file} toca ${zone} y ningún cambio con escenarios lo cubre.`, 'abre un cambio con spec, sea del tamaño que sea, con esa ruta en «## Alcance».', file));
    }
  }
  return findings;
}

export function reviewScopes(changes, files) {
  const product = files.map(({ file }) => file).filter(isProduct);
  return changes.flatMap(({ id, proposal, scope }) => scope.flatMap((item) => {
    if (namesNoFolder(item)) {
      return [warn('GATE_SCOPE_IGNORED', `${id}: el alcance «${item}» no nombra una carpeta y no cuenta.`, proposal)];
    }
    return coversWholeRoot(item, product)
      ? [warn('GATE_SCOPE_BROAD', `${id}: el alcance «${item}» cubre una carpeta entera; ahí no puedo ver código que nadie pidió.`, proposal)]
      : [];
  }));
}

// --- Cierre: pedido, escenario, prueba -------------------------------------------------------------------

function reviewProof({ invalid, file, manual, title }, contents, { file: spec }, prefix) {
  if (manual) return warn('GATE_MANUAL', `SIN PROBAR POR MÁQUINA: ${prefix}: ${manual}.`, spec);
  if (invalid) return fail('GATE_CLOSURE', `${prefix} tiene una PRUEBA mal escrita (${invalid}).`, 'usa - **PRUEBA** `archivo` :: título, o - **PRUEBA** manual: qué.', spec);
  const cited = `(${file} :: ${title})`;
  if (DOCUMENT.test(file) || ASSET.test(file)) return fail('GATE_CLOSURE', `${prefix} cita un documento, no una prueba ${cited}.`, 'cita el archivo de la prueba.', spec);
  const text = contents.get(file) ?? '';
  const matches = text.split('\n').filter((line) => line.includes(title));
  if (matches.length === 0) return fail('GATE_CLOSURE', `${prefix} cita una prueba que no existe ${cited}.`, 'escribe la prueba o corrige la cita.', spec);
  return matches.every((line) => DISABLED_TEST.test(line)) || ONLY_TEST.test(text)
    ? fail('GATE_TEST_DISABLED', `${prefix} cita una prueba desactivada, o su archivo usa .only ${cited}.`, 'quita .skip, .todo, .only o el comentario, y haz que pase.', file)
    : null;
}

export function reviewClosure(change, contents) {
  const findings = [];
  const problem = (message, action, file = change.proposal) => (
    findings.push(fail('GATE_CLOSURE', `${change.id}: ${message}.`, action, file))
  );
  if (change.requests.length === 0) {
    problem('falta «## Pedido»', 'escribe lo que pidió la persona, con sus palabras: - P1: «…».');
  }
  change.requests.forEach(({ dropped, empty, id, text }, index) => {
    if (id === null) {
      problem(`«${text}» no tiene número en «## Pedido»`, 'empieza cada viñeta con P1:, P2:…');
    } else if (change.requests.findIndex((request) => request.id === id) < index) {
      problem(`${id} está repetido`, 'usa un número distinto para cada cosa pedida.');
    } else if (dropped) {
      findings.push(warn('GATE_REQUEST_DROPPED', `${change.id}: ${id} descartado: ${dropped}.`, change.proposal));
    } else if (empty) {
      problem(`${id} está vacío`, 'copia lo que pidió la persona.');
    } else if (!change.scenarios.some((scenario) => scenario.requests.includes(id))) {
      problem(`${id} no tiene ningún escenario`, `escribe uno cuyo título termine en (${id}), o márcalo (descartado: motivo).`);
    }
  });
  for (const scenario of change.scenarios) {
    if (scenario.proofs.length === 0) {
      problem(`«${scenario.title}» no tiene prueba`, 'añade - **PRUEBA** `archivo` :: título, o - **PRUEBA** manual: qué.', scenario.file);
    }
    const prefix = `${change.id}: «${scenario.title}»`;
    findings.push(...scenario.proofs.map((proof) => reviewProof(proof, contents, scenario, prefix)).filter(Boolean));
  }
  return findings;
}

// Con --cambio, «no hay nada que revisar» no es «terminado».
function reviewWork(change, files, base) {
  return files.some(({ file, previous }) => covers(change, file) || (previous && covers(change, previous)))
    ? []
    : [fail('GATE_NO_WORK', `${change.id}: nada de su «## Alcance» cambió${base.name ? ` respecto a ${base.name}` : ''}.`, 'haz el trabajo del cambio, o corrige las rutas de «## Alcance».', change.proposal)];
}

// --- Controles que un agente podría aflojar para pasar ---------------------------------------------------

function parseManifest(text) {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

export function reviewManifest(file, beforeText, afterText) {
  const [before, after] = [parseManifest(beforeText), parseManifest(afterText)];
  const names = (manifest) => ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
    .flatMap((key) => Object.keys(manifest[key] ?? {}));
  const added = [...new Set(names(after))].filter((name) => !names(before).includes(name));
  const scripts = Object.keys(before.scripts ?? {}).filter((name) => (
    /^(?:pre|post)?(?:typecheck|lint|test|build)(?::|$)/.test(name) && before.scripts[name] !== after.scripts?.[name]
  ));
  return [
    ...(added.length > 0 ? [warn('GATE_DEPENDENCIES', `Dependencias nuevas: ${list(added, 12)}.`, file)] : []),
    ...(scripts.length > 0 ? [ask('GATE_SCRIPT_CHANGED', `${file} cambia el script ${list(scripts)}.`, 'mira si sigue comprobando lo mismo; si está bien, continúa con el commit.', file)] : []),
  ];
}

// Cuenta pruebas activas y comprobaciones, sin comentarios. Es una señal, no un análisis del código.
export function testShape(text) {
  const code = (text ?? '').replace(/^\s*(?:\/\/|\/?\*|#).*$/gm, '');
  const called = [...code.matchAll(/\b(?:it|test)((?:\.\w+)*)\s*\(\s*(['"`])((?:\\.|(?!\2).)*)\2/g)]
    .filter((match) => !/skip|todo/.test(match[1])).map((match) => match[3]);
  const defined = [...code.matchAll(/^\s*(?:async\s+)?(?:def|func|fn)\s+(test\w*)/gim)].map((match) => match[1]);
  const checks = code.match(/\b(?:expect|assert\w*|should)\b|\.(?:\w*[eE]qual\w*|ok|match|throws|rejects|to[A-Z]\w*)\s*\(/g) ?? [];
  return { checks: checks.length, names: [...called, ...defined], only: ONLY_TEST.test(code) };
}

// `tests` lleva el texto anterior (null si es nuevo) y el actual (null si se borró) de cada archivo de prueba.
export function reviewTests(tests) {
  const shapes = tests.map(({ after, before, file }) => ({ after: testShape(after), before: testShape(before), file }));
  const everywhere = new Set(shapes.flatMap(({ after }) => after.names));
  const total = (key) => shapes.reduce((sum, shape) => sum + shape[key].checks, 0);
  const sameChecks = total('after') >= total('before');
  return shapes.flatMap(({ after, before, file }) => {
    const lost = before.names.filter((name) => !after.names.includes(name));
    const gone = lost.filter((name) => !everywhere.has(name));
    if (lost.length > 0 && gone.length === 0 && sameChecks) return []; // Se movieron a otro archivo de prueba.
    const names = list(gone.map((name) => `«${name}»`), 3);
    if (after.names.length < before.names.length || after.checks < before.checks || (after.only && !before.only)) {
      return [ask('GATE_TEST_REDUCED', `${file} perdió pruebas o comprobaciones que ya existían${names && `: ${names}`}.`, 'confirma que sobraban, o pide que las devuelva; si está bien, continúa con el commit.', file)];
    }
    return names ? [warn('GATE_TEST_REPLACED', `${file} ya no tiene ${names}.`, file)] : [];
  });
}

// --- Scripts del proyecto --------------------------------------------------------------------------------

async function runScripts({ git, root }, mode, minutes) {
  const manifest = path.join(root, 'package.json');
  const scripts = existsSync(manifest) ? parseManifest(readFileSync(manifest, 'utf8')).scripts ?? {} : {};
  const findings = scripts.test ? [] : [
    fail('GATE_TEST_MISSING', 'package.json no tiene script «test»: --run no puede probar nada.', 'añade el comando que corre tus pruebas.', 'package.json'),
  ];
  const pending = mode === 'worktree' ? [] : splitNul(git(['status', '--porcelain', '--no-renames', '-z']));
  if (pending.some((entry) => mode === 'base' || entry[1] !== ' ')) {
    findings.push(warn('GATE_RUN_DIRTY', 'Los comandos corrieron sobre tu carpeta, que tiene cambios fuera de esta revisión.'));
  }
  const ran = RUN_SCRIPTS.filter((name) => scripts[name]);
  for (const name of ran) {
    const { status, tail, timedOut } = await runCommand(`npm run -s ${name}`, {
      cwd: root, tailLines: RUN_TAIL_LINES, timeoutMs: minutes * 60_000,
    });
    if (timedOut) {
      findings.push({ ...fail('GATE_RUN_TIMEOUT', `npm run ${name} no terminó en ${minutes} min y lo corté.`, `busca qué se queda esperando; si de verdad tarda más, sube «minutos» en ${POLICY}.`), salida: tail });
    } else if (status !== 0) {
      findings.push({ ...fail('GATE_RUN_FAILED', `npm run ${name} terminó con ${status ?? 'una interrupción'}.`, 'arréglalo y repite.'), salida: tail });
    }
  }
  return { findings, ran };
}

// --- Resultado -------------------------------------------------------------------------------------------

// Quita lo que cambia entre dos corridas iguales: colores, tiempos, fechas, rutas absolutas y números de línea.
export function stableText(text, root = '') {
  const folder = root && root.split(/[\\/]+/).map((part) => part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('[\\\\/]+');
  return (folder ? text.replace(new RegExp(`(?:file:/+)?${folder}`, 'giu'), '.') : text)
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?|\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '<hora>')
    .replace(/(duration_ms\W+)[\d.]+/g, '$1<tiempo>')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:ms|µs|s|m|min|seconds?)\b/g, '<tiempo>')
    .replace(/(?<![\w.<])(?:file:\/+)?(?:[A-Za-z]:[\\/]|\/(?:home|Users|tmp|var|private|opt|root)\/)[^\s'"():]*/g, '<ruta>')
    .replace(/:\d+:\d+\b/g, '');
}

function fingerprint(failures, root) {
  if (failures.length === 0) return null;
  // Las pruebas en paralelo salen en cualquier orden: se comparan las líneas ordenadas.
  const parts = failures.map(({ archivo, codigo, salida = [], texto }) => (
    [codigo, archivo, stableText(texto, root), ...salida.map((line) => stableText(line, root).trim()).sort()].join('\n')
  ));
  return sha256(parts.sort().join('\n\n')).slice(0, 12);
}

function buildResult(findings, details, { root = '', verdict = null } = {}) {
  const fallas = findings.filter((item) => item.arregla);
  const settled = fallas.some((item) => item.arregla === 'persona') ? 'FALTA_PERSONA' : 'FALLA';
  const veredicto = verdict ?? (fallas.length > 0 ? settled : 'PASA');
  return {
    ...details,
    avisos: findings.filter((item) => !item.arregla),
    command: 'gate',
    exitCode: EXIT[veredicto],
    fallas,
    huella: fingerprint(fallas, root),
    mutationPerformed: false,
    veredicto,
  };
}

async function review({ base: requested, changeId, closure, run, staged, targetRoot }) {
  if (staged && requested !== null) {
    throw cannotCompare('GATE_MODE_CONFLICT', '--staged y --base no van juntos.', 'Usa --staged al hacer commit y --base en la CI.');
  }
  const mode = requested !== null ? 'base' : staged ? 'staged' : 'worktree';
  const repository = openRepository(targetRoot);
  const base = findBase(repository, requested);
  const files = changedFiles(repository, mode, base);

  const manifests = files.map(({ file }) => file).filter((file) => /(?:^|\/)package\.json$/.test(file));
  const tests = files.filter(({ file, previous }) => [file, previous ?? file].some((name) => TEST.test(name) && CODE.test(name)));
  const current = readFiles(repository, mode, [
    POLICY, ...manifests, ...tests.map(({ file }) => file), ...changeFiles(repository, mode, files),
  ]);
  // El límite sale de la punta de la rama base: subirlo en la propuesta no sirve para pasar.
  const policyAtBase = `${base.tip}:${POLICY}`;
  const atBase = ({ file, previous }) => `${base.commit}:${previous ?? file}`;
  const before = base.commit === null ? new Map() : readBlobs(repository, [
    policyAtBase, ...manifests.map((file) => atBase({ file })), ...tests.filter(({ status }) => status !== 'A').map(atBase),
  ].filter((name) => !name.includes('\n')));
  const { findings, policy } = loadPolicy(before.get(policyAtBase) ?? null, current.get(POLICY) ?? null);

  const product = files.filter(({ file }) => isProduct(file));
  const known = buildChanges(current);
  const requestedChanges = known.filter(({ id }) => id === changeId);
  if (changeId !== null && requestedChanges.length === 0) {
    throw cannotCompare('GATE_CHANGE_MISSING', `No encuentro el cambio «${changeId}» en ${CHANGES}.`, `Cambios que veo: ${list(known.map(({ id }) => id)) || 'ninguno'}.`);
  }
  const changes = known.filter((change) => requestedChanges.includes(change)
    || files.some(({ file, previous }) => file.startsWith(change.folder) || previous?.startsWith(change.folder))
    || product.some(({ file }) => covers(change, file)));
  // Lo que viene de una carpeta que no es producto cuenta entero.
  const uncovered = uncoveredFiles(files, changes)
    .map((entry) => ({ ...entry, previous: entry.previous && isProduct(entry.previous) ? entry.previous : null }));
  const lines = base.commit === null ? 0 : countLines(repository, mode, base, uncovered);
  if (base.commit === null) {
    findings.push(warn('GATE_FIRST_COMMIT', `Primer commit: ${product.length} archivo(s) de producto, sin nada con qué comparar.`));
  } else {
    findings.push(...reviewCoverage({ changes, files, lines, policy }));
  }
  findings.push(...reviewScopes(changes, files), ...requestedChanges.flatMap((change) => reviewWork(change, files, base)));

  const closing = closure ? changes : requestedChanges;
  const cited = closing.flatMap((change) => change.scenarios.flatMap((scenario) => scenario.proofs.flatMap((proof) => proof.file ?? [])));
  const citedTests = readFiles(repository, mode, cited);
  findings.push(...closing.flatMap((change) => reviewClosure(change, citedTests)));
  if (closure && changeId === null && files.length === 0) {
    findings.push(fail('GATE_NO_WORK', 'No hay ningún cambio que cerrar: la carpeta está igual que la rama principal.', 'haz el trabajo; con --cambio <id> digo qué le falta a ese cambio.'));
  }

  findings.push(...manifests.flatMap((file) => reviewManifest(file, before.get(atBase({ file })) ?? null, current.get(file) ?? null)));
  // Un .skip lo quita el agente; mientras siga ahí no se puede saber si además falta algo.
  const disabled = new Set(findings.filter(({ codigo }) => codigo === 'GATE_TEST_DISABLED').map(({ archivo }) => archivo));
  findings.push(...reviewTests(tests.map((entry) => ({
    after: current.get(entry.file) ?? null, before: before.get(atBase(entry)) ?? null, file: entry.file,
  }))).filter(({ archivo }) => !disabled.has(archivo)));
  const control = files.filter(({ file, previous }) => isControl(file) || (previous && isControl(previous))).map(({ file }) => file);
  if (control.length > 0) {
    findings.push(warn('GATE_CONTROL', `CONTROL MODIFICADO: ${list(control)}. Revísalo antes de fusionar.`, control[0]));
  }
  if (base.onItself) {
    findings.push(warn('GATE_COMMITTED_UNSEEN', `Estás en ${base.name} y no hay remoto: lo que ya tiene commit no lo reviso.`));
  }

  let ran = [];
  if (run && changeId === null && files.every(({ file }) => DOCUMENT.test(file) || ASSET.test(file))) {
    findings.push(warn('GATE_RUN_SKIPPED', 'No cambió código: no corrí ningún comando.'));
  } else if (run) {
    const execution = await runScripts(repository, mode, policy.minutos);
    findings.push(...execution.findings);
    ({ ran } = execution);
  }
  // Quitar una prueba o cambiar un script a veces es legítimo: detiene el trabajo en curso, no el commit ni la CI.
  const settled = mode === 'worktree' ? findings : findings.map((item) => (
    item.arregla === 'persona' ? warn(item.codigo, `PARA LA PERSONA: ${item.texto}`, item.archivo) : item
  ));
  return buildResult(settled, {
    base: base.commit === null ? null : { commit: base.commit, name: base.name },
    cambios: changes.map(({ id }) => id),
    corrio: ran,
    limite: policy.lineas,
    modo: mode,
    producto: product.length,
    sinCubrir: lines,
  }, { root: repository.root });
}

export async function runGate({ base = null, changeId = null, closure = false, run = false, staged = false, targetRoot }) {
  try {
    return await review({ base, changeId, closure, run, staged, targetRoot });
  } catch (error) {
    // Un fallo propio tampoco deja pasar.
    const finding = error instanceof ConstructorError
      ? fail(error.code, [error.message, ...error.details].join(' '), error.remediation)
      : ask('GATE_UNEXPECTED', `La compuerta no pudo terminar: ${error?.message ?? error}.`, 'reporta este error.');
    return buildResult([finding], {}, { verdict: 'NO_EVALUADA' });
  }
}

const VERDICT_TEXT = { FALTA_PERSONA: 'FALTA EL VISTO DE LA PERSONA', NO_EVALUADA: 'NO EVALUADA · no lo tomes como aprobado' };

export function gateText({ avisos, base, cambios, corrio, fallas, huella, limite, producto, sinCubrir, veredicto }) {
  const failures = fallas.flatMap(({ accion, arregla, salida = [], texto }) => [
    `${arregla === 'persona' ? 'PERSONA' : 'FALLA'} ${texto}`,
    ...salida.map((line) => `      | ${line}`),
    `      Qué hacer: ${accion}`,
  ]);
  const summary = [
    VERDICT_TEXT[veredicto] ?? veredicto,
    ...(veredicto === 'NO_EVALUADA' ? [] : [
      `${producto} archivo(s) de producto`,
      `sin cubrir ${sinCubrir}/${limite} líneas`,
      `cambios: ${cambios.join(', ') || 'ninguno'}`,
      corrio.length > 0 && `corrió: ${corrio.join(', ')}`,
      base && `contra ${base.name} ${base.commit.slice(0, 7)}`,
    ]),
    huella && `huella ${huella}`,
  ].filter(Boolean).join(' · ');
  return `${[...failures, ...avisos.map(({ texto }) => `AVISO ${texto}`), summary].join('\n')}\n`;
}
