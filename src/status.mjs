import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { openRepository } from './gate-git.mjs';
import { parseProposal, runGate } from './gate.mjs';
import { CLI, commitGuard } from './hooks.mjs';
import { stableStringify } from './json.mjs';

// Lo que un agente necesita para seguir: qué se pidió, qué falta y qué se decidió. Qué falta lo dice la
// compuerta; aquí no hay reglas. Informar nunca estorba: pase lo que pase sale con 0 y cuenta qué está roto.

const MAX_BYTES = 2048;
const CHANGES = 'openspec/changes';
const DECISIONS = 'DECISIONES.md';
// Un nombre con otros caracteres, o larguísimo, no entra en ninguna orden: alguien la va a pegar en su terminal.
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Quita lo que no se ve, que podría esconder instrucciones. El ZWJ solo se queda si une dos emojis.
const clean = (text) => text.replace(/[\s\p{Cc}]+/gu, ' ')
  .replace(/(\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*\u200D(?=\p{Extended_Pictographic}))|\p{Cf}/gu, '$1').trim();
// Markdown permite partir una viñeta en varias líneas con sangría.
const joinBullets = (text) => text.replaceAll('\r\n', '\n').replace(/\n[ \t]+(?=[^\s*+-])/g, ' ');
const proposalOf = (id) => `${CHANGES}/${id}/proposal.md`;

function readChange(root, id) {
  const file = proposalOf(id);
  try {
    const { requests: numbered, scope, unread } = parseProposal(readFileSync(path.join(root, file), 'utf8'));
    // Lo que no tiene número la compuerta lo rechaza, pero también lo pidió la persona.
    const requests = [...numbered.map(({ text }) => text), ...unread.map((line) => line.replace(/^[-*+]\s+/, ''))];
    return {
      requests: requests.length > 0 ? requests : [`«## Pedido» está vacío o no existe en ${file}: pregunta a la persona qué pidió y anótalo.`],
      scope,
    };
  } catch (error) {
    return { requests: [`No puedo leer ${file} (${error.code ?? error.message}): créalo o arréglalo.`], scope: [] };
  }
}

