import { existsSync } from 'node:fs';

import { undoHint } from './adoption.mjs';
import { runRollback } from './commands.mjs';
import {
  CONSTRUCTOR_VERSION,
  OPSX_TRANSACTIONS_RELATIVE_PATH,
  STATE_RELATIVE_PATH,
} from './constants.mjs';
import { asConstructorError, ConstructorError } from './errors.mjs';
import { resolveInside } from './paths.mjs';
import { atomicWrite, findIncompleteTransaction } from './transaction.mjs';
import { run } from '../blueprint/core/project-constructor/run.mjs';

const RETRY = 'Corrige esa causa y repite el comando.';

function runChecked(
  runner,
  executable,
  args,
  {
    cwd,
    code,
    message,
    remediation,
    trim = true,
  },
) {
  const result = runner(executable, args, { cwd });
  if (result.error?.code === 'ENOENT') {
    throw new ConstructorError(`${code}_NOT_FOUND`, `${executable} no está disponible en PATH.`, {
      cause: result.error,
      remediation,
    });
  }
  if (result.status !== 0) {
    throw new ConstructorError(code, message, {
      details: (result.stderr || result.stdout || '').trim(),
      remediation,
    });
  }
  return trim ? result.stdout.trim() : result.stdout;
}

// Un nombre por archivo, también dentro de carpetas nuevas, tal como se llama.
function changedFiles(runner, cwd, untracked) {
  return runChecked(runner, 'git', ['status', '--porcelain', '-z', '--no-renames', `--untracked-files=${untracked}`], {
    cwd,
    code: 'UPGRADE_PR_GIT_STATUS_FAILED',
    message: 'No se pudo comprobar qué archivos cambiaron.',
    remediation: 'Comprueba `git status` y repite el comando.',
    trim: false,
  }).split('\0').filter(Boolean).map((entry) => entry.slice(3));
}

function parseExistingPullRequest(raw) {
  let values;
  try {
    values = JSON.parse(raw || '[]');
  } catch (error) {
    throw new ConstructorError(
      'UPGRADE_PR_QUERY_INVALID',
      'GitHub CLI devolvió una respuesta de PR no válida.',
      {
        cause: error,
        details: error.message,
        remediation: 'Comprueba `gh pr list` y repite el comando.',
      },
    );
  }
  return Array.isArray(values) ? values[0] ?? null : null;
}

