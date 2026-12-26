import { resolve } from 'node:path';
import {
  CONSTRUCTOR_VERSION,
  DEFAULT_BLUEPRINT_ROOT,
  EXIT_CODES,
} from './constants.mjs';
import { asConstructorError, ConstructorError } from './errors.mjs';
import { githubPlanText } from './github-plan.mjs';
import { stableStringify } from './json.mjs';
import {
  isSupportedNode,
  supportedNodeRemediation,
  unsupportedNodeCause,
} from './runtime-support.mjs';
import { CLI } from '../blueprint/core/project-constructor/status-text.mjs';
import {
  adoptionText,
  cutAdvice,
  DIFF_HINT,
  grouped,
  nextSteps,
  readAdoptionConsent,
  REGISTRY,
  REVIEW,
  shownPlan,
  undoHint,
} from './adoption.mjs';
import {
  onboardingPlanText,
  runOnboardingPlan,
} from './onboarding.mjs';
import {
  runBootstrapOrSync,
  runGithubPlan,
  runOpsxAdapt,
  runOpsxCheck,
  runRollback,
  runUpgrade,
} from './commands.mjs';
import { runReadinessCheck } from './readiness.mjs';
import { freshnessText, runFreshness } from './freshness.mjs';
import { gateError, gateText, runGate } from './gate.mjs';
import { releaseHooks, runHooks } from './hooks.mjs';
import { OPSX_CONTRACT_PATH } from './opsx-check.mjs';
import { runStatus } from './status.mjs';
import { OPSX_PENDING } from './superseded-seeds.mjs';
import {
  runToolCatalog,
  toolCatalogText,
} from './tool-catalog.mjs';
import { readTransaction } from './transaction.mjs';

// Los que planean cambios en los archivos del proyecto: dicen cuáles, y el contenido solo con --diff.
const PLANNERS = ['bootstrap', 'sync', 'upgrade'];

