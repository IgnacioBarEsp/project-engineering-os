import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import path from 'node:path';

import { ConstructorError } from './errors.mjs';
import { ASK_OUTSIDE, BLOCKED_ADVICE, run, start } from '../blueprint/core/project-constructor/run.mjs';
import { programEnvironment } from '../blueprint/core/project-constructor/toolchain.mjs';

// Lo que la compuerta necesita de Git y de los procesos. Aquí no hay reglas: están en gate.mjs.
// Nada escribe en el repositorio. Si algo no se puede leer se lanza un error: aproximar dejaría pasar en silencio.

const LINE_WIDTH = 200; // Una línea más larga cuenta como varias: un archivo minificado no es «una línea».
export const FULL_HISTORY = 'En GitHub Actions usa `fetch-depth: 0` en actions/checkout; en tu PC, `git fetch --unshallow`.';
// Las opciones van explícitas para que la configuración de git de cada PC no cambie el resultado.
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=dirty', '-M'];
const range = (mode, from) => ({ base: [from, 'HEAD'], staged: ['--cached', from], worktree: [from] })[mode];

export const cannotCompare = (code, message, remediation, details = []) => new ConstructorError(code, message, { details, remediation });

// Cada pregunta se hace una vez por repositorio abierto, y cada revisión abre el suyo: lo que cambie después lo ve la siguiente.
// Quien corra algo que pueda cambiar el proyecto, como sus pruebas, lo abre otra vez antes de volver a preguntar.
function createGit(cwd) {
  const asked = new Map();
  return (args, { allowed = [0], input, message = `git ${args[0]} no terminó bien.` } = {}) => {
    const question = JSON.stringify([args, allowed, input]);
    if (asked.has(question)) return asked.get(question);
    const { error, status, stderr, stdout } = run('git', ['--no-optional-locks', '-c', 'core.quotePath=false', ...args], {
      cwd, encoding: null, input, maxBuffer: 2 ** 29,
    });
    if (!error && allowed.includes(status)) {
      asked.set(question, stdout);
      return stdout;
    }
    const said = stderr.toString('utf8').trim();
    // Un entorno cerrado puede dejar leer `.git` y no escribir en ella.
    const denied = /Permission denied|Operation not permitted|Read-only file system/.test(said);
    const remediation = { ENOENT: 'Instala Git y comprueba que está en el PATH.', EPERM: BLOCKED_ADVICE }[error?.code]
      ?? `${denied ? `${ASK_OUTSIDE} Si no, c` : 'C'}orrige lo que indica Git y repite.`;
    throw cannotCompare('GATE_GIT_FAILED', message, remediation, error?.message ?? said.split('\n').slice(0, 5));
  };
}

export const splitNul = (output) => output.toString('utf8').split('\0').filter(Boolean);

const MAIN = ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master'];

// Dónde está el repositorio y en qué momento: sus ramas, la actual (`current`), HEAD, la fusión en curso y `fork`, de dónde
// salió este trabajo de la rama `main`.
export function openRepository(target) {
  const cwd = path.resolve(target);
  if (!existsSync(cwd)) throw cannotCompare('GATE_TARGET_MISSING', `No existe la carpeta ${cwd}.`, 'Corrige --target.');
  const ask = (...args) => createGit(cwd)(args, { message: `No puedo leer un repositorio de Git en ${cwd}.` }).toString('utf8').split('\n');
  // Con nombre completo: una etiqueta llamada `main` tiene prioridad sobre la rama y permitiría compararse consigo mismo.
  const refs = ask('for-each-ref', '--format=%(refname) %(objectname) %(symref) %(HEAD)', 'refs/heads', 'refs/remotes').map((line) => line.split(' '));
  const branches = new Map(refs);
  const local = [...branches.keys()].filter((name) => name.startsWith('refs/heads/'));
  const main = MAIN.find((name) => branches.has(name)) ?? (local.length === 1 ? local[0] : undefined);
  // `--revs-only` calla desde lo primero que no existe: HEAD sin commits, o una fusión que no hay. `a...b` escribe los dos
  // y, con `^`, su punto en común.
  const [root, shallow, inside, hooks, common, head, , , ...rest] = ask('rev-parse', '--show-toplevel', '--is-shallow-repository', '--show-prefix',
    '--git-path', 'hooks', '--git-common-dir', '--revs-only', 'HEAD', `${branches.get(main) ?? 'HEAD'}...HEAD`, 'MERGE_HEAD');
  return {
    blobs: new Map(),
    branches,
    current: refs.find(([, , , mark]) => mark === '*')?.[0] ?? (head ? '' : ask('symbolic-ref', 'HEAD')[0]), // Sin commits, la rama aún no existe.
    fork: rest.find((line) => line.startsWith('^'))?.slice(1) ?? '',
    git: createGit(root),
    head,
    hooks: inside ? null : [hooks, common], // Desde una subcarpeta son rutas relativas a ella.
    main,
    merging: rest.filter((line) => /^\w/.test(line)),
    nested: inside && existsSync(path.join(cwd, 'openspec')) ? inside : null, // PEOS está en una subcarpeta de un repositorio mayor.
    refs,
    root,
    shallow: shallow === 'true',
  };
}

