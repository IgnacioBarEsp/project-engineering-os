import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ConstructorError } from './errors.mjs';

// Lo que la compuerta necesita de Git y de los procesos. Aquí no hay reglas: están en gate.mjs.
// Nada escribe en el repositorio. Si algo no se puede leer se lanza un error: aproximar dejaría pasar en silencio.

const LINE_WIDTH = 200; // Una línea más larga cuenta como varias: un archivo minificado no es «una línea».
const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_LINE = 2000; // De una línea de salida más larga solo se guarda el principio.
export const FULL_HISTORY = 'En GitHub Actions usa `fetch-depth: 0` en actions/checkout; en tu PC, `git fetch --unshallow`.';
// Las opciones van explícitas para que la configuración de git de cada PC no cambie el resultado.
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=dirty', '-M'];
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
    const { error, status, stderr, stdout } = spawnSync('git', ['--no-optional-locks', '-c', 'core.quotePath=false', ...args], {
      cwd, input, maxBuffer: 2 ** 29, windowsHide: true,
    });
    if (!error && allowed.includes(status)) return stdout;
    const remediation = error?.code === 'ENOENT' ? 'Instala Git y comprueba que está en el PATH.' : 'Corrige lo que indica Git y repite.';
    throw cannotCompare('GATE_GIT_FAILED', message, remediation, error?.message ?? stderr.toString('utf8').trim().split('\n').slice(0, 5));
  };
}

export const splitNul = (output) => output.toString('utf8').split('\0').filter(Boolean);

export function openRepository(target) {
  const cwd = path.resolve(target);
  if (!existsSync(cwd)) throw cannotCompare('GATE_TARGET_MISSING', `No existe la carpeta ${cwd}.`, 'Corrige --target.');
  const [root, shallow] = createGit(cwd)(
    ['rev-parse', '--show-toplevel', '--is-shallow-repository'], { message: `No puedo leer un repositorio de Git en ${cwd}.` },
  ).toString('utf8').trim().split('\n');
  return { git: createGit(root), root, shallow: shallow === 'true' };
}

// `commit` es el punto de comparación y `tip`, la punta de la rama base. Devuelve null en un repo sin commits.
// `mainBranch` dice si el proyecto declaró otra rama principal, a partir del commit de la que se encontró.
export function findBase({ git, shallow }, requested, mainBranch) {
  const stop = (code, message, remediation) => (
    shallow ? cannotCompare(code, `${message} Este clon es superficial.`, `${FULL_HISTORY} ${remediation}`) : cannotCompare(code, message, remediation)
  );
  // Con nombre completo: una etiqueta llamada `main` tiene prioridad sobre la rama y permitiría compararse consigo mismo.
  const branches = new Map(git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes'])
    .toString('utf8').split('\n').map((line) => line.split(' ')));
  const pick = (...names) => names.find((name) => branches.has(name));
  const commitOf = (name) => git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], { allowed: [0, 1, 128] })
    .toString('utf8').trim() || null;
  const local = [...branches.keys()].filter((name) => name.startsWith('refs/heads/'));
  let found = requested === null
    ? pick('refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master')
      ?? (local.length === 1 ? local[0] : undefined)
    : pick(`refs/remotes/${requested}`, `refs/heads/${requested}`) ?? requested;
  const declared = requested === null ? mainBranch(branches.get(found)) : null;
  if (declared) found = pick(`refs/remotes/origin/${declared}`, `refs/heads/${declared}`);
  const tip = branches.get(found) ?? (requested && commitOf(requested));
  const head = commitOf('HEAD');
  if (!tip && !head && !requested && !declared) return null;
  if (!tip && (requested || declared)) {
    throw stop('GATE_BASE_MISSING', `No encuentro «${requested || declared}» en este clon.`, 'Comprueba el nombre, o trae la rama con `git fetch origin`.');
  }
  if (!tip) {
    throw stop('GATE_BASE_UNKNOWN', 'No sé cuál es la rama principal.', 'Escríbela en .project-os/gate.json: "rama": "desarrollo". Por esta vez, usa --base <rama>.');
  }
  const name = found.replace(/^refs\/(?:heads|remotes)\//, '');
  if (!head) return { commit: tip, head: tip, merging: [], name, tip };

  // En mitad de una fusión la base buena es la del resultado, no la de la rama sola.
  const merging = [requested === null && commitOf('MERGE_HEAD')].filter(Boolean);
  const commit = git(['merge-base', tip, head, ...merging], { allowed: [0, 1] }).toString('utf8').trim();
  if (commit === '') {
    throw stop('GATE_NO_COMMON_HISTORY', `HEAD y ${name} no tienen historia común.`, 'Elige con --base una rama de la que salga este trabajo.');
  }
  if (requested !== null && commit === head) {
    throw cannotCompare('GATE_NOTHING_TO_COMPARE', 'Todavía no hay commits nuevos que revisar en esta rama.', 'Haz el commit, o quita --base para revisar tu carpeta. En un push a la rama principal pasa el commit anterior; en GitHub Actions, --base ${{ github.event.before }}.');
  }
  const onItself = git(['symbolic-ref', '-q', 'HEAD'], { allowed: [0, 1] }).toString('utf8').trim() === found;
  return { commit, head, merging, name, onItself, tip };
}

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