const HELP = `project-os ${CONSTRUCTOR_VERSION}

Uso:
  project-os bootstrap [--target <ruta>] [--adopt] [--dry-run] [--diff] [--json]
  project-os sync [--target <ruta>] [--check|--dry-run] [--diff] [--json]
  project-os upgrade [--target <ruta>] <--check|--apply> [--open-pr] [--diff] [--json]
  project-os doctor [--target <ruta>] [--json]
  project-os profile <enable|disable> <perfil> [--target <ruta>] [--json]
  project-os freshness [--target <ruta>] [--json]
  project-os opsx-adapt [--target <ruta>] [--json]
  project-os opsx-check [--target <ruta>] [--json]
  project-os readiness-check --phase propose (--issue <n>|--change <slug>) [--target <ruta>] [--json]
  project-os readiness-check --phase archive --change <slug> [--run-local] [--target <ruta>] [--json]
  project-os gate [--staged|--base <ref>] [--cierre] [--cambio <id>] [--run] [--target <ruta>] [--json]
  project-os status [--sesion] [--target <ruta>]
  project-os hooks [--target <ruta>]
  project-os rollback --target <ruta> --transaction <id> [--json]
  project-os github-plan [--target <ruta>] [--json]
  project-os tracker <plan|apply|verify|rollback> [opciones]
  project-os onboarding-plan [--target <ruta>] [--answers <ruta>] [--state <ruta>] [--json]
  project-os tool-catalog list [--target <ruta>] [--json]
  project-os tool-catalog evaluate --candidate <ruta> [--target <ruta>] [--json]
  project-os debt <capture|check|sync|handoff|postfinish|gate> [opciones]

Opciones de fixture:
  --blueprint <ruta>              Usa un blueprint local explícito.
  --inject-failure-after <n>      Interrumpe una mutación después de n archivos.

bootstrap, sync y upgrade dicen qué archivos cambian, no su contenido:
  --diff                          Imprime también el contenido de los cambios. Puede ser muy largo.
                                  Con --adopt, solo el de tus archivos que cambian.

Proyecto que ya existe:
  --adopt                         bootstrap suma PEOS sin pisar tus archivos y muestra lo que cambia.

Adopción explícita (bootstrap y sync):
  --adopt-project-seeds <json>    Lista revisada de {target, hash}; conserva los archivos existentes.

gate: el código que ningún cambio de openspec/changes cubre no debe pasar de 80 líneas cambiadas ni estar en
archivos con nombres como auth, login, password, db o pagos. Sin opciones compara tu carpeta con la rama
principal. Un cambio cubre solo si tu trabajo lo actualiza.
  --staged       Revisa solo lo que va a entrar en el commit, y avisa si la rama ya suma más de 80.
  --base <ref>   Revisa todos los commits desde esa rama o commit. Es el modo para la CI.
  --cierre       Exige que cada cosa pedida tenga escenario y que cada escenario cite una prueba que exista.
  --cambio <id>  Exige que ese cambio esté completo. Si nadie trabajó en él, falla.
  --run          Corre los scripts typecheck, lint, test y build que tenga package.json, con tope de tiempo, y el test
                 de cada subcarpeta con su propio package.json donde algo cambió o donde está una prueba citada.
Sale con 0 si pasa, 1 si lo arregla el agente, 2 si no pudo comparar y 3 si falta el visto de la persona:
  - cambió algo que un cambio abierto dice que no se toca: siempre, hasta devolverlo o sumar esa ruta al alcance;
  - se borró o cambió un pedido o un «No tocar» ya anotado, aunque tenga commit;
  - se quitó una prueba, se descartó un pedido, cambió un comando de comprobación o una ruta dejó de ser sensible:
    hasta el commit y, con --cambio, hasta unir la rama;
  - con --run, no hay pruebas y el cambio no dice qué se mira a mano.
Con --staged y --base el segundo y el tercero son solo un aviso. No sabe si el código es bueno, si la prueba prueba
algo ni si falta un pedido en la lista: eso lo revisa una persona.

status: qué se pidió, qué no se hará, qué falta, qué se terminó y qué se decidió, en 2 KB. Siempre sale con 0.
  --sesion       El texto que recibe el agente al abrir sesión: sin lo que solo puede hacer la persona.
hooks: activa el pre-commit de este clon (core.hooksPath) y completa el hook de inicio de sesión. Se ejecuta una
vez por clon. Si ya usas otros hooks no los toca: dice qué línea agregar y sale con 1.

doctor, freshness, gate, status, github-plan, onboarding-plan, tool-catalog, opsx-check y readiness-check son read-only. opsx-adapt muta
solo archivos generados por OpenSpec bajo su contrato separado. sync --check no escribe ni repara.
tool-catalog describe herramientas sin activarlas y solo acepta rutas locales: no descarga contenido.
freshness reporta pines y recibos con fecha; no contacta servicios ni ejecuta comandos de renovación.
`;

export function assertSupportedNode(version = process.versions.node) {
  if (!isSupportedNode(version)) {
    throw new ConstructorError(
      'NODE_VERSION_UNSUPPORTED',
      unsupportedNodeCause(version),
      {
        remediation: supportedNodeRemediation(),
      },
    );
  }
}

