import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';

import { CONSTRUCTOR_VERSION, PACKAGE_NAME, STATE_RELATIVE_PATH } from './constants.mjs';
import { asConstructorError, ConstructorError } from './errors.mjs';
import { runGate } from './gate.mjs';
import { loadOpsxContract } from './opsx-check.mjs';
import { gitIgnoredTargets, preflightTarget } from './preflight.mjs';
import { OPSX_PENDING } from './superseded-seeds.mjs';
import { run } from '../blueprint/core/project-constructor/run.mjs';
import { argument, inspectTools, quoted, resolveLocalToolchain } from '../blueprint/core/project-constructor/toolchain.mjs';

// El PR se prepara en una copia aparte (`git worktree`), en la carpeta temporal del sistema y a partir de GitHub.
// En la carpeta de la persona no se escribe nada: si algo falla no hay qué deshacer, solo se borra la copia.

const BRANCH = `chore/project-os-v${CONSTRUCTOR_VERSION}`;
const TITLE = `chore(project-os): upgrade to v${CONSTRUCTOR_VERSION}`;
// El commit lleva escrito el hash de su contenido: así se reconoce la rama de esta orden si nadie la tocó.
const SEAL = 'Project-OS-Tree';
const BY_HAND = 'UPGRADE_PR_BY_HAND';
const INTERRUPTED = 'UPGRADE_PR_INTERRUPTED';
const RETRY = 'Corrige esa causa y repite el comando.';
// La copia sale de GitHub: ahí un hook no tiene lo instalado ni lo que Git ignora (Husky 8 guarda así una parte suya).
const HOOKS = `${RETRY} Si es un hook que necesita algo que no está en GitHub, hazlo a mano: en tu carpeta sí lo tiene.`;
// La copia trae todos los archivos aunque la carpeta use `sparse-checkout`, no toca los submódulos y admite rutas largas en Windows.
const PLAIN = ['core.sparseCheckout=false', 'submodule.recurse=false', 'core.longpaths=true'].flatMap((setting) => ['-c', setting]);
const SIGNALS = ['SIGHUP', 'SIGINT', 'SIGTERM'];
// Git las pone al correr un hook o un alias y mandan más que la carpeta: con ellas se escribiría en otro repositorio.
const INHERITED = ['GIT_COMMON_DIR', 'GIT_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_OPTIONAL_LOCKS', 'GIT_PREFIX', 'GIT_WORK_TREE'];

const lines = (text) => text.split('\n').filter(Boolean);
const stop = (code, message, details = [], remediation = null) => new ConstructorError(code, message, { details, remediation });