export async function runUpgradePullRequest({
  applyUpgrade,
  runner = run,
  targetRoot,
}) {
  const pending = changedFiles(runner, targetRoot, 'normal');
  if (pending.length > 0) {
    throw new ConstructorError(
      'UPGRADE_PR_WORKTREE_DIRTY',
      '--open-pr exige un working tree limpio.',
      {
        details: pending,
        remediation: 'Conserva, commitea o aparta tus cambios antes de reintentar.',
      },
    );
  }

  runChecked(runner, 'gh', ['auth', 'status'], {
    cwd: targetRoot,
    code: 'UPGRADE_PR_GH_AUTH_REQUIRED',
    message: 'GitHub CLI no tiene una sesión autenticada utilizable.',
    remediation: 'Ejecuta `gh auth login`, verifica `gh auth status` y reintenta.',
  });
  const baseBranch = runChecked(
    runner,
    'gh',
    ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'],
    {
      cwd: targetRoot,
      code: 'UPGRADE_PR_REPOSITORY_UNAVAILABLE',
      message: 'No se pudo resolver la rama por defecto del remoto.',
      remediation: 'Verifica el remoto y `gh repo view` antes de reintentar.',
    },
  );
  if (!baseBranch) {
    throw new ConstructorError(
      'UPGRADE_PR_BASE_MISSING',
      'GitHub no informó una rama por defecto.',
      {
        remediation: 'Configura la rama por defecto del repositorio y reintenta.',
      },
    );
  }

  const git = (...args) => runner('git', args, { cwd: targetRoot }).stdout.trim();
  const currentBranch = () => git('branch', '--show-current') || git('rev-parse', 'HEAD');
  const branch = `chore/project-os-v${CONSTRUCTOR_VERSION}`;
  const start = currentBranch();
  const ahead = Number(git('rev-list', '--count', `refs/remotes/origin/${baseBranch}..HEAD`));
  if (ahead > 0 && start !== branch) {
    throw new ConstructorError('UPGRADE_PR_BRANCH_AHEAD', `${start} tiene ${ahead} commit(s) que no están en ${baseBranch} de GitHub y entrarían en el PR.`, {
      remediation: `${start === baseBranch ? 'Súbelos con `git push`' : `Cambia de rama con \`git switch ${baseBranch}\``} y repite el comando. No se escribió nada.`,
    });
  }
  const existingTip = git('for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`);
  const tip = existingTip || git('rev-parse', 'HEAD');
  // El .gitignore que sembró 1.0.0 no cubre este registro: sin esto entraría en el PR.
  if (existsSync(resolveInside(targetRoot, STATE_RELATIVE_PATH))) {
    await atomicWrite(resolveInside(targetRoot, `${OPSX_TRANSACTIONS_RELATIVE_PATH}/.gitignore`), '*\n');
  }

  let applied;
  let pushed = false;
  try {
    runChecked(runner, 'git', existingTip ? ['switch', branch] : ['switch', '-c', branch], {
      cwd: targetRoot,
      code: 'UPGRADE_PR_BRANCH_FAILED',
      message: `No se pudo crear o reutilizar ${branch}.`,
      remediation: RETRY,
    });
    applied = await applyUpgrade();
    const allowedPaths = new Set(
      applied.plan.operations
        .filter((operation) => ['create', 'delete', 'update'].includes(operation.operation))
        .map((operation) => operation.target),
    );
    if (applied.plan.summary.stateUpdate) {
      allowedPaths.add(STATE_RELATIVE_PATH);
    }
    const changed = changedFiles(runner, targetRoot, 'all');
    const unexpected = changed.filter((relative) => !allowedPaths.has(relative));
    if (unexpected.length > 0) {
      throw new ConstructorError(
        'UPGRADE_PR_SCOPE_VIOLATION',
        'Mientras se actualizaba cambiaron archivos que no son del plan.',
        {
          details: unexpected,
          remediation: 'Guárdalos o apártalos y repite el comando.',
        },
      );
    }

    if (changed.length > 0) {
      runChecked(runner, 'git', ['add', '--', ...changed], {
        cwd: targetRoot,
        code: 'UPGRADE_PR_STAGE_FAILED',
        message: 'No se pudieron preparar los archivos exactos del upgrade.',
        remediation: RETRY,
      });
      runChecked(
        runner,
        'git',
        ['commit', '-m', `chore(project-os): upgrade to v${CONSTRUCTOR_VERSION}`],
        {
          cwd: targetRoot,
          code: 'UPGRADE_PR_COMMIT_FAILED',
          message: 'No se pudo crear el commit acotado de upgrade.',
          remediation: RETRY,
        },
      );
      runChecked(runner, 'git', ['push', '--set-upstream', 'origin', branch], {
        cwd: targetRoot,
        code: 'UPGRADE_PR_PUSH_FAILED',
        message: 'No se pudo publicar la rama de upgrade.',
        remediation: RETRY,
      });
      pushed = true;
    }

    const existing = parseExistingPullRequest(runChecked(
      runner,
      'gh',
      [
        'pr',
        'list',
        '--head',
        branch,
        '--state',
        'open',
        '--json',
        'number,url',
        '--limit',
        '1',
      ],
      {
        cwd: targetRoot,
        code: 'UPGRADE_PR_QUERY_FAILED',
        message: 'No se pudo comprobar si el PR ya existe.',
        remediation: RETRY,
      },
    ));
    if (existing) {
      return {
        ...applied,
        pullRequest: {
          created: false,
          ...existing,
        },
        branch,
        baseBranch,
      };
    }
    if (changed.length === 0 && !existingTip) {
      throw new ConstructorError(
        'UPGRADE_PR_NOTHING_TO_PUBLISH',
        'La release ya está aplicada: no hay cambios que publicar.',
        { remediation: 'No falta nada.' },
      );
    }

    const url = runChecked(
      runner,
      'gh',
      [
        'pr',
        'create',
        '--base',
        baseBranch,
        '--head',
        branch,
        '--title',
        `chore(project-os): upgrade to v${CONSTRUCTOR_VERSION}`,
        '--body',
        [
          `Actualiza create-project-engineering-os a ${CONSTRUCTOR_VERSION}.`,
          '',
          'El cambio fue generado por project-os upgrade con transacción y rollback explícitos.',
        ].join('\n'),
      ],
      {
        cwd: targetRoot,
        code: 'UPGRADE_PR_CREATE_FAILED',
        message: `GitHub no pudo abrir el PR de la rama ${branch}.`,
        remediation: `Si dice que no hay commits nuevos, la actualización ya está en ${baseBranch} y no falta nada. Si no, repite el comando para abrirlo.`,
      },
    );
    return {
      ...applied,
      pullRequest: {
        created: true,
        url,
      },
      branch,
      baseBranch,
    };
  } catch (cause) {
    const error = asConstructorError(cause);
    let problem = '';
    if (currentBranch() === branch && !pushed) {
      // Sin commit devuelve los archivos la transacción; con commit, Git. `--keep` no pisa lo que alguien editó.
      git('reset', '--quiet', '--keep', tip);
      const cut = await findIncompleteTransaction(targetRoot).catch(() => null);
      if (cut || error !== cause) error.remediation = RETRY;
      const transactionId = applied?.transaction.transactionId ?? cut?.id;
      if (transactionId) {
        await runRollback({ targetRoot, transactionId }).catch((failure) => {
          problem = `\nNo se pudo deshacer: ${[failure.message, ...failure.details ?? [], failure.remediation].join(' ')}\n${undoHint(transactionId, targetRoot)}\n`;
        });
      }
    }
    if (!problem) {
      git('checkout', '--quiet', start, '--');
      if (!pushed && !existingTip) git('branch', '--quiet', '-D', branch);
    }
    const [now, left] = [currentBranch(), git('status', '--porcelain', '--untracked-files=all')];
    error.remediation = `${error.remediation ?? RETRY} ${now === start && !left
      ? `Sigues en ${start}${pushed && start === branch ? ', con la actualización ya publicada' : ' y tus archivos están como antes'}.`
      : `Estás en ${now}${left && ', con cambios sin guardar: míralos con `git status`'}. ${problem}${
        now === start ? '' : `Vuelve con \`git checkout ${start}\`.`}`}`.trim();
    throw error;
  }
}
