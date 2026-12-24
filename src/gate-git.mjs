import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ConstructorError } from './errors.mjs';

// Lo que la compuerta necesita de Git y de los procesos. Aquí no hay reglas: están en gate.mjs.
// Nada escribe en el repositorio. Si algo no se puede leer se lanza un error: aproximar dejaría pasar en silencio.

const LINE_WIDTH = 200; // Una línea más larga cuenta como varias: un archivo minificado no es «una línea».
const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_ARGUMENTS = 24_000; // Windows limita la línea de comandos a 32 767 caracteres.
const FULL_HISTORY = 'En GitHub Actions usa `fetch-depth: 0` en actions/checkout; en tu PC, `git fetch --unshallow`.';
// Las opciones van explícitas para que la configuración de git de cada PC no cambie el resultado.
const DIFF = ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=dirty', '-M'];
const RANGE = {
  base: (from) => [from, 'HEAD'],
  staged: (from) => ['--cached', from],
  worktree: (from) => [from],
};

export function cannotCompare(code, message, remediation, details = []) {
  return new ConstructorError(code, message, { details, remediation });
}

function createGit(cwd) {
  return (args, { allowed = [0], input, message = `git ${args[0]} no terminó bien.` } = {}) => {
    const result = spawnSync('git', ['--no-optional-locks', '--literal-pathspecs', ...args], {
      cwd, input, maxBuffer: 2 ** 29, windowsHide: true,
    });
    if (result.error || !allowed.includes(result.status)) {
      throw cannotCompare(
        'GATE_GIT_FAILED',
        message,
        result.error?.code === 'ENOENT' ? 'Instala Git y comprueba que está en el PATH.' : 'Corrige lo que indica Git y repite.',
        result.error?.message ?? result.stderr.toString('utf8').trim().split('\n').slice(0, 5),
      );
    }
    return result.stdout;
  };
}

export const splitNul = (output) => output.toString('utf8').split('\0').filter(Boolean);

export function openRepository(target) {
  const cwd = path.resolve(target);
  if (!existsSync(cwd)) throw cannotCompare('GATE_TARGET_MISSING', `No existe la carpeta ${cwd}.`, 'Corrige --target.');
  const [root, gitDir, shallow] = createGit(cwd)(
    ['rev-parse', '--show-toplevel', '--absolute-git-dir', '--is-shallow-repository'],
    { message: `No puedo leer un repositorio de Git en ${cwd}.` },
  ).toString('utf8').trim().split('\n');
  return { git: createGit(root), gitDir, root, shallow: shallow === 'true' };
}

// --- Contra qué se compara -------------------------------------------------------------------------------

// Un solo proceso resuelve todos los candidatos. Las ramas van con nombre completo porque una etiqueta
// llamada `main` tiene prioridad sobre la rama y permitiría compararse consigo mismo.
function resolveCommits(git, names) {
  const output = git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
    input: names.map((name) => `${name}^{commit}\n`).join(''),
  }).toString('utf8').split('\n');
  return names.map((name, index) => {
    const commit = output[index].match(/^([0-9a-f]{40,}) commit$/)?.[1];
    return commit ? { commit, name } : null;
  });
}

function onlyBranch(git) {
  const branches = git(['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads']).toString('utf8').trim();
  const [commit, name] = branches.split(' ');
  return { empty: branches === '', reference: branches && !branches.includes('\n') ? { commit, name } : null };
}