export function changedFiles({ git, root }, mode, from) {
  const files = parseDiff(git([...DIFF, '--raw', '-z', '--ignore-cr-at-eol', ...RANGE[mode](from), '--']).toString('utf8'));
  if (mode === 'worktree') {
    // Con barra final lista git un repositorio dentro de otro.
    files.push(...splitNul(git(['ls-files', '-z', '--others', '--exclude-standard'])).map((file) => ({
      file, previous: null, repository: file.endsWith('/'), status: 'A', untracked: path.join(root, file),
    })));
  }
  const strange = files.find(({ file }) => /["\\\p{Cc}\uFFFD]/u.test(file));
  if (strange) {
    throw cannotCompare('GATE_PATH_UNREADABLE', `El nombre de «${strange.file}» tiene caracteres que no puedo medir.`, 'Renómbralo.');
  }
  return files;
}

// Lo que todavía no tiene commit. En mitad de una fusión, lo que llega igual de la otra rama no es de este trabajo.
export function pendingFiles(repository, mode, { head, merging }) {
  return merging.reduce((files, other) => {
    const different = new Set(changedFiles(repository, mode, other).map(({ file }) => file));
    return files.filter(({ file }) => different.has(file));
  }, changedFiles(repository, mode, head));
}

const lineWeight = (line) => Math.max(1, Math.ceil(line.length / LINE_WIDTH));

export const countText = (text) => text.replace(/\n$/, '').split('\n').reduce((total, line) => total + lineWeight(line), 0);

function countDiskFile(absolute) {
  const stats = lstatSync(absolute);
  if (stats.isSymbolicLink()) return 1;
  return stats.size > MAX_READ_BYTES ? Math.ceil(stats.size / LINE_WIDTH) : countText(readFileSync(absolute, 'utf8'));
}

// Líneas que cambian en cada archivo de un parche `-U0`. Cada bloque cuenta lo que añade o lo que borra, lo que
// sea mayor: cambiar una línea es una línea. Sigue las cifras del bloque para no confundir código con cabeceras.
export function countPatch(patch) {
  const sizes = new Map();
  let [file, pending, block] = ['', 0, null];
  for (const line of patch.split('\n')) {
    const hunk = pending === 0 && line.match(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/);
    if (hunk) {
      pending = Number(hunk[1] ?? 1) + Number(hunk[2] ?? 1);
      block = { '+': 0, '-': 0 };
    } else if (pending === 0) {
      file = line.match(/^(?:--- a|\+\+\+ b)\/(.*?)\t?$/)?.[1] ?? file;
    } else if (/^[+-]/.test(line)) {
      block[line[0]] += lineWeight(line.slice(1));
      pending -= 1;
      if (pending === 0) sizes.set(file, (sizes.get(file) ?? 0) + Math.max(block['+'], block['-']));
    }
  }
  return sizes;
}

// Cuenta con el parche y no con `--numstat`, que da 0 en lo que .gitattributes marca como binario y 1 en un
// archivo minificado. Los cambios de solo espacios no suman: envolver un bloque lo reindenta entero.
export function countLines({ git }, mode, from, files) {
  const sizes = countPatch(git([
    ...DIFF, '--text', '-w', '-U0', '--inter-hunk-context=0', '--src-prefix=a/', '--dst-prefix=b/', ...RANGE[mode](from), '--',
  ]).toString('utf8'));
  for (const { file, repository, untracked } of files) {
    if (untracked && !repository) sizes.set(file, countDiskFile(untracked));
  }
  return sizes;
}

// Textos de unos archivos en una revisión, en un solo proceso. Los que no existen quedan fuera del mapa.
export function readBlobs({ git }, revision, files) {
  const contents = new Map();
  if (files.length === 0) return contents;
  const output = git(['cat-file', '--batch'], { input: files.map((file) => `${revision}:${file}\n`).join('') });
  let offset = 0;
  for (const file of files) {
    const end = output.indexOf('\n', offset);
    const [, type, size] = output.toString('utf8', offset, end).match(/^[0-9a-f]+ (\w+) (\d+)$/) ?? [];
    offset = end + 1;
    if (type === 'blob') contents.set(file, output.toString('utf8', offset, offset + Number(size)));
    if (type) offset += Number(size) + 1;
  }
  return contents;
}

// Se lee lo mismo que se revisa: un alcance sin guardar no puede cubrir un commit que no lo incluye.
export function readFiles(repository, mode, files) {
  const inside = [...new Set(files)].filter((file) => !path.isAbsolute(file) && !/(?:^|\/)\.\.(?:\/|$)|\n/.test(file));
  if (mode !== 'worktree') return readBlobs(repository, mode === 'staged' ? '' : 'HEAD', inside);
  return new Map(inside.flatMap((file) => {
    try {
      return [[file, readFileSync(path.join(repository.root, file), 'utf8')]];
    } catch {
      return [];
    }
  }));
}

function killTree({ pid }) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // El grupo ya terminó.
  }
}