// Lo que dice `upgrade` nombra la copia, que se borra: en la carpeta de la persona la orden es la misma.
const inFolder = (text) => text.replace(/--target (?:"[^"]*"|[^\s`]+)/g, '--target .');

const upToDate = (base) => stop('UPGRADE_PR_NOTHING_TO_PUBLISH', `La versión ${CONSTRUCTOR_VERSION} ya está en ${base} de GitHub.`, [], 'No falta nada.');

const createPr = (base) => `gh pr create --base ${argument(base, '<rama>')} --head ${BRANCH} --title "${TITLE}" --body "Actualiza PEOS a ${CONSTRUCTOR_VERSION}."`;

// Una sola orden que se detiene donde falla. Mira si hay algo sin guardar antes de empezar y otra vez en la versión de
// GitHub, donde `.gitignore` puede ser otro: así `git add --all` solo encuentra la actualización. No crea ramas locales ni
// pisa archivos ignorados. PowerShell 5.1 no entiende `&&`; en la terminal equivocada es un error de sintaxis y no corre nada.
function recipe(base, tools = null) {
  const pending = 'git status --porcelain -unormal';
  const start = [`git fetch origin ${argument(base, '<rama>')}`, 'git switch --detach --no-overwrite-ignore FETCH_HEAD'];
  const steps = [
    ...(tools ? [tools] : []),
    `npx --yes ${PACKAGE_NAME}@${CONSTRUCTOR_VERSION} upgrade --target . --apply`,
    'git add --all',
    `git commit -m "${TITLE}"`,
    `git push --no-follow-tags origin HEAD:refs/heads/${BRANCH}`,
    createPr(base),
    'git switch -',
  ];
  const powershell = process.platform === 'win32' && !process.env.MSYSTEM; // Git Bash pone MSYSTEM.
  const nest = (list) => list.reduceRight((rest, step) => `${step}; if ($?) { ${rest} }`);
  return [
    `Para hacerlo a mano, ejecuta en tu carpeta esta orden de ${powershell ? 'PowerShell' : 'bash o zsh'}. Si un paso falla, no sigue:`,
    powershell
      ? `  if (${pending}) { ${pending} } else { ${nest([...start, `if (${pending}) { ${pending}; git switch - } else { ${nest(steps)} }`])} }`
      : `  ! ${pending} | grep . && ${[...start, `{ ! ${pending} | grep . || { git switch -; false; }; }`, ...steps].join(' && ')}`,
    'Si muestra una lista de archivos y se detiene, no cambió ni publicó nada: son tuyos y están sin guardar, o en GitHub no están en .gitignore. '
      + 'Guárdalos con un commit o, si son privados, sácalos de la carpeta. Después repítela.',
    'Si se detiene más adelante, aparta lo que dejó a medias con `git stash push --include-untracked` y vuelve a tu rama con `git switch -`. '
      + 'Lo apartado no se pierde: queda en `git stash list`. Si no había nada que apartar, Git lo dice y no cambia nada.',
  ].join('\n');
}

// `upgrade` habla de la copia, que no tiene nada instalado y se borra: aquí se dice qué hacer en la carpeta de la persona.
const NEEDS_TOOLS = {
  TOOLCHAIN_OUTDATED: 'Este proyecto necesita instalar la versión nueva de PEOS antes de actualizar, y eso se hace en tu carpeta.',
  UPGRADE_DEPENDENCY_COLLISION: null,
  UPGRADE_LOCKFILE_UNUSABLE: null,
};
async function upgradeCopy({ applyUpgrade, base, state }) {
  const installed = path.join(state.copy, STATE_RELATIVE_PATH);
  if (!existsSync(installed)) {
    throw stop('UPGRADE_PR_BASE_WITHOUT_PEOS', `La rama ${base} de GitHub aún no tiene PEOS.`, [], 'Si ya lo tienes en tu carpeta, súbelo a esa rama y repite el comando.');
  }
  state.help = recipe(base);
  try {
    return await applyUpgrade(state.copy);
  } catch (error) {
    if (error.remediation) error.remediation = inFolder(error.remediation);
    if (error.code in NEEDS_TOOLS) {
      state.help = '';
      if (JSON.parse(readFileSync(installed, 'utf8')).packageVersion === CONSTRUCTOR_VERSION) throw upToDate(base);
      const { command } = inspectTools(resolveLocalToolchain(state.copy), CONSTRUCTOR_VERSION, state.copy);
      // pnpm 11 instala pero sale con error si un paquete trae scripts sin aprobar: la orden se detendría ahí.
      state.help = recipe(base, command.replace(/^pnpm add/, 'pnpm add --ignore-scripts'));
      throw stop(BY_HAND, NEEDS_TOOLS[error.code] ?? error.message);
    }
    if (error.code === 'CLI_OUTDATED') {
      state.help = '';
      error.remediation = error.remediation.replace('--apply`', '--apply --open-pr`');
    }
    if (error.code === 'PLAN_CONFLICT') {
      state.help = ''; // A mano chocaría igual: también parte de GitHub.
      error.remediation += ` Repítelo cuando ese cambio esté en ${base} de GitHub.`;
    }
    throw error;
  }
}

/** `state` cuenta lo que quien llama necesita al terminar: la copia por borrar, qué se publicó y cómo seguir a mano. */
async function openPullRequest({ applyUpgrade, state, step, targetRoot }) {
  const git = (args, [code, message, remediation]) => step('git', [...PLAIN, ...args], code, message, { cwd: state.copy, remediation });

  await step('gh', ['auth', 'status'], 'UPGRADE_PR_GH_AUTH_REQUIRED', 'GitHub CLI no tiene una sesión autenticada utilizable.', {
    missing: 'Instálalo desde https://cli.github.com, ejecuta `gh auth login` y repite el comando.',
    remediation: 'Ejecuta `gh auth login`, verifica `gh auth status` y reintenta.',
  });
  await preflightTarget(targetRoot, { writable: false });
  const base = await step(
    'gh',
    ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'],
    'UPGRADE_PR_REPOSITORY_UNAVAILABLE',
    'No se pudo resolver la rama por defecto del remoto.',
    { remediation: 'Verifica el remoto y `gh repo view` antes de reintentar.' },
  );
  if (!base) throw stop('UPGRADE_PR_BASE_MISSING', 'GitHub no informó una rama por defecto.', [], 'Configura la rama por defecto del repositorio y reintenta.');

  const COPY = ['UPGRADE_PR_COPY_FAILED', 'Git no pudo preparar la copia temporal del proyecto.'];
  const FETCH = ['UPGRADE_PR_FETCH_FAILED', `No se pudo traer ${base} desde GitHub.`];
  state.copy = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os-copia-')));
  await step('git', ['worktree', 'add', '--quiet', '--detach', '--no-checkout', state.copy], ...COPY);
  const remotes = lines(await git(['remote', '-v'], FETCH)).map((line) => /^origin\t(.+) \(\w+\)/.exec(line)?.[1]).filter(Boolean);
  // Traer por https y subir por ssh es normal: se compara `dueño/proyecto`.
  const projects = new Set(remotes.map((url) => url.replace(/\/*$|\.git\/*$/, '').split(/[/:\\]/).slice(-2).join('/').toLowerCase()));
  if (projects.size > 1) {
    throw stop('UPGRADE_PR_PUSH_ELSEWHERE', 'Tu origin trae de un repositorio y sube a otro: el PR quedaría sin su rama.', [...projects], 'Mira los dos con `git remote -v`. '
      + 'Si puedes subir ramas al primero, quita el otro con `git config --unset-all remote.origin.pushurl` y repite el comando. Si no, pide a quien lo mantiene que lo ejecute.');
  }
  // Desde la copia y sin `refmap`, traer no cambia el FETCH_HEAD ni las ramas remotas que ve la persona.
  const refs = [base, BRANCH].map((name) => `refs/heads/${name}`);
  const heads = Object.fromEntries(lines(await git(['ls-remote', 'origin', ...refs], FETCH)).map((line) => line.split('\t').reverse()));
  const [start, tip] = refs.map((ref) => heads[ref]);
  if (!start) throw stop(FETCH[0], `El remoto origin no tiene la rama ${base}.`, [], 'Comprueba con `git remote -v` que origin sea este proyecto y repite.');
  await git(['fetch', '--quiet', '--no-tags', '--refmap=', 'origin', ...Object.keys(heads)], FETCH);
  await git(['reset', '--quiet', '--hard', start], COPY);

  const gated = existsSync(path.join(state.copy, '.project-os/gate.json'));
  const applied = await upgradeCopy({ applyUpgrade, base, state });
  const notices = applied.notices.map(inFolder).map((notice) => (notice.startsWith(OPSX_PENDING) ? `con el PR ya fusionado, sigue esto. ${notice}` : notice));
  const planned = applied.plan.operations.filter(({ operation }) => ['create', 'delete', 'update'].includes(operation)).map(({ target }) => target);
  const ignored = gitIgnoredTargets(state.copy, planned);
  if (ignored.length > 0) throw stop(BY_HAND, 'Tu .gitignore excluye archivos que esta versión cambia: el PR no los llevaría y los tuyos quedarían viejos.', ignored);

  // Sin mirar mayúsculas: en Windows, Git da el nombre que ya tenía la carpeta, `Docs/` y no `docs/`.
  const STAGE = ['UPGRADE_PR_STAGE_FAILED', 'No se pudieron preparar los archivos de la actualización.'];
  const known = new Set([...planned, STATE_RELATIVE_PATH].map((name) => name.toLowerCase()));
  const changed = (await git(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'], STAGE))
    .split('\0').map((entry) => entry.slice(3)).filter((name) => known.has(name.toLowerCase()));
  if (changed.length > 0) await git(['add', '--all', '--', ...changed], STAGE);
  state.help = '';
  if (!await git(['diff', '--cached', '--name-only'], STAGE)) throw upToDate(base);

  const QUERY = ['UPGRADE_PR_QUERY_FAILED', 'No se pudo comprobar si el PR ya existe.'];
  let existing = null;
  let commits = [];
  let foreign = [];
  if (tip) {
    const answer = await step('gh', ['pr', 'list', '--head', BRANCH, '--state', 'open', '--json', 'number,url', '--limit', '1'], ...QUERY);
    try {
      existing = JSON.parse(answer)[0] ?? null;
    } catch (error) {
      throw stop(...QUERY, `GitHub CLI respondió algo que no se entiende: ${error.message}`);
    }
    // El sello se busca en todo el mensaje: un hook puede escribir debajo.
    commits = (await git(['log', '-z', '--no-merges', '--no-show-signature', '--format=%T%x09%h %s%x09%B', `${start}..${tip}`], QUERY)).split('\0').filter(Boolean).map((entry) => entry.split('\t'));
    // Un merge puede traer archivos propios. Los de OpenSpec valen aunque aquí no esté instalado.
    const { matchers } = await loadOpsxContract(state.copy).catch(() => ({ matchers: [] }));
    const managed = new Set([...applied.plan.operations.map(({ target }) => target), STATE_RELATIVE_PATH].map((name) => name.toLowerCase()));
    foreign = [
      ...commits.filter(([tree, , ...message]) => !message.join().includes(`${SEAL}: ${tree}`)).map(([, name]) => name),
      ...(await git(['diff', '-z', '--name-only', '--no-renames', `${start}...${tip}`], QUERY)).split('\0')
        .filter((name) => name && !managed.has(name.toLowerCase()) && !matchers.some((matcher) => matcher.test(name))),
    ];
  }
  if (foreign.length > 0) {
    throw stop('UPGRADE_PR_BRANCH_FOREIGN', `La rama ${BRANCH} ya está en GitHub y tiene cambios que no hizo esta orden. No la toqué.`, foreign, existing
      ? `Sigue en su PR: ${existing.url}`
      : `Míralos en GitHub. Si son de la actualización, abre su PR con \`${createPr(base)}\`. Si son de otro trabajo, cámbiale el nombre a la rama en GitHub y repite el comando.`);
  }

  if (commits.length === 0) {
    const COMMIT = ['UPGRADE_PR_COMMIT_FAILED', 'Git no aceptó el commit de la actualización.', HOOKS];
    state.help = recipe(base);
    const seal = await git(['write-tree'], COMMIT);
    await git(['commit', '--quiet', '-m', TITLE, '-m', `${SEAL}: ${seal}`], COMMIT);
    const altered = lines(await git(['diff', '--name-only', seal, 'HEAD'], COMMIT));
    if (altered.length > 0) throw stop(BY_HAND, 'Un hook de tu proyecto cambió archivos al hacer el commit: el PR ya no sería solo la actualización.', altered);
    // El hook de PEOS busca el PEOS instalado, no lo encuentra en la copia y deja pasar: la compuerta la corre esta orden, igual que la CI.
    const { fallas, veredicto } = gated ? await runGate({ base: start, targetRoot: state.copy }) : {};
    if (['FALLA', 'FALTA_PERSONA'].includes(veredicto)) {
      throw stop('UPGRADE_PR_GATE_REJECTED', 'La compuerta de tu proyecto no acepta esta actualización.', fallas.map(({ accion, texto }) => `${texto} Qué hacer: ${accion}`));
    }
    const hooks = await git(['rev-parse', '--git-path', 'hooks'], COMMIT);
    if (!existsSync(path.resolve(state.copy, hooks)) && existsSync(path.resolve(targetRoot, hooks))) {
      notices.push(`mira la CI del PR. Tus hooks de ${hooks} no están en ${base} de GitHub y no revisaron este commit.`);
    }
    state.outcome = 'Si la rama alcanzó a subir, al repetir se sigue desde ella.';
    await git(['push', '--quiet', '--no-follow-tags', 'origin', `HEAD:refs/heads/${BRANCH}`], ['UPGRADE_PR_PUSH_FAILED', 'No se pudo subir la rama de la actualización.', HOOKS]);
    state.help = '';
  }
  state.outcome = `La rama ${BRANCH} ya está en GitHub: al repetir se abre su PR.`;
  const body = `Actualiza ${PACKAGE_NAME} a ${CONSTRUCTOR_VERSION}.\n\nLo generó PEOS con \`upgrade --apply --open-pr\` y contiene solo los archivos de la actualización.${
    // Quien lo fusiona no vio la terminal. Lo pendiente de OpenSpec es de este equipo y puede llevar sus rutas.
    applied.notices.filter((notice) => !notice.startsWith(OPSX_PENDING)).map((notice) => `\n\n${notice}`).join('')}`;
  const url = existing?.url ?? await step(
    'gh',
    ['pr', 'create', '--base', base, '--head', BRANCH, '--title', TITLE, '--body', body],
    'UPGRADE_PR_CREATE_FAILED',
    `GitHub no pudo abrir el PR de la rama ${BRANCH}.`,
  );
  return {
    ...applied,
    baseBranch: base,
    branch: BRANCH,
    mutationPerformed: !existing,
    next: null,
    notices,
    pullRequest: { created: !existing, ...existing, url },
    rollback: null,
    transaction: null,
  };
}

export async function runUpgradePullRequest({ applyUpgrade, runner = run, targetRoot }) {
  const inherited = Object.fromEntries(INHERITED.filter((name) => name in process.env).map((name) => [name, process.env[name]]));
  for (const name of INHERITED) delete process.env[name];
  process.env.GIT_OPTIONAL_LOCKS = '0'; // Mirar el estado de la carpeta tampoco reescribe su índice.
  // Con Ctrl+C termina el paso en curso y se borra la copia, en vez de morir a mitad.
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  for (const signal of SIGNALS) process.on(signal, interrupt);
  const state = { copy: null, help: '', outcome: 'No se publicó nada.' };

  const step = async (executable, args, code, message, { cwd = targetRoot, missing = null, remediation = null } = {}) => {
    await nextTurn();
    if (interrupted) throw stop(INTERRUPTED, 'Cortaste el comando.', [], 'Para seguir, repítelo.');
    const { error, status, stderr, stdout } = runner(executable, args, { cwd });
    if (error?.code === 'ENOENT') throw stop(`${code}_NOT_FOUND`, `${executable} no está disponible en PATH.`, [], missing);
    if (status !== 0) throw stop(code, message, (stderr || stdout || error?.message || '').trim(), remediation);
    return stdout.trimEnd();
  };

  const discard = async () => {
    if (!state.copy) return '';
    try {
      // Node quita un enlace sin entrar en él; Git, en Windows, puede vaciar la carpeta a la que apunta.
      // `.git` va al final: sin él, Git ya no reconoce la copia y el comando de abajo fallaría.
      for (const name of [...(await readdir(state.copy)).filter((entry) => entry !== '.git'), '']) {
        await rm(path.join(state.copy, name), { force: true, maxRetries: 5, recursive: true, retryDelay: 100 });
      }
    } catch {
      return `Otro programa está usando la copia temporal: cuando termine, bórrala con \`git -c core.longpaths=true worktree remove --force ${quoted(state.copy.replaceAll(path.sep, '/'), '<carpeta>')}\`.`;
    }
    runner('git', ['worktree', 'remove', '--force', state.copy], { cwd: targetRoot });
    return '';
  };

  try {
    const result = await openPullRequest({ applyUpgrade, state, step, targetRoot });
    const left = await discard();
    return left ? { ...result, notices: [...result.notices, left] } : result;
  } catch (cause) {
    const error = asConstructorError(cause);
    // Un consejo sobre la copia no sirve: su carpeta y su transacción se borran aquí.
    const stale = error !== cause || /--transaction /.test(error.remediation) || (state.copy && error.remediation?.includes(path.basename(state.copy)));
    const advice = (stale ? null : error.remediation) ?? (error.code === BY_HAND ? '' : RETRY);
    error.details = error.details.filter((detail) => detail && !detail.startsWith('transaction='));
    error.remediation = [advice, `Tu carpeta no cambió. ${state.outcome}`, await discard()].filter(Boolean).join(' ')
      + (state.help && error.code !== INTERRUPTED ? `\n${state.help}` : '');
    throw error;
  } finally {
    for (const signal of SIGNALS) process.off(signal, interrupt);
    delete process.env.GIT_OPTIONAL_LOCKS;
    Object.assign(process.env, inherited);
  }
}