// `commit` es el punto de comparación y `tip`, la punta de la rama base. Devuelve null en un repo sin commits.
// `mainBranch` dice si el proyecto declaró otra rama principal, a partir del commit de la que se encontró.
export function findBase({ branches, current, fork, git, head, main, merging: others, refs, shallow }, requested, mainBranch) {
  const stop = (code, message, remediation) => (
    shallow ? cannotCompare(code, `${message} Este clon es superficial.`, `${FULL_HISTORY} ${remediation}`) : cannotCompare(code, message, remediation)
  );
  const pick = (...names) => names.find((name) => branches.has(name));
  const commitOf = (name) => git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], { allowed: [0, 1, 128] })
    .toString('utf8').trim() || null;
  let found = requested === null ? main : pick(`refs/remotes/${requested}`, `refs/heads/${requested}`) ?? requested;
  const declared = requested === null ? mainBranch(branches.get(found)) : null;
  if (declared) found = pick(`refs/remotes/origin/${declared}`, `refs/heads/${declared}`);
  found = refs.find(([name]) => name === found)?.[2] || found; // Que diga `origin/main`, no `origin/HEAD`.
  const tip = branches.get(found) ?? (requested && commitOf(requested));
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
  const merging = requested === null ? others : [];
  const commit = fork && merging.length === 0 && tip === branches.get(main) ? fork
    : git(['merge-base', tip, head, ...merging], { allowed: [0, 1] }).toString('utf8').trim();
  if (commit === '') {
    throw stop('GATE_NO_COMMON_HISTORY', `HEAD y ${name} no tienen historia común.`, 'Elige con --base una rama de la que salga este trabajo.');
  }
  if (requested !== null && commit === head) {
    throw cannotCompare('GATE_NOTHING_TO_COMPARE', 'Todavía no hay commits nuevos que revisar en esta rama.', 'Haz el commit, o quita --base para revisar tu carpeta. En un push a la rama principal pasa el commit anterior; en GitHub Actions, --base ${{ github.event.before }}.');
  }
  const onItself = tip === head && current === found;
  return { commit, head, merging, name, onItself, tip };
}

// Lee `git diff --raw -z -M`: `:modo modo sha sha estado`, la ruta y, si se movió, antes la ruta anterior.
export function parseDiff(raw) {
  const tokens = raw.split('\0');
  const files = [];
  for (let index = 0; tokens[index]; index += 1) {
    const [, mode, , blob, status] = tokens[index].split(' ');
    const previous = status.startsWith('R') ? tokens[index += 1] : null;
    files.push({ blob, file: tokens[index += 1], previous, repository: mode === '160000', status: status[0] });
  }
  return files;
}

// Los archivos del índice y, si se revisa la carpeta, los que aún no se agregan: en una sola pregunta, con su letra delante.
export function listFiles({ git }, mode) {
  const lines = splitNul(git(['ls-files', '-z', '-t', '--cached', ...(mode === 'worktree' ? ['--others', '--exclude-standard'] : [])]));
  const [tracked, untracked] = [false, true].map((isNew) => lines.filter((line) => line.startsWith('?') === isNew).map((line) => line.slice(2)));
  return { tracked, untracked };
}

export function listChanges({ git, root }, mode, from) {
  const untracked = mode === 'worktree' ? listFiles({ git }, mode).untracked : [];
  return [
    ...parseDiff(git([...DIFF, '--raw', '-z', '--ignore-cr-at-eol', ...range(mode, from), '--']).toString('utf8')),
    // Con barra final lista git un repositorio dentro de otro.
    ...untracked.map((file) => ({ file, previous: null, repository: file.endsWith('/'), status: 'A', untracked: path.join(root, file) })),
  ];
}