function parseArguments(argv) {
  const options = {
    adopt: false,
    adoptionPath: null,
    blueprintRoot: DEFAULT_BLUEPRINT_ROOT,
    apply: false,
    answersPath: null,
    base: null,
    candidatePath: null,
    change: null,
    changeId: null,
    check: false,
    closure: false,
    diff: false,
    dryRun: false,
    injectFailureAfter: null,
    issue: null,
    json: false,
    openPr: false,
    onboardingStatePath: null,
    phase: null,
    run: false,
    runLocal: false,
    session: false,
    staged: false,
    subcommand: null,
    targetRoot: process.cwd(),
    transactionId: null,
  };
  let command = null;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      return { help: true, options };
    }
    if (argument === '--version' || argument === '-v') {
      return { options, version: true };
    }
    if (!argument.startsWith('-') && command === null) {
      command = argument;
      continue;
    }
    if (
      !argument.startsWith('-')
      && command === 'tool-catalog'
      && options.subcommand === null
    ) {
      options.subcommand = argument;
      continue;
    }

    const [flag, inlineValue] = argument.split(/=(.*)/s, 2);
    const consume = () => {
      if (inlineValue !== undefined) {
        return inlineValue;
      }
      index += 1;
      if (index >= argv.length || argv[index].startsWith('-')) {
        throw new ConstructorError('CLI_VALUE_REQUIRED', `${flag} requiere un valor.`);
      }
      return argv[index];
    };

    switch (flag) {
      case '--adopt':
        options.adopt = true;
        break;
      case '--adopt-project-seeds':
        options.adoptionPath = consume();
        break;
      case '--target':
        options.targetRoot = consume();
        break;
      case '--blueprint':
        options.blueprintRoot = consume();
        break;
      case '--transaction':
        options.transactionId = consume();
        break;
      case '--answers':
        options.answersPath = consume();
        break;
      case '--candidate':
        options.candidatePath = consume();
        break;
      case '--state':
        options.onboardingStatePath = consume();
        break;
      case '--phase':
        options.phase = consume();
        break;
      case '--issue':
        options.issue = consume();
        break;
      case '--change':
        options.change = consume();
        break;
      case '--inject-failure-after':
        options.injectFailureAfter = consume();
        break;
      case '--check':
        options.check = true;
        break;
      case '--apply':
        options.apply = true;
        break;
      case '--open-pr':
        options.openPr = true;
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--diff':
        options.diff = true;
        break;
      case '--json':
        options.json = true;
        break;
      case '--run-local':
        options.runLocal = true;
        break;
      case '--base':
        options.base = consume();
        break;
      case '--cambio':
        options.changeId = consume();
        break;
      case '--cierre':
        options.closure = true;
        break;
      case '--run':
        options.run = true;
        break;
      case '--sesion':
        options.session = true;
        break;
      case '--staged':
        options.staged = true;
        break;
      default:
        throw new ConstructorError('CLI_OPTION_UNKNOWN', `Opción desconocida: ${argument}.`);
    }
  }

  if (!command) {
    return { help: true, options };
  }
  if (![
    'bootstrap',
    'doctor',
    'freshness',
    'gate',
    'github-plan',
    'hooks',
    'onboarding-plan',
    'opsx-adapt',
    'opsx-check',
    'readiness-check',
    'rollback',
    'status',
    'sync',
    'tool-catalog',
    'upgrade',
  ].includes(command)) {
    throw new ConstructorError('CLI_COMMAND_UNKNOWN', `Comando desconocido: ${command}.`);
  }
  if (options.check && !['sync', 'upgrade'].includes(command)) {
    throw new ConstructorError(
      'CLI_CHECK_SCOPE',
      '--check solo está disponible para sync y upgrade.',
    );
  }
  if (options.adopt && (command !== 'bootstrap' || options.adoptionPath !== null)) {
    throw new ConstructorError('CLI_ADOPTION_SCOPE', '--adopt solo está disponible para bootstrap y no se combina con --adopt-project-seeds.');
  }
  if (options.adoptionPath !== null && !['bootstrap', 'sync'].includes(command)) {
    throw new ConstructorError('CLI_ADOPTION_SCOPE', '--adopt-project-seeds solo está disponible para bootstrap y sync.');
  }
  if (options.apply && command !== 'upgrade') {
    throw new ConstructorError('CLI_APPLY_SCOPE', '--apply solo está disponible para upgrade.');
  }
  if (options.openPr && command !== 'upgrade') {
    throw new ConstructorError(
      'CLI_OPEN_PR_SCOPE',
      '--open-pr solo está disponible para upgrade.',
    );
  }
  if (options.dryRun && !['bootstrap', 'sync'].includes(command)) {
    throw new ConstructorError(
      'CLI_DRY_RUN_SCOPE',
      '--dry-run solo está disponible para bootstrap y sync.',
    );
  }
  if (options.diff && !PLANNERS.includes(command)) {
    throw new ConstructorError('CLI_DIFF_SCOPE', '--diff solo está disponible para bootstrap, sync y upgrade.');
  }
  if (
    options.injectFailureAfter
    && !['bootstrap', 'opsx-adapt', 'sync', 'upgrade'].includes(command)
  ) {
    throw new ConstructorError(
      'CLI_INJECT_SCOPE',
      '--inject-failure-after solo está disponible para fixtures mutantes.',
    );
  }
  if (
    command !== 'readiness-check'
    && (
      options.phase !== null
      || options.issue !== null
      || options.change !== null
      || options.runLocal
    )
  ) {
    throw new ConstructorError(
      'CLI_READINESS_SCOPE',
      '--phase, --issue, --change y --run-local solo están disponibles para readiness-check.',
    );
  }
  if (command !== 'gate' && (
    options.base !== null || options.changeId !== null || options.closure || options.run || options.staged
  )) {
    throw new ConstructorError(
      'CLI_GATE_SCOPE',
      '--base, --cambio, --cierre, --run y --staged solo están disponibles para gate.',
    );
  }
  if (options.json && ['hooks', 'status'].includes(command)) {
    throw new ConstructorError('CLI_JSON_SCOPE', `${command} solo escribe texto: no tiene --json.`);
  }
  if (options.session && command !== 'status') {
    throw new ConstructorError('CLI_SESSION_SCOPE', '--sesion solo está disponible para status.');
  }
  if (
    command !== 'onboarding-plan'
    && (options.answersPath !== null || options.onboardingStatePath !== null)
  ) {
    throw new ConstructorError(
      'CLI_ONBOARDING_SCOPE',
      '--answers y --state solo están disponibles para onboarding-plan.',
    );
  }
  if (command !== 'tool-catalog' && options.candidatePath !== null) {
    throw new ConstructorError(
      'CLI_TOOL_CATALOG_SCOPE',
      '--candidate solo está disponible para tool-catalog evaluate.',
    );
  }
  // Aceptar la opción y descartarla en silencio haría creer que se evaluó una
  // candidata cuando solo se listó el catálogo.
  if (
    command === 'tool-catalog'
    && options.candidatePath !== null
    && options.subcommand !== 'evaluate'
  ) {
    throw new ConstructorError(
      'CLI_TOOL_CATALOG_SCOPE',
      `--candidate no aplica a tool-catalog ${options.subcommand ?? 'list'}.`,
      { remediation: 'Use tool-catalog evaluate --candidate <ruta> o quite la opción.' },
    );
  }

  return { command, options };
}