// Las nuevas se agregan al final; aquí van primero, para que lo que no quepa sea lo más viejo.
function readDecisions(root) {
  const found = { rechazadas: [], vigentes: [] };
  let text;
  try {
    text = joinBullets(readFileSync(path.join(root, DECISIONS), 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
  } catch {
    return { ...found, avisos: [`${DECISIONS} no existe: ahí va una línea por cada decisión o regla de la persona.`] };
  }
  const [intro, ...sections] = text.split(/^## /m);
  const written = (lines) => lines.filter((line) => line.trim() && !line.startsWith('#'));
  // Sin secciones, lo que parece una introducción es todo lo que hay.
  let ignored = sections.length === 0 ? written(intro.split('\n')).length : 0;
  for (const section of sections) {
    const [title, ...lines] = section.split('\n');
    const list = /^rechazad/i.test(title) ? found.rechazadas : /^vigente/i.test(title) ? found.vigentes : null;
    for (const line of written(lines)) {
      const decision = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/)?.[1];
      if (list && decision) list.unshift(decision);
      else ignored += 1;
    }
  }
  return {
    ...found,
    avisos: ignored === 0 ? [] : [`En ${DECISIONS} hay ${ignored} línea(s) que no entiendo ni muestro: cada decisión es una viñeta bajo «## Vigentes» o «## Rechazadas».`],
  };
}

// Desde dónde comparar para ver los cambios enteros. Quien trabaja en la rama principal mueve el punto de comparación
// con cada commit y lo hecho deja de verse: ahí se compara desde antes del cambio. '' si no hace falta; null si no se puede.
function startOf(git, base, ids) {
  const ask = (...args) => git(args, { allowed: [0, 1, 128] }).toString('utf8').trim();
  if (base && !`/${base.name}`.endsWith(`/${ask('symbolic-ref', '-q', '--short', 'HEAD')}`)) return '';
  const starts = ids.map((id) => {
    const added = ask('log', '-1', '--no-show-signature', '--diff-filter=A', '--format=%H', '--', proposalOf(id));
    return added ? `${added}^` : 'HEAD';
  });
  return ask('merge-base', '--octopus', ...starts).slice(0, 12) || null;
}

// `--cierre` solo revisa todo lo que toca la rama si además se nombra un cambio: sin código todavía, pasa.
function gateOn(ids, start = '') {
  const named = ids.find((id) => SAFE_ID.test(id)) ?? '<id>';
  return `${CLI} gate ${start && `--base ${start} `}--cambio ${named}${ids.length > 1 ? ' --cierre' : ''}`;
}

async function describe(targetRoot, session) {
  const repository = openRepository(targetRoot);
  const { git, root } = repository;
  const folder = path.join(root, CHANGES);
  const open = existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== 'archive').map(({ name }) => name).sort()
    : [];
  // Con un solo cambio abierto no hay duda de cuál es. Con varios, cuál se está trabajando lo dice la compuerta.
  const single = open.length === 1;
  let review = await runGate({ changeId: single ? open[0] : null, targetRoot: root });
  const active = single ? open : open.filter((id) => review.cambios?.includes(id));
  if (active.length > 0 && !single) review = await runGate({ changeId: active[0], closure: true, targetRoot: root });
  const idle = open.filter((id) => !active.includes(id));
  const shown = (active.length > 0 ? active : open).map((id) => ({ id, ...readChange(root, id) }));
  const tag = (id, text) => (shown.length > 1 ? `${id} · ${text}` : text);

  const nameable = active.some((id) => SAFE_ID.test(id));
  const start = nameable ? startOf(git, review.base, active) : null;
  const command = `${gateOn(active, start ?? '')} --run`;
  const committed = start ? ' Haz commit antes: solo mira lo que ya lo tiene.' : '';

  // «Nadie trabajó en él» no es algo que falte: tras un commit en la rama principal sale siempre.
  const isMissing = ({ codigo }) => codigo !== 'GATE_NO_WORK';
  const missing = review.fallas.filter(isMissing).map(({ accion, texto }) => {
    // Esa opción es de la compuerta; `status` no la tiene.
    const advice = accion.split(/(?<=\.)\s+/).filter((sentence) => !sentence.includes('--base')).join(' ');
    return `${review.veredicto === 'NO_EVALUADA' ? 'No pude comparar tu trabajo: ' : ''}${texto.replace(/\.$/, '')}${advice && ` → ${advice}`}`;
  });
  if (active.length > 0 && !nameable) missing.push(`${active[0]}: renombra su carpeta con minúsculas, números y guiones, para poder nombrarlo en una orden.`);
  if (missing.length === 0 && active.length > 0) missing.push(`Nada a la vista. Confírmalo con: ${command}.${committed}`);

  let state = `Cambio${active.length > 1 ? 's' : ''} en vuelo: ${active.join(', ')} (${CHANGES}/).`
    + (idle.length > 0 ? ` Siguen abiertos, sin trabajo en esta rama: ${idle.join(', ')}.` : '');
  if (open.length === 0) {
    state = `No hay ningún cambio abierto. Un ajuste ${review.limite ? `de hasta ${review.limite} líneas` : 'pequeño'} que no toque datos, acceso ni dinero se hace directo; `
      + 'para algo mayor, `node .project-constructor/openspec.mjs new change <id>` y anota en su proposal.md «## Pedido» y «## Alcance».';
  } else if (active.length === 0) {
    state = `Cambios abiertos: ${open.join(', ')} (${CHANGES}/). Cualquiera puede ser el trabajo en curso: pregunta cuál toca.`;
  } else if (single && !review.fallas.every(isMissing)) {
    state = `Cambio abierto: ${active[0]} (${CHANGES}/). No veo código suyo fuera de la rama principal: falta hacerlo, o ya está ahí.`;
  }

  const { avisos, rechazadas, vigentes } = readDecisions(root);
  // Lo que solo puede hacer la persona no va en el texto que recibe el agente.
  if (!session && existsSync(path.join(root, '.project-constructor')) && !commitGuard(repository).active) {
    avisos.push(`El commit no se revisa. Para activarlo: ${CLI} hooks`);
  }
  return {
    alcance: active.length > 0 ? shown.flatMap(({ id, scope }) => scope.map((item) => tag(id, item))) : [],
    avisos,
    cambios: active,
    estado: state,
    falta: missing,
    meta: session || start === null ? null : `/goal «${command}» sale con 0 y su salida se ve aquí.${committed} No cambies pruebas existentes ni .project-os. `
      + 'Para si sale 3, a las 5 rondas o si la misma huella sale dos veces, y dime qué falta.',
    pedido: shown.flatMap(({ id, requests }) => requests.map((text) => tag(id, text))),
    rechazadas,
    vigentes,
  };
}

// `tail` son las letras del final que se conservan.
function cut(text, width, tail = 0) {
  const letters = [...text];
  if (letters.length <= width) return text;
  return `${letters.slice(0, width - 1 - tail).join('')}…${letters.slice(letters.length - tail).join('')}`;
}

// Los primeros que quepan en `room` caracteres, y al menos uno.
function take(items, room) {
  let used = 0;
  const end = items.findIndex((item) => (used += item.length) > room);
  return end < 0 ? items : items.slice(0, Math.max(1, end)).map((item) => cut(item, room));
}

function shorten(model, { count, room, rules, width }) {
  const { cambios, rechazadas, vigentes } = model;
  const proposal = cambios.length === 1 && SAFE_ID.test(cambios[0]) ? proposalOf(cambios[0]) : `el proposal.md de cada cambio en ${CHANGES}/`;
  const part = (items, shorter, hint) => {
    const all = items.map(clean);
    const kept = shorter(all);
    const hidden = all.length - kept.length;
    if (hidden === 0 && kept.every((item, index) => item === all[index])) return kept;
    return [...kept, `${hidden > 0 ? `y ${hidden} más` : 'Hay texto cortado'}: ${hint}`];
  };
  const rest = (items) => take(items, room);
  // Un pedido se corta por el medio: lo que la persona deja para el final suele ser un límite.
  const shortRequests = (items) => items.slice(0, count).map((item) => cut(item, width, Math.floor(width / 2)));
  // Las dos listas de reglas se reparten su espacio; lo que una no usa le queda a la otra.
  const besides = (other) => (items) => take(items, rules - Math.min(rules / 2, other.join('').length));
  const read = (file) => `lee ${file} completo antes de seguir.`;
  return {
    ...model,
    alcance: part(model.alcance, rest, read(proposal)),
    cambios: rest(cambios.map(clean)),
    estado: cut(clean(model.estado), Math.max(room, 300)),
    falta: part(model.falta, rest, `lo ves todo con ${cambios.length > 0 ? gateOn(cambios) : `${CLI} gate`}`),
    pedido: part(model.pedido, shortRequests, read(proposal)),
    rechazadas: part(rechazadas, besides(vigentes), read(DECISIONS)),
    vigentes: part(vigentes, besides(rechazadas), read(DECISIONS)),
  };
}

// Llena los 2 KB. Cede primero el alcance y lo que falta; después se acortan los pedidos largos, y luego se deja fuera
// alguno. Las reglas de la persona son lo último, porque nada más las recuerda; solo una lista de más de 700 letras
// pierde antes las más viejas. En cada paso busca el valor más grande que cabe.
function fit(model, print) {
  const size = { count: Infinity, room: Infinity, rules: Infinity, width: Infinity };
  const fits = (change) => Buffer.byteLength(print(shorten(model, { ...size, ...change }))) <= MAX_BYTES;
  for (const [key, least] of [['room', 60], ['width', 40], ['rules', 700], ['count', 1], ['room', 9], ['rules', 18]]) {
    if (fits()) break;
    let [low, high] = [least, MAX_BYTES];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits({ [key]: middle })) low = middle;
      else high = middle - 1;
    }
    size[key] = low;
  }
  return print(shorten(model, size));
}