export function changedFiles(repository, mode, from) {
  const files = listChanges(repository, mode, from);
  const strange = files.find(({ file }) => /["\\\p{Cc}\uFFFD]/u.test(file));
  if (strange) {
    throw cannotCompare('GATE_PATH_UNREADABLE', `El nombre de «${strange.file}» tiene caracteres que no puedo medir.`, 'Renómbralo.');
  }
  return files;
}

// Cada versión con commit de los archivos de una carpeta, de la más vieja a la más nueva. Sin `--full-history`, la
// fusión que GitHub prepara para revisar un PR escondería una carpeta que la rama creó y borró.
export function committedVersions({ git }, from, to, folder) {
  if (from === to) return [];
  return parseDiff(git([
    'log', '--reverse', '--full-history', '--no-follow', '--no-show-signature', '--format=', '--raw', '-z', '--no-abbrev', '--no-renames', `${from}..${to}`, '--', folder,
  ]).toString('utf8')).filter(({ status }) => status !== 'D');
}

// Los commits de `from`..`to`, cada uno después de sus padres, con los archivos que tocó. Una fusión, solo los que no quedan como en
// ninguna de las ramas que une.
export function commitLog({ git }, from, to) {
  return git(['log', '-c', '--reverse', '--topo-order', '--no-show-signature', '--no-renames', '--name-only', '-z', '--format=%x01%H %P', `${from}..${to}`])
    .toString('utf8').split('\x01').slice(1).map((block) => {
      const [ids, ...files] = block.split(/\0\n?/).filter(Boolean);
      const [commit, ...parents] = ids.trim().split(' ');
      return { commit, files, parents };
    });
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

// Un byte nulo es lo que Git mira para llamar binario a un archivo. Aquí no basta: el texto en UTF-16 también los lleva.
export const looksBinary = (text) => text.includes('\0') && /[\x01-\x08\x0e-\x1f]/.test(text);

function readStart(absolute) {
  const [start, handle] = [Buffer.alloc(8000), openSync(absolute)];
  try {
    return start.toString('latin1', 0, readSync(handle, start));
  } finally {
    closeSync(handle);
  }
}

function countDiskFile(absolute, isCode) {
  const stats = lstatSync(absolute);
  if (stats.isSymbolicLink()) return 1;
  if (!isCode && looksBinary(readStart(absolute))) return 0;
  return stats.size > 2 ** 21 ? Math.ceil(stats.size / LINE_WIDTH) : countText(readFileSync(absolute, 'utf8'));
}

// Líneas que cambian en cada archivo de un parche `-U0`. Cada bloque cuenta lo que añade o lo que borra, lo que
// sea mayor: cambiar una línea es una línea. Sigue las cifras del bloque para no confundir código con cabeceras.
// Un binario queda en 0; en lo que `isCode` reconoce, un byte raro no esconde nada.
export function countPatch(patch, isCode) {
  const [sizes, binaries] = [new Map(), new Set()];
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
      if (looksBinary(line) && !isCode(file)) binaries.add(file);
      pending -= 1;
      if (pending === 0) sizes.set(file, (sizes.get(file) ?? 0) + Math.max(block['+'], block['-']));
    }
  }
  binaries.forEach((name) => sizes.set(name, 0));
  return sizes;
}

// Cuenta con el parche y no con `--numstat`, que da 0 en lo que .gitattributes marca como binario y 1 en un
// archivo minificado. Los cambios de solo espacios no suman: envolver un bloque lo reindenta entero.
export function countLines({ git }, mode, from, files, isCode) {
  const sizes = countPatch(git([
    ...DIFF, '--text', '-w', '-U0', '--inter-hunk-context=0', '--src-prefix=a/', '--dst-prefix=b/', ...range(mode, from), '--',
  ]).toString('utf8'), isCode);
  for (const { file, repository, untracked } of files) {
    if (untracked && !repository) sizes.set(file, countDiskFile(untracked, isCode(file)));
  }
  return sizes;
}

// Textos de unos archivos en una revisión, en un solo proceso. Los que no existen quedan fuera del mapa.
// Lo leído se guarda: en Windows cada proceso de git cuesta más que todo el análisis. Sin revisión, `files` ya son
// nombres completos de git (`commit:ruta` o el hash del contenido).
export function readBlobs({ blobs, git }, revision, files) {
  const key = (file) => (revision === null ? file : `${revision}:${file}`);
  const missing = files.filter((file) => !blobs.has(key(file)));
  const output = missing.length > 0 ? git(['cat-file', '--batch'], { input: missing.map((file) => `${key(file)}\n`).join('') }) : null;
  let offset = 0;
  for (const file of missing) {
    const end = output.indexOf('\n', offset);
    const [, type, size] = output.toString('utf8', offset, end).match(/^[0-9a-f]+ (\w+) (\d+)$/) ?? [];
    offset = end + 1;
    blobs.set(key(file), type === 'blob' ? output.toString('utf8', offset, offset + Number(size)) : null);
    if (type) offset += Number(size) + 1;
  }
  return new Map(files.map((file) => [file, blobs.get(key(file))]).filter(([, text]) => text !== null));
}

// Una ruta de fuera haría fallar la lectura de todas las demás.
export const isInside = (file) => !path.isAbsolute(file) && !/(?:^|\/)\.\.(?:\/|$)|\n/.test(file);

// Se lee lo mismo que se revisa: un alcance sin guardar no puede cubrir un commit que no lo incluye.
export function readFiles(repository, mode, files) {
  const inside = [...new Set(files)].filter(isInside);
  if (mode !== 'worktree') return readBlobs(repository, mode === 'staged' ? '' : 'HEAD', inside);
  return new Map(inside.flatMap((file) => {
    try {
      return [[file, readFileSync(path.join(repository.root, file), 'utf8')]];
    } catch {
      return [];
    }
  }));
}

// Devuelve true si puede quedar algo vivo: el entorno cerrado de Codex no permite `taskkill` y solo cae el primero.
function killTree(child) {
  if (process.platform === 'win32') {
    const { status } = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { env: programEnvironment(), stdio: 'ignore', windowsHide: true });
    return ![0, 128].includes(status) && child.kill('SIGKILL'); // 128: ya había terminado.
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch { /* El grupo ya terminó. */ }
  return false;
}

const COLOR = /\u001b\[[0-9;]*[A-Za-z]/g;
// Así nombran un fallo node, vitest, jest, mocha, pytest, go, tsc, eslint y vite.
const FAILED_LINE = /^(?:[✖✗✘✕×●]|not ok\b|\d+\) |-* ?FAIL)|^(?!ok\b|[✓✔√]).*error\b/i;

// Quita lo que cambia entre dos corridas iguales: la duración al final, la posición y el número de orden.
export const stableText = (line) => line.trim().replace(/\s*\(?\b\d+(?:\.\d+)?\s?(?:ms|µs|s|m)\)?$/, '')
  .replace(/(?:^|[:(])\d+[:,]\d+\)?/g, '').replace(/^(?:not ok \d+|\d+\)) /, '');

