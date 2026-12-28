import { intake } from './intake.mjs';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { argument, resolvePinnedOpenSpec } from '../blueprint/core/project-constructor/toolchain.mjs';
import { EXIT_CODES } from './constants.mjs';
import { preArchiveGate } from './debt/gates.mjs';
import { isConfigured as debtConfigured } from './debt/store.mjs';
import { changedFiles, findBase, openRepository, readBlobs, readFiles, splitNul } from './gate-git.mjs';
import { clearUp, matchesScope, namesNoFolder, parseProposal, parseScenarios, readPolicy, readTasks, runGate, sensitiveZone } from './gate.mjs';
import { stableStringify } from './json.mjs';
import { order } from './order.mjs';
import { needsAttention, redact } from './report.mjs';
import { classifySpecPurpose, purposeBody, specPurposePath } from './spec-purpose.mjs';
import { run } from '../blueprint/core/project-constructor/run.mjs';

// Entrada: cuatro datos. Cierre: lo que comprueba la compuerta, más OpenSpec, tareas y deuda.
// Lo que alguien declara no cuenta, salvo una prueba manual, y esa queda como aviso.

const RUNTIME_BIN = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const CHANGE_NAME = /^[a-z0-9][a-z0-9-]*$/;
const GATE_POLICY = '.project-os/gate.json';
// Puede ser legítimo y lo decide la persona: sin commit detiene el cierre; con commit, avisa.
const ASKS_PERSON = new Set(['GATE_FORBIDDEN_LOST', 'GATE_REQUEST_CHANGED', 'GATE_REQUEST_DROPPED', 'GATE_SCRIPT_CHANGED', 'GATE_SENSITIVE_REDUCED', 'GATE_TEST_REDUCED']);
const LOCAL_CONTROLS = ['sync --check --diff', 'opsx-check', 'doctor'];