const COLOR = /\u001b\[[0-9;]*[A-Za-z]/g;
// Así nombran un fallo node, vitest, jest, mocha, pytest, go, tsc, eslint y vite.
const FAILED_LINE = /^(?:[✖✗✘✕×●]|not ok\b|\d+\) |-* ?FAIL)|^(?!ok\b|[✓✔√]).*error\b/i;

// Quita lo que cambia entre dos corridas iguales: la duración al final, la posición y el número de orden.
export const stableText = (line) => line.trim().replace(/\s*\(?\b\d+(?:\.\d+)?\s?(?:ms|µs|s|m)\)?$/, '')
  .replace(/(?:^|[:(])\d+[:,]\d+\)?/g, '').replace(/^(?:not ok \d+|\d+\)) /, '');

// Corre un comando con tope de tiempo. Al cortarlo cae todo el árbol: `npm` lanza otros procesos y matar
// solo el primero deja el resto vivo, y en Windows también deja esperando a quien lee su salida.
// `failures` sale de toda la salida; `tail`, solo del final.
export function runCommand(command, { cwd, timeoutMs }) {
  // Un hook de git deja GIT_DIR y GIT_INDEX_FILE en el entorno y rompería las pruebas que usan git.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd, detached: process.platform !== 'win32', env, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    const [failures, tail, partial] = [new Set(), [], ['', '']];
    let timedOut = false;
    let status = null;
    const keep = (line) => {
      const text = line.replace(COLOR, '').trimEnd();
      if (text === '') return;
      if (tail.push(text) > 40) tail.shift();
      if (FAILED_LINE.test(text.trim())) failures.add(stableText(text));
    };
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
      partial.splice(0).forEach(keep);
      resolve({ failures: [...failures], status, tail, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    [child.stdout, child.stderr].forEach((stream, index) => stream.setEncoding('utf8').on('data', (chunk) => {
      const lines = (partial[index] + chunk).split(/\r?\n/).map((line) => line.slice(0, MAX_LINE));
      partial[index] = lines.pop();
      lines.forEach(keep);
    }));
    child.once('error', (error) => { keep(error.message); finish(); });
    // Un proceso que quedó en segundo plano puede retener la salida: tras `exit` se espera solo un momento.
    child.once('exit', (code) => { status = code; setTimeout(finish, 1000).unref(); });
    child.once('close', finish);
  });
}
