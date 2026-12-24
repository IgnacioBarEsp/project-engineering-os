import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolvePinnedOpenSpec } from '../blueprint/core/project-constructor/toolchain.mjs';
import { EXIT_CODES } from './constants.mjs';
import { preArchiveGate } from './debt/gates.mjs';
import { isConfigured as debtConfigured } from './debt/store.mjs';
import { changedFiles, findBase, openRepository, readBlobs } from './gate-git.mjs';
import { matchesScope, parsePolicy, parseProposal, runGate, sensitiveZone } from './gate.mjs';
import { stableStringify } from './json.mjs';
import { redact } from './report.mjs';

// Entrada: cuatro datos. Cierre: lo que comprueba la compuerta, más OpenSpec, tareas y deuda.
// Nada de lo que alguien declara cuenta como evidencia.

const RUNTIME_BIN = fileURLToPath(new URL('../bin/project-os.mjs', import.meta.url));
const CHANGE_NAME = /^[a-z0-9][a-z0-9-]*$/;
const GATE_POLICY = '.project-os/gate.json';
const LOCAL_CONTROLS = { sync: ['--check'], 'opsx-check': [], doctor: [] };

// Los issues anteriores a la 1.1 llevan un bloque JSON de 16 campos; de ahí salen los datos que no estén en un título.
const FORMER_BLOCK = /<!-- project-os-readiness:pre-propose\s([\s\S]*?)project-os-readiness:pre-propose -->/;
const FACTS = [
  { ask: 'qué pidió la persona, con sus palabras: - P1: «…».', former: 'story', id: 'pedido', titles: ['pedido', 'historia original'] },
  { ask: 'qué rutas o partes vas a tocar; en proposal.md, entre comillas invertidas.', former: 'scope', id: 'alcance', titles: ['alcance'] },
  { ask: 'qué se podrá comprobar al terminar.', former: 'observableCriteria', id: 'criterios', titles: ['criterios'] },
  { ask: 'qué queda fuera.', former: 'nonGoals', id: 'que-no', titles: ['que no', 'no objetivos'] },
];
const PLACEHOLDERS = [
  /<\p{L}[^<>="/\r\n]* [^<>="/\r\n]*>/u,
  /\b(?:TODO|TBD|FIXME|CHANGEME|PLACEHOLDER)\b/,
  /\[(?:replace|placeholder|complete|completar|sustituir)[^\]\r\n]*\](?!\()/i,
  /\b(?:replace with (?:one|an explicit)|(?:reemplaza|sustituye|completa) (?:aqu[ií]|con el valor))/i,
];
// Con «=» casi cualquier valor es una clave; con «:» solo si mezcla letras y cifras («password: mínimo 8» es una regla).
const SECRETS = [
  /\b(?:Bearer\s+[\w.~+/=-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|sk-[\w-]{12,})/i,
  /(?:api[_-]?key|password|secret|token|credential)=(?!\$|env:)["']?[^\s"',;`]{6,}/i,
  /(?:api[_-]?key|password|secret|token|credential)\s*[:=]\s*(?!\$|env:)["']?(?=\S*\d)(?=\S*[a-z])[^\s"',;`]{8,}/i,
];

const entry = (status) => (id, cause, remediation = 'Ninguna.', evidence = {}) => (
  { cause, evidence: redact(evidence), id, remediation, status, summary: cause }
);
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
    ...results.flatMap(({ cause, evidence, id, remediation, status }) => [
      `[${status}] ${id}: ${cause}`,
      ...(evidence.salida ?? []).map((line) => `      | ${line}`),
      ...(status === 'PASS' ? [] : [`      Qué hacer: ${remediation}`]),
    ]),
  ].join('\n')}\n`;
}

export function spawnReadOnly(command, args, { cwd }) {
  const { error, status, stderr, stdout } = spawnSync(command, args, {
    cwd, encoding: 'utf8', env: { ...process.env, CI: 'true', NO_COLOR: '1', OPENSPEC_TELEMETRY: '0' }, timeout: 60_000, windowsHide: true,
  });
  return { status, stderr: error?.message ?? stderr, stdout };
}

const lastLines = ({ stderr = '', stdout = '' }) => `${stdout}${stderr}`.trim().split(/\r?\n/).slice(-15);

function readText(root, file) {
  const absolute = path.join(root, file);
  return existsSync(absolute) ? readFileSync(absolute, 'utf8') : null;
}

const hasText = (text) => /[\p{L}\p{N}]/u.test((text ?? '').replace('_No response_', ''));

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
  const visible = markdown.replace(/<!--[\s\S]*?-->/g, '');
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

async function proposeReport({ change, issue, root, runner }) {
  const results = [];
  let former = {};
  let text;
  if (change) {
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
    try {
      former = JSON.parse(text.match(FORMER_BLOCK)?.[1] ?? '{}');
      // La historia original se copiaba entera, con sus propios títulos, hasta «## Enriquecida».
      former.story = text.split(/^## Enriquecida/m)[0].split(/^## Historia Original/m)[1];
    } catch (error) {
      return [fail('entry.source', `El bloque de metadata del issue no es JSON válido: ${error.message}`, 'Corrígelo, o quítalo y escribe los cuatro datos como títulos.')];
    }
    results.push(found.state === 'OPEN'
      ? pass('issue.state', `El issue #${issue} está abierto.`)
      : fail('issue.state', `El issue #${issue} no está abierto.`, 'Reábrelo o usa el que corresponde.'));
  }

  const facts = readFacts(text, former);
  // En un cambio, además, tienen la forma que la compuerta exigirá al cerrar.
  const { requests, scope } = parseProposal(text);
  const complete = { alcance: scope.length > 0, pedido: requests.some(({ empty, id }) => id !== null && !empty) };
  for (const { ask, id } of FACTS) {
    results.push(hasText(facts[id]) && (!change || (complete[id] ?? true))
      ? pass(`entry.${id}`, 'Está.')
      : fail(`entry.${id}`, `Falta «${id.replace('que-no', 'qué no')}»${change ? ' con el formato de proposal.md' : ''}.`, `Escribe ${ask}`));
  }

  // Lo que va entre comillas invertidas es código, no una plantilla; una clave lo es en cualquier parte.
  const unfilled = FACTS.flatMap(({ id }) => PLACEHOLDERS
    .flatMap((pattern) => facts[id].replace(/`[^`\n]*`/g, '').match(pattern)?.[0] ?? []).map((match) => `${id} («${match}»)`));
  if (unfilled.length > 0) {
    results.push(fail('entry.placeholders', `Queda texto de plantilla en ${unfilled.join(', ')}.`, 'Escribe el dato. Si es código, ponlo entre comillas invertidas.'));
  }
  const leaked = FACTS.map(({ id }) => id).filter((id) => SECRETS.some((pattern) => pattern.test(facts[id])));
  if (leaked.length > 0) {
    results.push(fail('entry.secrets', `Parece haber una clave escrita en ${leaked.join(', ')}.`, 'Quítala y cámbiala en su servicio. Nombra la variable, no su valor.'));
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
function inspectWork(root) {
  try {
    const repository = openRepository(root);
    const base = findBase(repository, null);
    const policy = `${base.tip}:${GATE_POLICY}`;
    return {
      base,
      committed: repository.git(['status', '--porcelain']).length === 0,
      files: changedFiles(repository, 'worktree', base),
      policy: base.tip ? readBlobs(repository, [policy]).get(policy) ?? null : null,
    };
  } catch {
    return null;
  }
}

function ownSensitivePaths(policy) {
  try {
    return parsePolicy(policy).sensible;
  } catch {
    return []; // La compuerta avisa de que la política no es válida.
  }
}

function reviewTasks(tasks) {
  const pending = tasks?.match(/^\s*[-*+] \[ \].*$/gm)?.length ?? 0;
  if (pending > 0) return fail('change.tasks', `Quedan ${pending} tareas sin terminar en tasks.md.`, 'Termínalas; si una sobra, quítala y dilo.');
  return /^\s*[-*+] \[x\]/im.test(tasks ?? '')
    ? pass('change.tasks', 'Todas las tareas están terminadas.')
    : fail('change.tasks', 'tasks.md no existe o no tiene tareas.', 'Escribe las tareas del cambio y marca las terminadas.');
}

// OpenSpec estricto exige SHALL y un escenario, pero acepta el escenario vacío.
function reviewScenarios(root, folder) {
  const specs = path.join(root, folder, 'specs');
  const files = existsSync(specs) ? readdirSync(specs, { recursive: true }).filter((file) => path.basename(file) === 'spec.md') : [];
  const incomplete = files.flatMap((file) => readFileSync(path.join(specs, file), 'utf8').split(/^#### Scenario:/m).slice(1))
    .map((block) => block.split(/^#{1,4}\s/m)[0]).filter((block) => !/\*\*WHEN\*\*/.test(block) || !/\*\*THEN\*\*/.test(block))
    .map((block) => `«${block.split('\n')[0].trim()}»`);
  return incomplete.length > 0
    ? fail('change.scenarios', `Sin WHEN o THEN: ${incomplete.join(', ')}.`, 'Escribe qué pasa y qué se espera.')
    : pass('change.scenarios', 'Cada escenario dice qué pasa y qué se espera.');
}

async function reviewOpenSpec(change, { root, runner }) {
  let binary;
  try {
    binary = resolvePinnedOpenSpec(root);
  } catch (error) {
    return fail('change.openspec', error.message, 'Ejecuta npm ci --ignore-scripts y repite.');
  }
  const result = await runner(process.execPath, [binary, 'validate', change, '--strict', '--no-interactive'], { cwd: root });
  return result.status === 0
    ? pass('change.openspec', 'OpenSpec estricto acepta el cambio.')
    : fail('change.openspec', 'OpenSpec estricto rechaza el cambio.', 'Corrige lo que indica y repite.', { salida: lastLines(result) });
}

function reviewDesign(design, scope, { files, policy }) {
  const own = ownSensitivePaths(policy);
  const sensitive = files.flatMap(({ file, previous }) => [file, previous ?? file])
    .find((file) => sensitiveZone(file, own) && scope.some((item) => matchesScope(item, file)));
  if (!sensitive || hasText(design)) return pass('change.design', sensitive ? 'design.md está.' : 'El cambio no necesita design.md.');
  return fail('change.design', `${sensitive} toca ${sensitiveZone(sensitive, own)} y falta design.md.`, 'Escribe en design.md qué puede salir mal y cómo se deshace.');
}

async function archiveReport({ change, root, runLocal, runner }) {
  const folder = `openspec/changes/${change}`;
  const proposal = readText(root, `${folder}/proposal.md`);
  const work = inspectWork(root);
  const results = [];
  if (proposal !== null) {
    results.push(reviewTasks(readText(root, `${folder}/tasks.md`)), reviewScenarios(root, folder), await reviewOpenSpec(change, { root, runner }));
    if (work) results.push(reviewDesign(readText(root, `${folder}/design.md`), parseProposal(proposal).scope, work));
    if (debtConfigured(root)) {
      results.push(...preArchiveGate({ change, root }).map(({ id, recovery, status, summary }) => (
        (status === 'FAIL' ? fail : pass)(`debt.${id}`, summary, recovery ?? undefined)
      )));
    }
  }
  for (const [command, options] of Object.entries(runLocal ? LOCAL_CONTROLS : {})) {
    const result = await runner(process.execPath, [RUNTIME_BIN, command, '--target', root, ...options], { cwd: root });
    results.push(result.status === 0
      ? pass(`local.${command}`, `${command} pasa.`)
      : fail(`local.${command}`, `${command} falla.`, `Ejecuta project-os ${command} y corrige lo que indica.`, { salida: lastLines(result) }));
  }

  // Las pruebas pueden tardar: solo corren si lo demás ya está bien. Con todo en un commit se compara igual que en la CI.
  const run = results.every(({ status }) => status === 'PASS');
  const gate = await runGate({ base: work?.committed ? work.base.name : null, changeId: change, closure: true, run, targetRoot: root });
  for (const { accion, archivo, codigo, salida, texto } of gate.fallas) {
    const merged = ['GATE_NO_WORK', 'GATE_NOTHING_TO_COMPARE'].includes(codigo)
      ? ` Si ya está en la rama principal: project-os gate --base <commit anterior al cambio> --cierre --cambio ${change} --run.` : '';
    results.push(fail(`gate.${codigo}`, texto, `${accion}${merged}`, { archivo, salida }));
  }
  results.push(...gate.avisos.map(({ archivo, codigo, texto }) => warn(`gate.${codigo}`, texto, 'Míralo; no impide cerrar.', { archivo })));
  if (gate.fallas.length === 0) results.push(pass('gate.closure', `La compuerta de cierre pasa. Corrió: ${gate.corrio.join(', ') || 'nada'}.`));
  if (!run) results.push(warn('gate.not-run', 'No corrí las pruebas del proyecto.', 'Corrige lo anterior y repite.'));
  if (existsSync(path.join(root, folder, 'readiness.json'))) {
    results.push(warn(
      'change.former-format',
      'readiness.json, TLDR.md y brownfield-baseline.md son del formato anterior y ya no cuentan.',
      'Si falta algo, añade a proposal.md «## Pedido» y «## Alcance», y a cada escenario su pedido en el título, como (P1), y una línea PRUEBA.',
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
  return change && !CHANGE_NAME.test(change) ? '--change es el nombre de una carpeta de openspec/changes, sin rutas.' : null;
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