// Los issues anteriores a la 1.1 llevan un bloque JSON de 16 campos; de ahí salen los datos que no estén en un título.
const FORMER_BLOCK = /<!-- project-os-readiness:pre-propose\s([\s\S]*?)project-os-readiness:pre-propose -->/;
const FACTS = [
  { ask: 'qué pidió la persona, con sus palabras: - P1: «…».', former: 'story', id: 'pedido', titles: ['pedido', 'pedidos', 'historia original'] },
  { ask: 'qué rutas o partes vas a tocar; en proposal.md, entre comillas invertidas.', former: 'scope', id: 'alcance', titles: ['alcance', 'alcances'] },
  { ask: 'qué se podrá comprobar al terminar.', former: 'observableCriteria', id: 'criterios', titles: ['criterios'] },
  { ask: 'qué queda fuera.', former: 'nonGoals', id: 'que-no', titles: ['que no', 'no objetivos'] },
];
const PLACEHOLDERS = [
  /<\p{L}[^<>="/\r\n]* [^<>="/\r\n]*>/u,
  /\b(?:TBD|FIXME|CHANGEME|PLACEHOLDER)\b/,
  // «Cambia TODO el menú» es español: TODO cuenta si va con dos puntos o si no hay nada más.
  /(?<!\p{L})TODO:|(?:^|:)[ \t>*+«"-]*TODO[ \t.»"]*$/mu,
  /\[(?:replace|placeholder|complete|completar|sustituir)[^\]\r\n]*\](?!\()/i,
  /\b(?:replace with (?:one|an explicit)|(?:reemplaza|sustituye|completa) (?:aqu[ií]|con el valor))/i,
];
// Con «=» casi cualquier valor es una clave; con «:» solo si mezcla letras y cifras («password: mínimo 8» es una regla).
// `{token}`, `<token>` y process.env.TOKEN nombran la clave, no la escriben.
const SECRETS = [
  /\b(?:Bearer\s+[\w.~+/=-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|sk-[\w-]{12,})/i,
  /(?:api[_-]?key|password|contraseña|secret|token|credential)=(?!["']?(?:[$<{]|env:|process\.env))["']?[^\s"',;`]{6,}/i,
  /(?:api[_-]?key|password|contraseña|secret|token|credential)\s*[:=]\s*(?!["']?(?:[$<{]|env:|process\.env))["']?(?=\S*\d)(?=\S*[a-z])[^\s"',;`]{8,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:(?![$<{])[^\s@/]+@/i,
];

const hideSecrets = (text) => SECRETS.reduce((clean, pattern) => clean.replace(new RegExp(pattern, 'gi'), '[REDACTED]'), text);

const entry = (status) => (id, text, remediation = 'Ninguna.', { archivo, salida } = {}) => {
  const cause = hideSecrets(text);
  const evidence = redact({ archivo, salida: salida?.map(hideSecrets) });
  return { cause, evidence, id, remediation: hideSecrets(remediation), status, summary: cause };
};
const [pass, fail, warn] = ['PASS', 'FAIL', 'WARN'].map(entry);

function createReport(phase, results) {
  const counts = Object.fromEntries(['PASS', 'FAIL', 'WARN'].map((status) => (
    [status, results.filter((item) => item.status === status).length]
  )));
  const ok = counts.FAIL === 0;
  return { counts, mutationPerformed: false, ok, phase, results, schemaVersion: '2.0.0', verdict: ok ? 'PASS' : 'FAIL' };
}

export function formatReadinessHuman({ counts, phase, results, verdict }) {
  return `${[
    `Project OS readiness · ${phase} · ${verdict} · PASS ${counts.PASS} · FAIL ${counts.FAIL} · WARN ${counts.WARN}`,
    ...results.filter(needsAttention).flatMap(({ cause, evidence, id, remediation, status }) => [
      `[${status}] ${id}: ${cause}`,
      ...(evidence.salida ?? []).map((line) => `      | ${line}`),
      `      Qué hacer: ${remediation}`,
    ]),
  ].join('\n')}\n`;
}

export function spawnReadOnly(command, args, { cwd }) {
  const { error, status, stderr, stdout } = run(command, args, {
    cwd, env: { ...process.env, CI: 'true', NO_COLOR: '1', OPENSPEC_TELEMETRY: '0' }, timeout: 60_000,
  });
  return { status, stderr: error?.message ?? stderr, stdout };
}

const lastLines = ({ stderr = '', stdout = '' }) => `${stdout}${stderr}`.trim().split(/\r?\n/).slice(-15);

/** De la salida de un control, cada fallo con su explicación y los archivos distintos; si no reconoce nada, el final. */
function failingLines(result) {
  const found = `${result.stdout ?? ''}`.replaceAll('\r\n', '\n').match(/^\[(?:FAIL|DRIFT)\].*(?:\n {2}\S.*){0,2}|^\+\+\+ b\/.*/gm);
  return found ? found.join('\n').split('\n').slice(0, 15) : lastLines(result);
}

const statOf = (root, file) => statSync(path.join(root, file), { throwIfNoEntry: false });
const readText = (root, file) => (statOf(root, file)?.isFile() ? readFileSync(path.join(root, file), 'utf8') : null);

/** Los .md de una carpeta y sus subcarpetas: `{ file, text }`. */
function readDocuments(root, folder) {
  if (!statOf(root, folder)?.isDirectory()) return [];
  return readdirSync(path.join(root, folder), { recursive: true }).filter((name) => name.endsWith('.md')).sort()
    .map((name) => `${folder}/${name.replaceAll('\\', '/')}`)
    .flatMap((file) => ({ file, text: readText(root, file) })).filter(({ text }) => text !== null);
}

function reviewSecrets(id, documents) {
  const found = documents.flatMap(({ file, text }) => text.split('\n')
    .flatMap((line, index) => (SECRETS.some((pattern) => pattern.test(line)) ? `${file}, línea ${index + 1}` : [])));
  return found.length === 0 ? []
    : [fail(id, `Parece haber una clave escrita en ${found.join('; ')}.`, 'Quítala y cámbiala en su servicio. Nombra la variable, no su valor.')];
}

const readScenarios = (documents) => documents.filter(({ file }) => file.endsWith('/spec.md')).flatMap(({ text }) => parseScenarios(text));

const hasText = (text) => /[\p{L}\p{N}]/u.test((text ?? '').replace('_No response_', ''));
// Uno sin cerrar esconde el resto, igual que al leerlo en GitHub.
const withoutComments = (markdown) => markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, '');

// --- Entrada ---------------------------------------------------------------------------------------------

const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const headingLevel = (line) => line.match(/^(#{1,6})\s/)?.[1].length ?? 0;

/** El texto bajo `## título` o `### título`, con sus subtítulos. */
function sectionText(markdown, title) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => [2, 3].includes(headingLevel(line)) && `${plain(line)} `.startsWith(`${title} `));
  if (start < 0) return '';
  const length = lines.slice(start + 1).findIndex((line) => headingLevel(line) > 0 && headingLevel(line) <= headingLevel(lines[start]));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n').trim();
}

function readFacts(markdown, former = {}) {
  const visible = withoutComments(markdown);
  return Object.fromEntries(FACTS.map(({ former: field, id, titles }) => [
    id, titles.map((title) => sectionText(visible, title)).find(hasText) ?? [former[field] ?? []].flat().join('\n'),
  ]));
}

async function readIssue(number, { root, runner }) {
  const response = await runner('gh', ['issue', 'view', String(number), '--json', 'number,state,body'], { cwd: root });
  try {
    if (response.status !== 0) throw new Error(lastLines(response).join(' ') || 'gh no respondió.');
    return JSON.parse(response.stdout);
  } catch (error) {
    return { error: error.message };
  }
}

/** El bloque de 16 campos de un issue antiguo; lanza un error que dice qué campo está mal. */
function parseFormer(text) {
  const block = text.match(FORMER_BLOCK)?.[1];
  if (!block) return {};
  const former = JSON.parse(block);
  const isObject = (value) => Object.prototype.toString.call(value) === '[object Object]';
  const isList = (field, accepts) => former[field] === undefined || (Array.isArray(former[field]) && former[field].every(accepts));
  if (!isObject(former)) throw new Error('no es un objeto');
  const wrong = [
    ...['scope', 'observableCriteria', 'nonGoals'].filter((field) => !isList(field, (item) => typeof item === 'string')),
    ...isList('dependencies', Number.isSafeInteger) ? [] : ['dependencies'],
    ...isList('manualInterventions', isObject) ? [] : ['manualInterventions'],
  ];
  if (wrong.length > 0) throw new Error(`${wrong.join(', ')} no tiene la forma esperada`);
  // La historia original se copiaba entera, con sus propios títulos, hasta «## Enriquecida».
  return { ...former, story: text.split(/^## Enriquecida/m)[0].split(/^## Historia Original/m)[1] };
}

async function proposeReport({ change, issue, root, runner }) {
  const results = [];
  let documents;
  let former = {};
  let text;
  if (change) {
    documents = readDocuments(root, `openspec/changes/${change}`);
    text = readText(root, `openspec/changes/${change}/proposal.md`);
    if (text === null) {
      return [fail('entry.source', `No existe openspec/changes/${change}/proposal.md.`, 'Créalo con «## Pedido», «## Alcance», «## Criterios» y «## Qué no».')];
    }
  } else {
    const found = await readIssue(issue, { root, runner });
    if (found.error) {
      return [fail('entry.source', `No pude leer el issue #${issue}: ${found.error}`, 'Revisa gh y el número. Sin GitHub, escribe los cuatro datos en openspec/changes/<id>/proposal.md y usa --change <id>.')];
    }
    text = found.body ?? '';
    documents = [{ file: `issue #${issue}`, text }];
    try {
      former = parseFormer(text);
    } catch (error) {
      return [fail('entry.source', `El bloque de metadata del issue no es válido: ${error.message}.`, 'Corrígelo, o quítalo y escribe los cuatro datos como títulos.')];
    }
    results.push(found.state === 'OPEN'
      ? pass('issue.state', `El issue #${issue} está abierto.`)
      : fail('issue.state', `El issue #${issue} no está abierto.`, 'Reábrelo o usa el que corresponde.'));
  }

  if (intake(root).blocked) results.push(fail('entry.intake', 'Falta resolver el alcance del proyecto.',
    'Revisa ARRANQUE.md y registra la decisión vigente en DECISIONES.md.'));
  if (change && !hasText(sectionText(withoutComments(text), 'referencias'))) {
    results.push(warn('entry.references', 'Faltan las referencias de la propuesta.',
      'Añade ## Referencias con las notas útiles o su ausencia y las fuentes actuales. Omite datos privados.'));
  }
  const facts = readFacts(text, former);
  // Con las specs ya escritas, sus escenarios son los criterios: no hace falta repetirlos.
  if (change && !hasText(facts.criterios)) facts.criterios = readScenarios(documents).map(({ body }) => body).join('\n');
  // En un cambio, además, tienen la forma que la compuerta exigirá al cerrar.
  const { doubtful, requests, scope } = parseProposal(text);
  const complete = {
    alcance: scope.some((item) => !namesNoFolder(item)), pedido: requests.some(({ dropped, words }) => !dropped && words !== ''),
  };
  for (const { ask, id } of FACTS) {
    results.push(hasText(facts[id]) && (!change || (complete[id] ?? true))
      ? pass(`entry.${id}`, 'Está.')
      : fail(`entry.${id}`, `Falta «${id.replace('que-no', 'qué no')}»${change ? ' con el formato de proposal.md' : ''}.`, `Escribe ${ask}`));
  }

  // Todavía no hay código: reescribir la línea no cuesta. Después, la compuerta solo avisa.
  for (const item of change ? doubtful : []) {
    results.push(fail('entry.alcance-dudoso', `No sé si permites o prohíbes ${item.paths.join(', ')}.`, clearUp(item)));
  }

  // Lo que va entre comillas invertidas es código, no una plantilla; una clave lo es en cualquier parte.
  const unfilled = FACTS.flatMap(({ id }) => PLACEHOLDERS
    .flatMap((pattern) => facts[id].replace(/`[^`\n]*`/g, '').match(pattern)?.[0] ?? []).map((match) => `${id} («${match}»)`));
  if (unfilled.length > 0) {
    results.push(fail('entry.placeholders', `Queda texto de plantilla en ${unfilled.join(', ')}.`, 'Escribe el dato. Si es código, ponlo entre comillas invertidas.'));
  }
  results.push(...reviewSecrets('entry.secrets', documents));

  const pending = [
    ...former.costLicenseReview?.status === 'pending' ? ['costo y licencia'] : [],
    ...(former.manualInterventions ?? []).filter(({ status }) => status === 'pending').map(({ id }) => id ?? 'una intervención sin nombre'),
  ];
  if (pending.length > 0) {
    results.push(fail('issue.pending', `Falta que una persona decida: ${pending.join(', ')}.`, 'Pregúntale. Con su respuesta, cambia «pending» por «approved» o «not-applicable» en el issue.'));
  }
  const open = [];
  for (const number of former.dependencies ?? []) {
    if ((await readIssue(number, { root, runner })).state !== 'CLOSED') open.push(`#${number}`);
  }
  if (open.length > 0) {
    results.push(fail('issue.dependencies', `Depende de algo sin cerrar o que no pude leer: ${open.join(', ')}.`, 'Ciérralo antes, o quítalo de «dependencies» si ya no hace falta.'));
  }
  return results;
}

// --- Cierre ----------------------------------------------------------------------------------------------

/** Lo que Git dice del trabajo, o null si no se puede comparar: entonces falla la compuerta y explica por qué. */
function inspectWork(root, folder) {
  try {
    const repository = openRepository(root);
    const policyAt = (commit) => readBlobs(repository, commit, [GATE_POLICY]).get(GATE_POLICY);
    const main = findBase(repository, null, (commit) => (
      readPolicy(policyAt(commit) ?? readFiles(repository, 'worktree', [GATE_POLICY]).get(GATE_POLICY)).policy.rama
    ));
    if (main === null) return null;
    const pending = splitNul(repository.git(['status', '--porcelain', '--no-renames', '--untracked-files=all', '-z'])).map((line) => line.slice(3));
    // En una rama se compara con el punto donde salió. En la principal, o si ya se unió, con lo que había antes del cambio.
    const merged = repository.current === `refs/heads/${main.name.replace(/^origin\//, '')}` || (pending.length === 0 && main.commit === main.head);
    const file = `${folder}/proposal.md`;
    // El commit que trajo la propuesta por primera vez y el anterior.
    const [first, parent] = repository.git(['log', '--format=%H %P', '--', file]).toString('utf8').trim().split('\n').at(-1).split(' ');
    // Sin padre es el primer commit del repositorio, o hasta donde llega un clon superficial.
    const hidden = merged && first !== '' && !parent && repository.shallow;
    const before = merged && !hidden ? parent ?? first : '';
    const start = before && before !== main.head ? before : null;
    if (start) readBlobs(repository, null, [start, main.head, main.tip].flatMap((commit) => [`${commit}:${file}`, `${commit}:${GATE_POLICY}`]));
    const requestsAt = (commit) => parseProposal(readBlobs(repository, commit, [file]).get(file) ?? '').requests;
    return {
      // Con `start`, la compuerta no mira la punta de la principal: lo que la persona anotó allí se busca aquí.
      behind: start ? requestsAt(main.tip).filter(({ words }) => !requestsAt(main.head).some((request) => request.words === words)) : [],
      files: changedFiles(repository, 'worktree', start ?? main.commit),
      hidden,
      from: start ? `${start.slice(0, 7)}, lo que había antes de este cambio` : `${main.name} ${main.commit.slice(0, 7)}`,
      main: main.name,
      pending,
      // En la principal vale la de hoy, y lo que ya era sensible antes: quitarlo en el propio cambio no lo evita.
      policy: start ? { ...readPolicy(policyAt(main.head)).policy, sensible: [start, main.head].flatMap((commit) => readPolicy(policyAt(commit)).policy.sensible) } : readPolicy(policyAt(main.tip)).policy,
      start,
    };
  } catch {
    return null;
  }
}

function reviewTasks(tasks) {
  const { ilegible, pendientes } = readTasks(tasks);
  if (ilegible) return fail('change.tasks', 'tasks.md tiene texto, pero ninguna casilla que pueda leer.', 'Escribe cada tarea como «- [ ] …», o «- [x] …» si está hecha. Si no hacen falta, borra el archivo.');
  return pendientes.length > 0
    ? fail('change.tasks', `Tareas sin terminar en tasks.md: ${pendientes.length}.`, 'Termínalas; si una sobra, quítala y dilo.')
    : pass('change.tasks', 'No queda ninguna tarea sin marcar.');
}

// OpenSpec estricto exige SHALL y un escenario, pero acepta el escenario vacío.
function reviewScenarios(documents) {
  const incomplete = readScenarios(documents).filter(({ body, retired }) => !retired && !(body.includes('**WHEN**') && body.includes('**THEN**')))
    .map(({ title }) => `«${title}»`);
  return incomplete.length > 0
    ? fail('change.scenarios', `Sin WHEN o THEN: ${incomplete.join(', ')}.`, 'Escribe qué pasa y qué se espera.')
    : pass('change.scenarios', 'Cada escenario dice qué pasa y qué se espera.');
}

// `validate` no compara con lo publicado; el archivo sí. Lo calcula el mismo OpenSpec, sin escribir.
const REHEARSAL = `const { applySpecs } = await import(process.argv[1]);
await applySpecs(process.cwd(), process.argv[2], { dryRun: true, silent: true }).catch(({ message }) => { console.error(message); process.exitCode = 1; });`;

async function reviewOpenSpec(change, { documents, root, runner, work }) {
  let binary;
  try {
    binary = resolvePinnedOpenSpec(root);
  } catch (error) {
    return fail('change.openspec', error.message, 'Ejecuta npm ci --ignore-scripts y repite.');
  }
  const result = await runner(process.execPath, [binary, 'validate', change, '--type', 'change', '--strict', '--no-interactive'], { cwd: root });
  if (result.status !== 0) return fail('change.openspec', 'OpenSpec estricto rechaza el cambio.', /at least one delta/.test(result.stdout + result.stderr)
    ? 'Le falta decir qué debe cumplir: escríbelo en specs/<capability>/spec.md. Si solo lo puede comprobar una persona, su PRUEBA es `manual: qué mirar`.'
    : 'Corrige lo que indica y repite.', { salida: lastLines(result) });
  const specs = pathToFileURL(path.resolve(path.dirname(binary), '../dist/core/specs-apply.js')).href;
  const archive = await runner(process.execPath, ['--input-type=module', '-e', REHEARSAL, specs, change], { cwd: root });
  if (archive.status === 0) {
    const warning = lastLines({ stdout: archive.stdout }).join(' ');
    return warning ? warn('change.openspec', `OpenSpec podrá archivar el cambio, y avisa: ${warning}`, 'Mira si es lo que querías; no impide cerrar.')
      : pass('change.openspec', 'OpenSpec estricto acepta el cambio y podrá archivarlo.');
  }
  const salida = lastLines(archive);
  // Si este trabajo ya llevó todas sus specs a openspec/specs, el rechazo es normal: no queda nada que aplicar.
  const published = documents.flatMap(({ file }) => file.match(/\/specs\/[^/]+\/spec\.md$/)?.map((end) => `openspec${end}`) ?? []);
  if (published.every((spec) => work?.files.some(({ file }) => file === spec))) {
    return warn('change.synced', `OpenSpec no podrá archivar el cambio tal como está: ${salida.join(' ')}`, 'Cambiaste sus specs publicadas. Si ya dicen lo mismo que el cambio, archiva con --skip-specs. Si no, corrige lo que indica.');
  }
  return fail('change.openspec', 'OpenSpec no podrá archivar el cambio.', /not present in the modified block/.test(salida.join('\n'))
    ? 'Copia esos escenarios con el mismo título que en openspec/specs, sin (P1), y pon el pedido en un escenario nuevo. Si alguno ya no vale, quita el requisito en «## REMOVED Requirements» y agrega otro con otro nombre.'
    : 'Corrige lo que indica y repite. Si sincronizaste solo una parte de sus specs, termina de sincronizarlas.', { salida });
}

// OpenSpec publica una capability nueva con un relleno, y no archiva sobre una que no lo tenga.
function reviewPurposes(root, documents) {
  return documents.flatMap(({ file }) => {
    const [, capability] = file.match(/\/specs\/([^/]+)\/spec\.md$/) ?? [];
    const target = capability && [specPurposePath(capability), file].find((spec) => readText(root, spec) !== null);
    if (!target) return [];
    if (classifySpecPurpose(readText(root, target)) !== null) {
      return [fail('change.purpose', `${target} no dice para qué sirve «${capability}».`, 'Escribe al principio «## Purpose» y, debajo, una o dos frases: qué garantiza, para quién y hasta dónde.')];
    }
    return purposeBody(readText(root, target)).length >= 50 ? [] // El mínimo de OpenSpec.
      : [warn('change.purpose', `El propósito de «${capability}» en ${target} tiene menos de 50 letras, y la validación estricta de OpenSpec lo rechaza.`, 'Di también para quién es o hasta dónde llega.')];
  });
}

function reviewDesign(design, scope, { files, policy }) {
  const sensitive = files.flatMap(({ file, previous }) => [file, previous ?? file])
    .find((file) => sensitiveZone(file, policy) && scope.some((item) => matchesScope(item, file)));
  // La plantilla de OpenSpec solo trae títulos, etiquetas en negrita y comentarios.
  const written = withoutComments(design ?? '').replace(/^#.*$|\*\*[^*\n]*\*\*/gm, '');
  if (hasText(written)) return pass('change.design', 'design.md está.');
  if (!sensitive) return pass('change.design', 'No exijo design.md: ningún archivo es sensible por su nombre.');
  return fail('change.design', `${sensitive} tiene que ver con ${sensitiveZone(sensitive, policy)} y design.md falta o está sin rellenar.`, 'Escribe en design.md qué puede salir mal y cómo se deshace.');
}

/** Un hallazgo de la compuerta como resultado del cierre. */
function reviewFinding({ accion, archivo, arregla, codigo, salida, texto }, { pending, root }) {
  const id = `gate.${codigo}`;
  if (codigo === 'GATE_REQUEST_LOST') {
    return fail(id, texto, 'Devuelve la línea a «## Pedido». Si la persona ya no lo quiere, márcala (descartado: motivo).', { archivo });
  }
  if (ASKS_PERSON.has(codigo)) {
    const line = codigo === 'GATE_REQUEST_DROPPED' && parseProposal(readText(root, archivo) ?? '').requests
      .find((request) => request.dropped && texto.includes(`: ${request.id} descartado:`));
    const cause = line ? `${texto} La línea dice: ${line.text}` : texto;
    return arregla && pending.includes(archivo)
      ? fail(id, cause, 'pregunta a la persona: ¿está de acuerdo? Si sí, haz commit y repite; si no, devuélvelo.', { archivo })
      : warn(id, cause, 'pregunta a la persona: ¿está de acuerdo? Si no, devuélvelo. No impide cerrar.', { archivo });
  }
  if (!arregla) return warn(id, texto, 'Míralo; no impide cerrar.', { archivo });
  // --base es una opción de `project-os gate`; aquí la rama principal se declara.
  const action = accion.replace(/[^.]*--base[^.]*\.$/, '').trim() || 'Escribe en .project-os/gate.json: "rama": la rama de la que sale este trabajo.';
  return fail(id, texto, `${arregla === 'persona' ? 'pregunta a la persona: ' : ''}${action}`, { archivo, salida });
}

async function archiveReport({ change, root, runLocal, runner }) {
  const folder = `openspec/changes/${change}`;
  const proposal = readText(root, `${folder}/proposal.md`);
  if (proposal === null) {
    const archive = 'openspec/changes/archive';
    const archived = statOf(root, archive)?.isDirectory() && readdirSync(path.join(root, archive)).some((name) => name.replace(/^\d{4}-\d{2}-\d{2}-/, '') === change);
    return [archived
      ? fail('change.root', `«${change}» ya está archivado: el cierre va antes de archivar.`, 'Si se archivó sin cerrar o algo cortó el cierre, devuelve su carpeta a openspec/changes, deja openspec/specs como estaba antes y repite.')
      : fail('change.root', `No existe ${folder}/proposal.md.`, 'Comprueba el nombre del cambio.')];
  }

  const documents = readDocuments(root, folder);
  const work = inspectWork(root, folder);
  const results = [
    reviewTasks(readText(root, `${folder}/tasks.md`)), reviewScenarios(documents), await reviewOpenSpec(change, { documents, root, runner, work }),
    ...reviewPurposes(root, documents), ...reviewSecrets('change.secrets', documents),
  ];
  if (work) {
    results.push(work.hidden
      ? fail('change.base', 'Este clon es superficial y no muestra qué había antes de este cambio.', 'Ejecuta `git fetch --unshallow` y repite.')
      : pass('change.base', `Comparo con ${work.from}.`), reviewDesign(readText(root, `${folder}/design.md`), parseProposal(proposal).scope, work));
    if (work.start && work.pending.length > 0) {
      results.push(fail('change.uncommitted', 'En la rama principal solo reviso lo que tiene commit, y hay trabajo sin guardar.', 'Haz commit o apártalo, y repite.'));
    }
    results.push(...work.behind.map(({ text }) => (
      fail('gate.GATE_REQUEST_BEHIND', `${work.main} tiene un pedido de «${change}» que aquí falta: ${text}.`, `trae ${work.main} con \`git merge ${argument(work.main, '<rama>')}\` y repite.`)
    )));
  }
  if (debtConfigured(root)) {
    results.push(...preArchiveGate({ change, root }).map(({ id, recovery, status, summary }) => (
      (status === 'FAIL' ? fail : pass)(`debt.${id}`, summary, recovery ?? undefined)
    )));
  }
  for (const control of runLocal ? LOCAL_CONTROLS : []) {
    const [command, ...options] = control.split(' ');
    const result = await runner(process.execPath, [RUNTIME_BIN, command, '--target', root, ...options], { cwd: root });
    results.push(result.status === 0
      ? pass(`local.${command}`, `${command} pasa.`)
      : fail(`local.${command}`, `${command} falla.`, `Ejecuta \`${order(control, root)}\` y corrige lo que indica.`, { salida: failingLines(result) }));
  }

  // Las pruebas pueden tardar: solo corren si lo demás ya está bien.
  const run = results.every(({ status }) => status !== 'FAIL');
  const gate = await runGate({ base: work?.start ?? null, changeId: change, policy: work?.start ? work.policy : null, run, targetRoot: root });
  const findings = [...gate.fallas, ...gate.avisos].map((finding) => reviewFinding(finding, { pending: work?.pending ?? [], root }));
  results.push(...findings);
  if (run && findings.every(({ status }) => status !== 'FAIL')) {
    results.push(pass('gate.closure', `La compuerta pasa${gate.corrio.length > 0 ? ` y corrió ${gate.corrio.join(', ')}` : ''}.`));
  }
  if (!run) results.push(warn('gate.not-run', 'No corrí las pruebas del proyecto.', 'Corrige lo anterior y repite.'));
  if (existsSync(path.join(root, folder, 'readiness.json'))) {
    results.push(warn(
      'change.former-format',
      'readiness.json, TLDR.md y brownfield-baseline.md son del formato anterior y ya no cuentan.',
      'Si falta algo, añade a proposal.md «## Pedido» y «## Alcance», y a cada escenario nuevo su pedido en el título, como (P1), y una línea PRUEBA.',
    ));
  }
  return results;
}

function argumentProblem({ change, issue, phase, runLocal }) {
  if (phase === 'propose') {
    if (runLocal || Boolean(change) === Boolean(issue)) return 'Usa --phase propose con --issue <n> o con --change <id>, no con los dos.';
    if (issue && !/^[1-9]\d*$/.test(String(issue))) return '--issue es el número de un issue.';
  } else if (phase !== 'archive' || !change || issue) {
    return 'Usa --phase propose --issue <n>, --phase propose --change <id> o --phase archive --change <id> [--run-local].';
  }
  return change && !CHANGE_NAME.test(change) ? '--change es el nombre de una carpeta de openspec/changes, sin rutas, con minúsculas sin tilde, números y guiones. Si la tuya lleva otra cosa, cámbiale el nombre.' : null;
}

export async function collectReadinessReport({
  change = null, issue = null, phase, runLocal = false, runner = spawnReadOnly, target, targetRoot,
} = {}) {
  const problem = argumentProblem({ change, issue, phase, runLocal });
  if (problem) return createReport(phase ?? 'unknown', [fail('readiness.arguments', problem, 'Corrige el comando y repite.')]);
  const review = phase === 'propose' ? proposeReport : archiveReport;
  return createReport(phase, await review({ change, issue, root: path.resolve(targetRoot ?? target ?? '.'), runLocal, runner }));
}

export async function runReadinessCheck({ json, ...options } = {}) {
  const report = await collectReadinessReport(options);
  return {
    ...report,
    exitCode: report.ok ? EXIT_CODES.success : EXIT_CODES.drift,
    output: json ? stableStringify(report) : formatReadinessHuman(report),
  };
}
