// Arma el texto que recibe el agente con lo que escribió la persona. Lo usan `project-os status` y, si PEOS no está
// instalado o no responde, project-os.mjs. No interpreta: copia cada sección como está escrita. Lo que no cabe se quita
// por bloques enteros, con su título, y se dice cuánto falta y qué archivo leer.

import { Buffer } from 'node:buffer';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

export const CLI = 'node .project-constructor/project-os.mjs';
export const CHANGES = 'openspec/changes';
// Un nombre con otros caracteres, o larguísimo, no entra en ninguna orden: alguien la va a pegar en su terminal.
export const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DECISIONS = 'DECISIONES.md';
const MAX_BYTES = 2048;

// Quita lo que no se ve, que podría esconder instrucciones. De un emoji se conservan su variante y su unión con otro.
export const clean = (line) => line
  .replace(/(\p{Extended_Pictographic}\uFE0F?[\u{1F3FB}-\u{1F3FF}]?(?:\u200D(?=\p{Extended_Pictographic}))?)|\p{Cf}|\p{Default_Ignorable_Code_Point}/gu, '$1')
  .replaceAll('\t', '    ').replace(/[^\S ]|\p{Cc}/gu, ' ').trimEnd();

// `tail` son las letras del final que se conservan.
function cut(text, width, tail = 0) {
  if (text.length <= width) return text;
  // De un texto enorme solo hacen falta las puntas.
  const letters = [...(text.length > 4 * MAX_BYTES ? text.slice(0, 2 * MAX_BYTES) + text.slice(-2 * MAX_BYTES) : text)];
  return letters.length <= width ? text : `${letters.slice(0, width - 1 - tail).join('')}…${letters.slice(letters.length - tail).join('')}`;
}

const indentOf = (line) => line.length - line.trimStart().length;
const isItem = (line) => /^ *(?:[-*+]|\d+[.)]) /.test(line);
const introduces = (line) => /:[\s*_]*$/.test(line);
// Dentro de un bloque de código, un comentario o una almohadilla son texto. Puede empezar en la línea de una viñeta.
const FENCE = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?![^`\r\n]*`)|~{3,})/;
const FENCED_OR_COMMENT = new RegExp(`${FENCE.source}[\\s\\S]*?(?:^[ \\t]*\\1[\`~]*[ \\t]*$|$(?![\\s\\S]))|<!--[\\s\\S]*?(?:-->|$(?![\\s\\S]))`, 'gm');