/** Lo que choca, por qué, y cómo seguir sin perder nada. */
function conflictLines(conflicts, { apply, cut, installed }) {
  if (conflicts.length === 0) return [];
  const overlay = conflicts.some(({ owner }) => owner === 'human-overlay');
  return [
    `Choca (${conflicts.length}); no se escribe nada hasta resolverlo:`,
    ...conflicts.map(({ reason, target }) => `  ${target}: ${reason}`),
    ...(cut ? [] : [installed
      ? `Para recuperarlo: guarda aparte lo tuyo (las reglas van en \`.project-os/instructions.md\`), borra el archivo y ${apply}.${
        overlay ? ' Después devuelve tu texto fuera del bloque de PEOS.' : ''}`
      : 'Si el proyecto ya existía, usa `bootstrap --adopt`: agrega PEOS y conserva tus archivos.']),
  ];
}

export function humanPlan(result, { diff = false, journal, targetRoot } = {}) {
  const lines = [
    `[${result.status}] ${result.command}`,
    `Modo: ${result.mode ?? 'read-only'}`,
    `Mutación: ${result.mutationPerformed ? 'sí' : 'no'}`,
  ];
  if (result.incompleteTransaction) {
    lines.push(`Transacción incompleta: ${result.incompleteTransaction}`, undoHint(result.incompleteTransaction, targetRoot));
  }
  if (result.status === 'SKIP' && result.skipReason) {
    lines.push(`Motivo: ${result.skipReason}`);
  }
  const plans = PLANNERS.includes(result.command);
  const { done, operations, written } = shownPlan(result.plan, journal);
  const targets = (...kinds) => operations.filter(({ operation }) => kinds.includes(operation)).map(({ target }) => target);
  if (result.plan?.summary) {
    const summary = result.plan.summary;
    const stateChanges = result.plan.stateChanges ?? [];
    const stateFields = stateChanges.map((change) => change.field);
    const stateStatus = result.status === 'PROVENANCE_MISMATCH'
      ? 'provenance-mismatch'
      : summary.stateUpdate
        ? `update (${stateFields.join(', ') || 'file metadata'})`
        : 'stable';
    lines.push(
      `Plan: ${['create', 'adopt', 'update', 'delete', 'conflict'].map((kind) => `${kind}=${targets(kind).length}`).join(', ')}, state=${stateStatus}`,
    );
    if (result.status === 'PROVENANCE_MISMATCH') {
      lines.push('El CLI proviene de otro árbol de paquete; no se propone reparar ni escribir el repositorio.');
    }
    // En un proyecto nuevo todo el estado es nuevo: no hay nada que comparar. Y con otra versión, sus hashes no dicen nada más.
    const version = stateChanges.find(({ field }) => field === 'packageVersion');
    const installed = version?.saved !== null;
    for (const change of installed ? stateChanges.filter(({ field }) => !version || !field.endsWith('Hash')) : []) {
      lines.push(
        `Estado: ${change.field} guardado=${JSON.stringify(change.saved)} observado=${JSON.stringify(change.observed)}`,
      );
    }
    for (const candidate of result.plan.adoptionCandidates ?? []) {
      lines.push(`Adopción disponible (requiere revisión): ${candidate.target} sha256=${candidate.hash}`);
    }
    const changes = operations.filter((item) => item.diff);
    if (diff) lines.push(...changes.flatMap((operation) => ['', operation.diff]), '');
    const apply = result.command === 'upgrade' ? 'repite con `--apply`' : `repite sin \`--${result.mode}\``;
    const conflicts = operations.filter(({ operation }) => operation === 'conflict');
    if (plans && targets('create', 'update', 'delete', 'conflict', 'adopt').length + done.length > 0) {
      // `--apply` los reescribe después de la transacción, así que el plan no los trae.
      const renewsOpsx = result.command === 'upgrade' && result.mode === 'check'
        && [...targets('update'), ...written].includes(OPSX_CONTRACT_PATH);
      lines.push(
        ...done,
        ...grouped('Crea', targets('create')),
        ...grouped('Cambia', targets('update')),
        ...grouped('Borra', targets('delete')),
        ...(renewsOpsx ? [`Además, \`--apply\` pone al día los comandos de OpenSpec de tus agentes: ${result.plan.externalOwnership.generatedGlobs.join(', ')}.`] : []),
        ...conflictLines(conflicts, { apply, cut: result.incompleteTransaction, installed }),
        ...grouped('Conserva, por ser de tu proyecto', targets('preserve', 'orphan-preserve')),
      );
    }
    if (plans && summary.stateUpdate) lines.push(REGISTRY);
    if (plans && !diff && changes.length > 0 && result.mode !== 'apply') lines.push(DIFF_HINT);
    if (result.incompleteTransaction) lines.push(cutAdvice(journal));
    else if (plans && result.plan.hasDrift && result.mode !== 'apply' && conflicts.length === 0) lines.push(`Para aplicarlo: ${apply}.`);
  }
  const transactionId = result.transaction?.transactionId;
  if (transactionId) {
    lines.push(`Transacción: ${transactionId}`);
    if (plans) lines.push(undoHint(transactionId, targetRoot), REVIEW);
  }
  // Al día pero sin instalar: solo --apply puede decir cómo sigue.
  const secured = result.next || result.status !== 'IN_SYNC' ? result.secured ?? [] : [];
  if (secured.length > 0) {
    lines.push(`Por seguridad, OpenSpec pasa a usar ${secured.map(({ found, name, version }) => `${name} ${version} (antes ${found})`).join(' y ')}.`);
  }
  const kept = targets('adopt');
  if (kept.length > 0) lines.push(`Se conserva lo tuyo, sin cambios: ${kept.join(', ')}. Si alguno es de hooks, \`${CLI} hooks\` le suma lo de PEOS.`);
  if (result.pullRequest) lines.push('Tu carpeta no cambió: todo esto está en el PR. Cuando lo fusiones, tráelo con `git pull` y ejecuta `npm ci`.', `Falta: revisar y fusionar ${result.pullRequest.url}`);
  else if (result.command === 'bootstrap' && result.mutationPerformed) lines.push(nextSteps('npm ci', 'npm run'));
  else if (result.command === 'upgrade' && result.next && (result.mutationPerformed || secured.length > 0)) {
    const adapt = (result.notices ?? []).some((notice) => notice.startsWith(OPSX_PENDING));
    lines.push(nextSteps(result.next.install, result.next.run, { init: result.next.init, adapt }));
  }
  lines.push(...(result.notices ?? []).map((notice) => `Falta un paso: ${notice}`));
  return `${lines.join('\n')}\n`;
}