function toText({ alcance, avisos, estado, falta, meta, pedido, rechazadas, vigentes }) {
  const list = (title, items) => (items.length > 0 ? [title, ...items.map((item) => `- ${item}`)] : []);
  return `${[
    estado,
    ...list('Se pidió, con sus palabras:', pedido),
    ...list('Alcance:', alcance),
    ...list('Falta, según la compuerta:', falta),
    ...list('Decisiones y reglas vigentes, la más nueva primero:', vigentes),
    ...list('Rechazado, no lo propongas otra vez:', rechazadas),
    ...avisos.map((text) => `AVISO ${text}`),
    ...(meta ? ['Para repetir hasta terminar, la persona puede pegar:', meta] : []),
  ].join('\n')}\n`;
}

export async function runStatus({ json = false, session = false, targetRoot }) {
  let model;
  try {
    model = await describe(targetRoot, session);
  } catch (error) {
    const reason = [error.message, ...(error.details ?? []), error.remediation].filter(Boolean).join(' ');
    model = { ...readDecisions(targetRoot), alcance: [], avisos: [], cambios: [], estado: `No sé en qué vas. ${reason}`, falta: [], meta: null, pedido: [] };
  }
  const print = json ? (value) => stableStringify({ command: 'status', ...value, mutationPerformed: false }) : toText;
  return { exitCode: 0, output: fit(model, print) };
}
