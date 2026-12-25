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
import { adoptionText, readAdoptionConsent } from './adoption.mjs';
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
import {
  runToolCatalog,
  toolCatalogText,
} from './tool-catalog.mjs';

const HELP = `project-os ${CONSTRUCTOR_VERSION}

Uso:
  project-os bootstrap [--target <ruta>] [--adopt] [--dry-run] [--json]
  project-os sync [--target <ruta>] [--check|--dry-run] [--json]
  project-os upgrade [--target <ruta>] <--check|--apply> [--open-pr] [--json]
  project-os doctor [--target <ruta>] [--json]
  project-os profile <enable|disable> <perfil> [--target <ruta>] [--json]
  project-os freshness [--target <ruta>] [--json]
  project-os opsx-adapt [--target <ruta>] [--json]
  project-os opsx-check [--target <ruta>] [--json]
  project-os readiness-check --phase propose --issue <n> [--target <ruta>] [--json]
  project-os readiness-check --phase archive --change <slug> [--run-local] [--target <ruta>] [--json]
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

Proyecto que ya existe:
  --adopt                         bootstrap suma PEOS sin pisar tus archivos y muestra lo que cambia.

Adopción explícita (bootstrap y sync):
  --adopt-project-seeds <json>    Lista revisada de {target, hash}; conserva los archivos existentes.

doctor, freshness, github-plan, onboarding-plan, tool-catalog, opsx-check y readiness-check son read-only. opsx-adapt muta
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
    candidatePath: null,
    change: null,
    check: false,
    dryRun: false,
    injectFailureAfter: null,
    issue: null,
    json: false,
    openPr: false,
    onboardingStatePath: null,
    phase: null,
    runLocal: false,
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
      case '--json':
        options.json = true;
        break;
      case '--run-local':
        options.runLocal = true;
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
    'github-plan',
    'onboarding-plan',
    'opsx-adapt',
    'opsx-check',
    'readiness-check',
    'rollback',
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

function humanPlan(result) {
  const lines = [
    `[${result.status}] ${result.command}`,
    `Modo: ${result.mode ?? 'read-only'}`,
    `Mutación: ${result.mutationPerformed ? 'sí' : 'no'}`,
  ];
  if (result.incompleteTransaction) {
    lines.push(`Transacción incompleta: ${result.incompleteTransaction}`);
  }
  if (result.status === 'SKIP' && result.skipReason) {
    lines.push(`Motivo: ${result.skipReason}`);
  }
  if (result.plan?.summary) {
    const summary = result.plan.summary;
    const stateFields = (result.plan.stateChanges ?? []).map((change) => change.field);
    const stateStatus = result.status === 'PROVENANCE_MISMATCH'
      ? 'provenance-mismatch'
      : summary.stateUpdate
        ? `update (${stateFields.join(', ') || 'file metadata'})`
        : 'stable';
    lines.push(
      `Plan: create=${summary.creates}, adopt=${summary.adopts ?? 0}, update=${summary.updates}, delete=${summary.deletes}, conflict=${summary.conflicts}, state=${stateStatus}`,
    );
    if (result.status === 'PROVENANCE_MISMATCH') {
      lines.push('El CLI proviene de otro árbol de paquete; no se propone reparar ni escribir el repositorio.');
    }
    for (const change of result.plan.stateChanges ?? []) {
      lines.push(
        `Estado: ${change.field} guardado=${JSON.stringify(change.saved)} observado=${JSON.stringify(change.observed)}`,
      );
    }
    for (const candidate of result.plan.adoptionCandidates ?? []) {
      lines.push(`Adopción disponible (requiere revisión): ${candidate.target} sha256=${candidate.hash}`);
    }
    for (const operation of result.plan.operations.filter((item) => item.diff)) {
      lines.push('', operation.diff);
    }
  }
  if (result.transaction?.transactionId) {
    lines.push(`Transacción: ${result.transaction.transactionId}`);
  }
  return `${lines.join('\n')}\n`;
}

function humanRollback(result) {
  return [
    `[${result.status}] rollback`,
    `Transacción: ${result.transactionId}`,
    `Restauraciones: ${result.restored}`,
    ...result.pendingProfiles.map((id) => (
      `Falta decidir el perfil ${id}: el rollback no cambia los perfiles declarados. Ejecuta project-os profile enable ${id} para aplicarlo o project-os profile disable ${id} para quitarlo.`
    )),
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
      case 'readiness-check':
        result = await runReadinessCheck(parsed.options);
        break;
      default:
        throw new ConstructorError('CLI_COMMAND_UNREACHABLE', 'Comando no implementado.');
    }

    if (typeof result?.output === 'string') {
      write(result.output);
    } else if (jsonRequested) {
      write(stableStringify(result));
    } else if (parsed.options.adopt) {
      write(adoptionText(result));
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
    } else if (parsed.command === 'opsx-check') {
      write(`${result.checks.map((item) => (
        `[${item.status}] ${item.id}: ${item.summary}${item.remediation ? `\n  Recuperación: ${item.remediation}` : ''}`
      )).join('\n')}\n`);
    } else if (parsed.command !== 'doctor') {
      write(humanPlan(result));
    }
    return result?.exitCode ?? EXIT_CODES.success;
  } catch (rawError) {
    const error = asConstructorError(rawError);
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