// Un bloque es lo que no se puede separar sin cambiarle el sentido: una viñeta con su sublista, un párrafo o un trozo de
// código. `titles` es bajo qué está: sus títulos y, si la lista viene presentada («No tocar nunca:»), esa línea.
function parse(markdown) {
  const text = markdown.replace(FENCED_OR_COMMENT, (all, fence) => (fence || !all.endsWith('-->') ? all : ''));
  const found = [];
  let [block, fence, gap, titles] = [null, null, false, []];
  const open = (level, lines) => {
    const title = { level, lines, titles: titles.filter((other) => other.level < level), used: false };
    titles = [...title.titles, title];
    found.push(title);
  };
  for (const line of text.split('\n').map(clean)) {
    if (fence) {
      block.lines.push(line);
      if (/^(?:`+|~+)$/.test(line.trim()) && line.trim().startsWith(fence)) fence = null;
      continue;
    }
    const mark = line.match(FENCE)?.[1];
    const level = line.match(/^(#{1,6})\s/)?.[1].length;
    if (line === '') {
      gap = true;
      continue;
    }
    const starts = isItem(line) || mark;
    if (level) {
      open(level, [line]);
      block = null;
    } else if (block && (indentOf(line) > indentOf(block.lines[0]) || !(gap || isItem(line)))) {
      block.lines.push(line);
      block.nested ||= isItem(line);
    } else {
      if (starts && block && !block.nested && introduces(block.lines.at(-1)) && !introduces(line)) {
        found.pop();
        open(isItem(block.lines[0]) ? 8 : 7, block.lines);
      } else if (!starts || introduces(line)) {
        titles = titles.filter((other) => other.level < (starts ? 8 : 7));
      }
      block = { lines: [line], nested: false, titles };
      found.push(block);
    }
    if (mark) fence = mark;
    gap = false;
  }
  // Un título sin nada debajo puede ser la regla misma: también es un bloque.
  return found.reverse().filter((item) => {
    if (!item.used) item.titles.forEach((title) => { title.used = true; });
    return !item.used;
  }).reverse();
}

// «Qué no puede faltar» es lo contrario de «Qué no se hará»: tras «Qué no» solo vale lo que habla de no hacer.
const SECTION = /^#+\s+\**(?:(?:(pedido|alcance)s?|no objetivos)(?!\p{L})|qu[eé] no(?=\s*(?:$|[^\p{L}\p{N}\s])|\s+(?:(?:se|vamos a) )?ha[crg]|\s+(?:entra|incluye)))/iu;
const sectionOf = ({ lines }) => {
  // Se mira en cada bloque: de un título enorme basta el principio.
  const found = lines[0].slice(0, 80).normalize('NFC').match(SECTION);
  return found ? (found[1] ?? 'no').toLowerCase() : undefined;
};
function section(blocks, name) {
  return blocks.flatMap((block) => {
    const at = block.titles.findLastIndex(sectionOf);
    return at >= 0 && sectionOf(block.titles[at]) === name ? [{ ...block, titles: block.titles.slice(at + 1) }] : [];
  });
}

const say = (text) => ({ lines: [`- ${clean(text)}`], titles: [] });
const trouble = (file, error, fix) => (error.huge ? `${file} es enorme: léelo completo antes de seguir.` : `No puedo leer ${file} (${error.code ?? error.message}): ${fix}.`);

function read(root, file, limit = Infinity) {
  if (statSync(path.join(root, file)).size > limit) throw Object.assign(new Error('es enorme'), { huge: true });
  return parse(readFileSync(path.join(root, file), 'utf8'));
}

function readChange(root, id, limit) {
  const file = `${CHANGES}/${id}/proposal.md`;
  try {
    const blocks = read(root, file, limit);
    const request = section(blocks, 'pedido');
    return {
      pedido: request.length > 0 ? request : [say(`«## Pedido» está vacío o no existe en ${file}: pregunta a la persona qué pidió y anótalo.`)],
      // Un límite («Fuera: …», «salvo …») importa más que otra ruta.
      alcance: section(blocks, 'alcance').map((block, index) => (
        { ...block, rank: block.titles.length === 0 && /^\s*(?:[-*+]\s+)?`?[^\s`]+`?$/.test(block.lines.join('\n')) ? index + 1e6 : index }
      )),
      no: section(blocks, 'no'),
    };
  } catch (error) {
    return { alcance: [], no: [], pedido: [say(trouble(file, error, 'créalo o arréglalo'))] };
  }
}

// El último cambio archivado: el de fecha más nueva. Entre los de un mismo día manda el commit, porque una copia recién
// bajada no conserva la hora de los archivos; el que aún no tiene commit es más nuevo, y ahí sí decide la hora.
function readLast(root, commits, limit) {
  const folder = `${CHANGES}/archive`;
  const at = (name) => path.join(root, folder, name, 'proposal.md');
  const day = (name) => name.slice(0, 10);
  const commit = (name) => commits.indexOf(`/${name}/`);
  // Una fecha inventada o futura quedaría siempre como la última. Un día de margen, por los husos horarios.
  const isPast = (name) => Date.parse(day(name)) <= Date.now() + 864e5;
  try {
    const [last] = readdirSync(path.join(root, folder))
      .filter((name) => /^\d{4}-\d\d-\d\d-/.test(name) && isPast(name) && SAFE_ID.test(name.slice(11)) && existsSync(at(name)))
      .sort((left, right) => day(right).localeCompare(day(left)) || commit(left) - commit(right) || statSync(at(right)).mtimeMs - statSync(at(left)).mtimeMs);
    const blocks = read(root, `${folder}/${last}/proposal.md`, limit);
    const request = section(blocks, 'pedido');
    const title = { lines: ['Qué no se hizo:'] };
    const left = section(blocks, 'no').map((block) => ({ ...block, titles: [title, ...block.titles] }));
    return {
      file: `${folder}/${last}/proposal.md`,
      texto: [...(request.length > 0 ? request : [say('No dice qué se pidió.')]), ...left].map((block, rank) => ({ ...block, rank })),
    };
  } catch {
    return { texto: [] }; // Nada archivado, o no se puede leer: no impide seguir.
  }
}

// Lo nuevo se agrega al final de cada lista: si no cabe todo, falta lo más viejo de cada una. Los pendientes van aparte:
// los anota el agente, y ceden antes que una regla.
function readDecisions(root, limit) {
  let blocks;
  try {
    blocks = read(root, DECISIONS, limit);
  } catch (error) {
    return { avisos: [error.code === 'ENOENT'
      ? `${DECISIONS} no existe: ahí va una línea por cada decisión o regla de la persona.`
      : trouble(DECISIONS, error, 'arréglalo')], pendientes: [], reglas: [] };
  }
  const isSeed = ({ lines }) => /^#+ (?:decisiones|vigentes|rechazadas|pendientes)$/i.test(lines[0]);
  const reglas = blocks.filter((block) => !isSeed(block)).map((block) => ({ ...block, titles: block.titles.filter(({ lines }) => !/^# decisiones$/i.test(lines[0])) }));
  const newer = new Map();
  for (const block of [...reglas].reverse()) {
    const list = block.titles.findLast(({ level }) => level <= 2);
    block.rank = newer.get(list) ?? 0;
    newer.set(list, block.rank + 1);
  }
  const isPending = ({ lines }) => /^#+ pendientes$/i.test(lines[0]);
  const { pendientes = [], rest = [] } = Object.groupBy(reglas, ({ titles }) => (titles.some(isPending) ? 'pendientes' : 'rest'));
  return { avisos: [], pendientes: pendientes.map((block) => ({ ...block, titles: block.titles.filter((title) => !isPending(title)) })), reglas: rest };
}

export function openChanges(root) {
  try {
    return readdirSync(path.join(root, CHANGES), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== 'archive').map(({ name }) => name).sort();
  } catch {
    return []; // Todavía no hay cambios.
  }
}

const sizeOf = (lines) => lines.reduce((sum, line) => sum + line.length + 1, 0);
// De un bloque largo que no cabe queda su primera línea, y se dice cuánto le falta.
function brief({ lines }) {
  const short = [lines[0], `  (… y ${lines.length - 1} líneas más)`];
  return 2 * sizeOf(short) < sizeOf(lines) ? short : lines;
}

// Los bloques que caben en `room` letras, contando sus títulos, por importancia y en su orden. Con `all`, antes de mostrar
// uno entero deja sitio para el principio de todos.
function choose(blocks, room, all) {
  const ranked = [...blocks].sort((left, right) => left.rank - right.rank);
  const [kept, shown] = [new Map(), new Set()];
  let free = room;
  const add = (block, lines) => {
    const titles = block.titles.filter((title) => !shown.has(title));
    const cost = sizeOf(lines) - sizeOf(kept.get(block) ?? []) + sizeOf(titles.flatMap((title) => title.lines));
    if (cost > free) return false;
    kept.set(block, lines);
    titles.forEach((title) => shown.add(title));
    free -= cost;
    return true;
  };
  if (all) ranked.forEach((block) => add(block, brief(block)));
  ranked.forEach((block) => add(block, block.lines) || add(block, brief(block)));
  return blocks.filter((block) => kept.has(block)).map((block) => ({ ...block, lines: kept.get(block) }));
}

// Los títulos se escriben una vez, delante del primer bloque que los lleva.
function render(blocks) {
  let current = [];
  return blocks.flatMap(({ lines, titles }) => {
    const next = titles.filter((title, index) => title !== current[index]);
    current = titles;
    return [...next.flatMap((title) => title.lines), ...lines];
  });
}

// Lo que se copia puede traer un renglón igual a los de aquí («Falta:», «/goal …»). Con sangría se ve que es una cita.
const OWN = /^[*_]*(?:Se pidió|Alcance:|Qué no se hará|Falta:|Pendientes menores|Lo último terminado|Lo que decidió la persona|AVISO|Para que tu agente|\/goal)/i;
const quote = (lines) => (lines.some((line) => OWN.test(line.slice(0, 80).normalize('NFC'))) ? lines.map((line) => `  ${line}`) : lines);

function part(title, blocks, room, hint, { all = false, width = Infinity } = {}) {
  if (blocks.length === 0) return [];
  const shorter = blocks.map((block) => ({ ...block, lines: block.lines.map((line) => cut(line, width, Math.floor(width / 2))) }));
  const kept = choose(shorter, room, all);
  const hidden = blocks.length - kept.length;
  const same = hidden === 0 && kept.every(({ lines }, index) => lines.join('\n') === blocks[index].lines.join('\n'));
  return [title, ...quote(render(kept)), ...(same ? [] : [`- ${hidden > 0 ? `y ${hidden} más` : 'Hay texto cortado'}: ${hint}`])];
}

// Llena los 2 KB. Cede primero lo ya terminado; luego el alcance, «Qué no», lo que falta y los pendientes. Antes de tocar
// un pedido o una regla, lo terminado sale entero. Después se acortan los pedidos largos, y luego se deja fuera alguno. Las
// reglas de la persona son lo último, porque nada más las recuerda; solo una lista de más de 700 letras pierde antes las
// más viejas. En cada paso busca el valor más grande que cabe.
// `tope` son los bytes a partir de los que un archivo no se copia: se manda leerlo.
export function statusText(root, { archivados = '', avisos = [], cambios = [], estado, falta = [], meta = null, todo = CLI, tope }) {
  const changes = cambios.map((id) => ({ titles: cambios.length > 1 ? [{ lines: [`${clean(id)}:`] }] : [], ...readChange(root, id, tope) }));
  const all = (name) => changes.flatMap((change) => change[name].map((block, index) => (
    { ...block, rank: block.rank ?? index, titles: [...change.titles, ...block.titles] }
  )));
  const [pedido, alcance, no] = [all('pedido'), all('alcance'), all('no')];
  const missing = falta.map((text, rank) => ({ ...say(text), rank }));
  const [decisions, last] = [readDecisions(root, tope), readLast(root, archivados, tope)];
  const proposal = cambios.length === 1 && SAFE_ID.test(cambios[0]) ? `${CHANGES}/${cambios[0]}/proposal.md` : `el proposal.md de cada cambio en ${CHANGES}/`;
  const whole = (file) => `lee ${file} completo antes de seguir.`;
  const print = ({ done, requests, room, rules, width }) => `${[
    cut(clean(estado), Math.max(room, 300)),
    ...part('Se pidió, con sus palabras:', pedido, requests, whole(proposal), { all: true, width }),
    ...part('Alcance:', alcance, room, whole(proposal), { width: room - 1 }),
    ...part('Qué no se hará:', no, room, whole(proposal), { width: room - 1 }),
    ...part('Falta:', missing, room, `lo ves todo con ${todo}`, { width: room - 1 }),
    ...part(`Pendientes menores (${DECISIONS}):`, decisions.pendientes, room, whole(DECISIONS), { width: room - 1 }),
    ...(done > 0 ? part(`Lo último terminado (${last.file}):`, last.texto, done, 'lee ese archivo.', { width: done - 1 }) : []),
    ...part(`Lo que decidió la persona (${DECISIONS}). No propongas otra vez lo rechazado:`, decisions.reglas, rules, whole(DECISIONS)),
    ...[...avisos, ...decisions.avisos].map((text) => `AVISO ${clean(text)}`),
    ...(meta ? ['Para que tu agente siga solo hasta terminar, pega:', meta] : []),
  ].join('\n')}\n`;

  const size = { done: Infinity, requests: Infinity, room: Infinity, rules: Infinity, width: Infinity };
  const fits = (change) => Buffer.byteLength(print({ ...size, ...change })) <= MAX_BYTES;
  const largest = (key, least) => {
    let [low, high] = [least, MAX_BYTES];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits({ [key]: middle })) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  for (const [key, least] of [['done', 9], ['room', 60], ['done', 0], ['width', 40], ['rules', 700], ['requests', 60], ['room', 9], ['requests', 9], ['rules', 9]]) {
    if (fits()) break;
    size[key] = largest(key, least);
  }
  // Quitar un bloque entero puede dejar sitio de sobra para lo que se acortó antes. Lo terminado no vuelve si falta algo de
  // un pedido o de una regla.
  const cutShort = Math.min(size.requests, size.rules, size.width) < Infinity;
  for (const key of [size.requests < Infinity ? 'requests' : 'width', 'room', ...(cutShort ? [] : ['done'])]) if (size[key] < Infinity) size[key] = largest(key, size[key]);
  return print(size);
}