function humanRollback(result) {
  return [
    `[${result.status}] rollback`,
    `Transacción: ${result.transactionId}`,
    `Restauraciones: ${result.restored}`,
    ...(result.hooksReleased ? ['Git vuelve a usar .git/hooks: core.hooksPath apuntaba a una carpeta que ya no existe.'] : []),
    ...result.pendingProfiles.map((id) => (
      `Falta decidir el perfil ${id}: el rollback no cambia los perfiles declarados. Ejecuta project-os profile enable ${id} para aplicarlo o project-os profile disable ${id} para quitarlo.`
    )),
    ...result.notices.map((notice) => `Falta un paso: ${notice}`),
    '',
  ].join('\n');
}

async function runDoctorDynamic(options) {
  let module;
  try {
    module = await import('./doctor.mjs');
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') {
      throw new ConstructorError(
        'DOCTOR_MODULE_MISSING',
        'El módulo doctor no está incluido en este runtime.',
        {
          remediation: 'Restaure el paquete completo del constructor y vuelva a ejecutar.',
          cause: error,
        },
      );
    }
    throw error;
  }

  if (typeof module.runDoctor !== 'function') {
    throw new ConstructorError(
      'DOCTOR_CONTRACT_INVALID',
      'doctor.mjs debe exportar runDoctor(options).',
    );
  }
  return module.runDoctor({
    json: options.json,
    target: options.targetRoot,
    targetRoot: options.targetRoot,
  });
}