// Corre un comando con tope de tiempo. Al cortarlo cae todo el árbol: matar solo a `npm` deja vivo lo que lanzó y, en
// Windows, esperando a quien lee su salida. `failures` sale de toda la salida; `tail`, solo del final. `blocked` dice que
// el entorno cerrado no le dejó lanzar sus procesos: no es un fallo del proyecto. `alive`, que puede quedar algo corriendo.
export function runCommand(command, { cwd, timeoutMs }) {
  // Un hook de git deja GIT_DIR y GIT_INDEX_FILE en el entorno y rompería las pruebas que usan git.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return new Promise((resolve) => {
    const [failures, tails, partial] = [new Set(), [[], []], ['', '']];
    let [alive, blocked, status, timedOut] = [false, false, null, false];
    const keep = (line, index) => {
      const text = line.replace(COLOR, '').trimEnd();
      if (text === '') return;
      // Con archivos llega toda la salida y después todos los errores: cada una guarda su propio final.
      const [tail, most] = running.throughFiles ? [tails[index], 20] : [tails[0], 40];
      if (tail.push(text) > most) tail.shift();
      if (FAILED_LINE.test(text.trim())) failures.add(stableText(text));
      blocked ||= running.throughFiles && /\bspawn\S* .*\bEPERM\b/.test(text);
    };
    const receive = (index, text) => {
      const lines = (partial[index] + text).split(/\r?\n/).map((line) => line.slice(0, 2000)); // Basta el principio.
      partial[index] = lines.pop();
      lines.forEach((line) => keep(line, index));
    };
    let running;
    try {
      running = start(command, [], { cwd, detached: process.platform !== 'win32', env, shell: true }, receive);
    } catch (error) {
      if (error.code !== 'EPERM') throw error;
      resolve({ alive, blocked: true, failures: [], status, tail: [error.message], timedOut });
      return;
    }
    const { child, close } = running;
    const interrupt = () => {
      killTree(child);
      close();
      process.exit(2);
    };
    const finish = () => {
      clearTimeout(timer);
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
      close();
      partial.splice(0).forEach(keep);
      resolve({ alive, blocked, failures: [...failures], status, tail: tails.flat(), timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      alive = killTree(child);
    }, timeoutMs);
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    child.once('error', (error) => { keep(error.message, 1); finish(); });
    // Un proceso que quedó en segundo plano puede retener la salida: tras `exit` se espera solo un momento.
    child.once('exit', (code) => { status = code; setTimeout(finish, 1000).unref(); });
    child.once('close', finish);
  });
}