// `commit` es el punto de comparación y `tip`, la punta de la rama base. Ambos son null en un repo sin commits.
export function findBase({ git, gitDir, shallow }, requested) {
  if (requested !== null && (requested.trim() === '' || /[\0\r\n]/.test(requested))) {
    throw cannotCompare('GATE_BASE_INVALID', '--base está vacío o no es una referencia.', 'Pasa una rama o un commit.');
  }
  const candidates = requested === null
    ? ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master']
    : [`refs/remotes/${requested}`, `refs/heads/${requested}`, requested];
  const [head, ...found] = resolveCommits(git, ['HEAD', ...candidates]);
  let reference = found.find(Boolean);
  if (!reference && requested !== null) {
    throw cannotCompare(
      'GATE_BASE_MISSING',
      `No encuentro «${requested}» en este clon${shallow ? ', que es superficial' : ''}.`,
      shallow ? FULL_HISTORY : 'Comprueba el nombre, o trae la rama con `git fetch origin`.',
    );
  }
  if (!reference) {
    const branch = onlyBranch(git);
    if (branch.empty && !head) return { commit: null, head: null, tip: null };
    if (!branch.reference) {
      throw cannotCompare('GATE_BASE_UNKNOWN', 'No sé cuál es la rama principal.', `${shallow ? `${FULL_HISTORY} ` : ''}Indícala con --base <rama>.`);
    }
    ({ reference } = branch);
  }
  const name = reference.name.replace(/^refs\/(?:heads|remotes)\//, '');
  if (!head) return { commit: reference.commit, head: null, name, tip: reference.commit };

  // En mitad de una fusión la base buena es la del resultado, no la de la rama sola.
  const mergeHead = path.join(gitDir, 'MERGE_HEAD');
  const merging = requested === null && existsSync(mergeHead) ? readFileSync(mergeHead, 'utf8').trim().split('\n') : [];
  const commit = git(['merge-base', reference.commit, head.commit, ...merging], { allowed: [0, 1] }).toString('utf8').trim();
  if (commit === '') {
    throw cannotCompare(
      'GATE_NO_COMMON_HISTORY',
      `HEAD y ${name} no tienen historia común${shallow ? ' en este clon, que es superficial' : ''}.`,
      shallow ? FULL_HISTORY : 'Elige con --base una rama de la que salga este trabajo.',
    );
  }
  if (requested !== null && commit === head.commit) {
    throw cannotCompare(
      'GATE_NOTHING_TO_COMPARE',
      `HEAD ya está dentro de ${name}: no hay nada que comparar.`,
      'En un push a la rama principal pasa el commit anterior al push; en GitHub Actions, --base ${{ github.event.before }}.',
    );
  }
  return {
    commit,
    head: head.commit,
    name,
    onItself: readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim() === `ref: ${reference.name}`,
    tip: reference.commit,
  };
}

// --- Qué cambió ------------------------------------------------------------------------------------------

// Lee `git diff --raw -z -M`: `:modo modo sha sha estado`, la ruta y, si se movió, antes la ruta anterior.
export function parseDiff(raw) {
  const tokens = raw.split('\0');
  const files = [];
  for (let index = 0; tokens[index]; index += 1) {
    const [, mode, , , status] = tokens[index].split(' ');
    const previous = status.startsWith('R') ? tokens[index += 1] : null;
    files.push({ file: tokens[index += 1], previous, repository: mode === '160000', status: status[0] });
  }
  return files;
}

export function changedFiles({ git, root, shallow }, mode, base) {
  const from = base.commit ?? git(['hash-object', '-t', 'tree', '--stdin'], { input: '' }).toString('utf8').trim();
  const files = parseDiff(git(['diff', '--raw', '-z', '--ignore-cr-at-eol', ...DIFF, ...RANGE[mode](from), '--']).toString('utf8'));
  if (mode === 'worktree') {
    // Con barra final lista git un repositorio dentro de otro.
    files.push(...splitNul(git(['ls-files', '-z', '--others', '--exclude-standard'])).map((file) => ({
      file, previous: null, repository: file.endsWith('/'), status: 'A', untracked: path.join(root, file),
    })));
  }
  const unreadable = files.find(({ file }) => file.includes('\uFFFD'));
  if (unreadable) {
    throw cannotCompare('GATE_PATH_UNREADABLE', `El nombre de ${unreadable.file} no es UTF-8 y no puedo medirlo.`, 'Renómbralo.');
  }
  if (shallow && base.commit === base.head && files.length === 0) {
    throw cannotCompare('GATE_SHALLOW', 'Este clon es superficial y no deja ver qué cambió.', `${FULL_HISTORY} Después usa --base <rama>.`);
  }
  return files;
}

const lineWeight = (line) => Math.max(1, Math.ceil(line.length / LINE_WIDTH));

export function countText(text) {
  return text.replace(/\n$/, '').split('\n').reduce((total, line) => total + lineWeight(line), 0);
}

function countDiskFile(absolute) {
  const stats = lstatSync(absolute);
  if (stats.isSymbolicLink()) return 1;
  return stats.size > MAX_READ_BYTES ? Math.ceil(stats.size / LINE_WIDTH) : countText(readFileSync(absolute, 'utf8'));
}

// Suma lo añadido y lo borrado en un parche `-U0`. Sigue las cifras de cada bloque para no confundir una
// línea de código que empieza por `--- ` con una cabecera.
export function countPatch(patch) {
  let [total, pending] = [0, 0];
  for (const line of patch.split('\n')) {
    const hunk = pending === 0 && line.match(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/);
    if (hunk) {
      pending = Number(hunk[1] ?? 1) + Number(hunk[2] ?? 1);
    } else if (pending > 0 && /^[+-]/.test(line)) {
      total += lineWeight(line.slice(1));
      pending -= 1;
    }
  }
  return total;
}

// Cuenta con el parche y no con `--numstat`, que da 0 en lo que .gitattributes marca como binario y 1 en un
// archivo minificado. Los cambios de solo espacios no suman: envolver un bloque lo reindenta entero.
// Un archivo movido cuenta entero si `previous` es null, porque git lo ve como nuevo.
export function countLines({ git }, mode, base, files) {
  let lines = 0;
  let size = 0;
  const batches = [[]];
  for (const { file, previous, repository, untracked } of files) {
    if (untracked) {
      lines += repository ? 0 : countDiskFile(untracked);
      continue;
    }
    const paths = previous ? [previous, file] : [file];
    const length = paths.join(' ').length + 1;
    size += length;
    if (size > MAX_ARGUMENTS) {
      batches.push([]);
      size = length;
    }
    batches.at(-1).push(...paths);
  }
  for (const paths of batches.filter((batch) => batch.length > 0)) {
    lines += countPatch(git([
      'diff', '--text', '-w', '-U0', '--inter-hunk-context=0', ...DIFF, ...RANGE[mode](base.commit), '--', ...paths,
    ]).toString('utf8'));
  }
  return lines;
}

// --- Qué dicen los archivos ------------------------------------------------------------------------------

// Lee objetos `<revisión>:<ruta>` en un solo proceso. Los que no existen quedan fuera del mapa.
export function readBlobs({ git }, names) {
  const contents = new Map();
  if (names.length === 0) return contents;
  const output = git(['cat-file', '--batch'], { input: names.map((name) => `${name}\n`).join('') });
  let offset = 0;
  for (const name of names) {
    const end = output.indexOf('\n', offset);
    const [, type, size] = output.toString('utf8', offset, end).match(/^[0-9a-f]+ (\w+) (\d+)$/) ?? [];
    offset = end + 1;
    if (type === 'blob') contents.set(name, output.toString('utf8', offset, offset + Number(size)));
    if (type) offset += Number(size) + 1;
  }
  return contents;
}

// Se lee lo mismo que se revisa: un alcance sin guardar no puede cubrir un commit que no lo incluye.
export function readFiles(repository, mode, files) {
  const inside = [...new Set(files)].filter((file) => !path.isAbsolute(file) && !/(?:^|\/)\.\.(?:\/|$)|\n/.test(file));
  if (mode !== 'worktree') {
    const prefix = mode === 'staged' ? ':' : 'HEAD:';
    const blobs = readBlobs(repository, inside.map((file) => prefix + file));
    return new Map([...blobs].map(([name, text]) => [name.slice(prefix.length), text]));
  }
  return new Map(inside.flatMap((file) => {
    try {
      return [[file, readFileSync(path.join(repository.root, file), 'utf8')]];
    } catch {
      return [];
    }
  }));
}

// --- Comandos del proyecto -------------------------------------------------------------------------------

function killTree(child) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // El grupo ya terminó.
  }
}

// Corre un comando con tope de tiempo. Al cortarlo cae todo el árbol: `npm` lanza otros procesos y matar
// solo el primero deja el resto vivo, y en Windows también deja esperando a quien lee su salida.
export function runCommand(command, { cwd, tailLines, timeoutMs }) {
  // Un hook de git deja GIT_DIR y GIT_INDEX_FILE en el entorno y rompería las pruebas que usan git.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd, detached: process.platform !== 'win32', env, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let output = '';
    let timedOut = false;
    let status = null;
    const interrupt = () => {
      killTree(child);
      process.exit(2);
    };
    const finish = () => {
      clearTimeout(timer);
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ status, tail: output.trimEnd().split(/\r?\n/).slice(-tailLines), timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (chunk) => { output = (output + chunk).slice(-200_000); });
    }
    child.once('error', (error) => { output += error.message; finish(); });
    // Un proceso que quedó en segundo plano puede retener la salida: tras `exit` se espera solo un momento.
    child.once('exit', (code) => { status = code; setTimeout(finish, 1000).unref(); });
    child.once('close', finish);
  });
}