function write(value, stream = process.stdout) {
  stream.write(value);
}

export async function runCli(argv = process.argv.slice(2)) {
  let jsonRequested = argv.includes('--json');
  try {
    assertSupportedNode();
    if (argv[0] === 'tracker') {
      const { runTrackerCli } = await import('./tracker/cli.mjs');
      return runTrackerCli(argv.slice(1));
    }
    if (argv[0] === 'debt') {
      if (argv[1] === '--version' || argv[1] === '-v') {
        write(`${CONSTRUCTOR_VERSION}\n`);
        return EXIT_CODES.success;
      }
      const { runCli: runDebtCli } = await import('./debt/cli.mjs');
      return runDebtCli(argv.slice(1));
    }
    if (argv[0] === 'profile') {
      const { runProfileCli } = await import('./profile.mjs');
      return await runProfileCli(argv.slice(1));
    }
    const parsed = parseArguments(argv);
    jsonRequested = parsed.options.json;
    if (parsed.help) {
      write(HELP);
      return EXIT_CODES.success;
    }
    if (parsed.version) {
      write(`${CONSTRUCTOR_VERSION}\n`);
      return EXIT_CODES.success;
    }

    let result;
    switch (parsed.command) {
      case 'bootstrap':
      case 'sync':
        result = await runBootstrapOrSync({
          ...parsed.options,
          adoptProjectSeeds: parsed.options.adoptionPath === null ? [] : await readAdoptionConsent(parsed.options.adoptionPath),
          command: parsed.command,
        });
        break;
      case 'upgrade':
        result = await runUpgrade(parsed.options);
        break;
      case 'rollback':
        result = await runRollback(parsed.options);
        result.hooksReleased = releaseHooks(parsed.options.targetRoot);
        break;
      case 'github-plan':
        result = await runGithubPlan(parsed.options);
        break;
      case 'onboarding-plan':
        result = await runOnboardingPlan(parsed.options);
        break;
      case 'tool-catalog':
        result = await runToolCatalog(parsed.options);
        break;
      case 'opsx-check':
        result = await runOpsxCheck(parsed.options);
        break;
      case 'opsx-adapt':
        result = await runOpsxAdapt(parsed.options);
        break;
      case 'doctor':
        result = await runDoctorDynamic(parsed.options);
        break;
      case 'freshness':
        result = await runFreshness(parsed.options);
        break;
      case 'gate':
        result = await runGate(parsed.options);
        break;
      case 'status':
        result = await runStatus(parsed.options);
        break;
      case 'hooks':
        result = runHooks(parsed.options);
        break;
      case 'readiness-check':
        result = await runReadinessCheck(parsed.options);
        break;
      default:
        throw new ConstructorError('CLI_COMMAND_UNREACHABLE', 'Comando no implementado.');
    }

    // Qué se cortó y qué alcanzó a hacer lo sabe el registro de la transacción; `--json` no cambia por eso.
    const cut = result?.incompleteTransaction ?? (result?.transaction?.resumed ? result.transaction.transactionId : null);
    const journal = !jsonRequested && cut ? await readTransaction(resolve(parsed.options.targetRoot), cut) : null;
    if (typeof result?.output === 'string') {
      write(result.output);
    } else if (jsonRequested) {
      write(stableStringify(result));
    } else if (parsed.options.adopt) {
      write(adoptionText(result, { ...parsed.options, journal }));
    } else if (parsed.command === 'rollback') {
      write(humanRollback(result));
    } else if (parsed.command === 'github-plan') {
      write(githubPlanText(result.plan));
    } else if (parsed.command === 'onboarding-plan') {
      write(onboardingPlanText(result));
    } else if (parsed.command === 'tool-catalog') {
      write(toolCatalogText(result));
    } else if (parsed.command === 'freshness') {
      write(freshnessText(result));
    } else if (parsed.command === 'gate') {
      write(gateText(result));
    } else if (parsed.command === 'opsx-check') {
      write(`${result.checks.map((item) => (
        `[${item.status}] ${item.id}: ${item.summary}${item.remediation ? `\n  Recuperación: ${item.remediation}` : ''}`
      )).join('\n')}\n`);
    } else if (parsed.command !== 'doctor') {
      write(humanPlan(result, { ...parsed.options, journal }));
    }
    return result?.exitCode ?? EXIT_CODES.success;
  } catch (rawError) {
    const error = asConstructorError(rawError);
    if (jsonRequested && argv.find((argument) => !argument.startsWith('-')) === 'gate') {
      // Quien automatiza la compuerta lee siempre `veredicto`, también si escribió mal una opción.
      const result = gateError(error);
      write(stableStringify(result));
      return result.exitCode;
    }
    const payload = {
      cause: error.message,
      code: error.code,
      details: error.details,
      remediation: error.remediation,
      status: 'FAIL',
    };
    if (jsonRequested) {
      write(stableStringify(payload), process.stderr);
    } else {
      write(
        [
          `[FAIL] ${error.code}: ${error.message}`,
          ...error.details.map((detail) => `- ${detail}`),
          error.remediation ? `Recuperación: ${error.remediation}` : null,
          '',
        ].filter((line) => line !== null).join('\n'),
        process.stderr,
      );
      if (process.env.PROJECT_CONSTRUCTOR_DEBUG === '1' && error.stack) {
        write(`${error.stack}\n`, process.stderr);
      }
    }
    return error.exitCode ?? EXIT_CODES.invalid;
  }
}

export { HELP };
