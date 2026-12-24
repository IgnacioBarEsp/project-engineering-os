import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { openRepository } from './gate-git.mjs';
import { parseProposal, runGate } from './gate.mjs';
import { commitGuard } from './hooks.mjs';
import { stableStringify } from './json.mjs';

// Lo que un agente necesita para seguir: qué se pidió, qué falta y qué se decidió. Qué falta lo dice la
// compuerta; aquí no hay reglas. Informar nunca estorba: pase lo que pase sale con 0 y cuenta qué está roto.

const MAX_BYTES = 2048;
const CHANGES = 'openspec/changes';
const DECISIONS = 'DECISIONES.md';
const GATE = 'npx --no -- project-os gate';
// Ancho y cantidad del pedido, y ancho y cantidad del resto. Se usa el primero que quepa: el pedido se recorta al final.
const LEVELS = [
  [Infinity, Infinity, Infinity, Infinity], [Infinity, Infinity, 200, 6], [Infinity, Infinity, 100, 3], [Infinity, Infinity, 60, 1],
  [600, 12, 60, 1], [240, 10, 60, 1], [120, 8, 60, 1], [60, 6, 50, 1], [30, 3, 30, 1],
];

const clean = (text) => text.replace(/[\s\p{Cc}\u202A-\u202E\u2066-\u2069]+/gu, ' ').trim();
// Markdown permite partir una viñeta en varias líneas con sangría, y la compuerta solo lee la primera.
const joinBullets = (text) => text.replaceAll('\r\n', '\n').replace(/\n[ \t]+(?=[^\s*+-])/g, ' ');

function readChange(root, id) {
  const file = `${CHANGES}/${id}/proposal.md`;
  try {
    const text = readFileSync(path.join(root, file), 'utf8');
    const requests = parseProposal(joinBullets(text)).requests.map((request) => request.text);
    return {
      requests: requests.length > 0 ? requests : [`«## Pedido» está vacío o no existe en ${file}: pregunta a la persona qué pidió y anótalo.`],
      scope: parseProposal(text).scope,
    };
  } catch (error) {
    return { requests: [`No puedo leer ${file} (${error.code ?? error.message}): créalo o arréglalo.`], scope: [] };
  }
}

function readDecisions(root) {
  let text;
  try {
    text = joinBullets(readFileSync(path.join(root, DECISIONS), 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
  } catch {
    return { avisos: [`${DECISIONS} no existe: ahí va una línea por cada decisión vigente o rechazada.`], rechazadas: [], vigentes: [] };
  }
  const under = (title) => (text.split(/^## /m).find((part) => part.toLowerCase().startsWith(title)) ?? '')
    .split('\n').flatMap((line) => line.match(/^[-*+]\s+(.+)$/)?.[1] ?? []);
  return { avisos: [], rechazadas: under('rechazadas'), vigentes: under('vigentes') };
}

function goal(changes) {
  const command = `${GATE} --cierre${changes.length === 1 ? ` --cambio ${changes[0]}` : ''} --run`;
  return `/goal «${command}» sale con 0 y su salida se ve aquí. No cambies pruebas existentes ni .project-os. `
    + 'Para si sale 3, a las 5 rondas o si la misma huella sale dos veces, y dime qué falta.';
}

async function describe(targetRoot) {
  const repository = openRepository(targetRoot);
  const { root } = repository;
  const folder = path.join(root, CHANGES);
  const open = existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== 'archive').map(({ name }) => name).sort()
    : [];
  // Qué cambio se está trabajando también lo decide la compuerta: los demás abiertos se nombran aparte.
  const review = await runGate({ closure: open.length > 0, targetRoot: root });
  const active = open.filter((id) => review.cambios?.includes(id));
  const idle = open.filter((id) => !active.includes(id));
  const shown = (active.length > 0 ? active : open).map((id) => ({ id, ...readChange(root, id) }));
  const tag = (id, text) => (shown.length > 1 ? `${id} · ${text}` : text);

  // Sin un cambio en curso no hay nada que cerrar: esa falla sobra.
  const missing = review.fallas.filter(({ codigo }) => active.length > 0 || codigo !== 'GATE_NO_WORK')
    .map(({ accion, texto }) => `${texto.replace(/\.$/, '')} → ${accion}`);
  if (missing.length === 0 && active.length > 0) missing.push('nada que se vea sin correr las pruebas; confírmalo con --run.');

  let state = `Cambio${active.length > 1 ? 's' : ''} en vuelo: ${active.join(', ')} (${CHANGES}/).`
    + (idle.length > 0 ? ` Siguen abiertos, sin trabajo en esta rama: ${idle.join(', ')}.` : '');
  if (open.length === 0) {
    state = `No hay ningún cambio abierto. Un ajuste ${review.limite ? `de hasta ${review.limite} líneas` : 'pequeño'} que no toque datos, acceso ni dinero se hace directo; `
      + 'para algo mayor, `node .project-constructor/openspec.mjs new change <id>` y anota en su proposal.md «## Pedido» y «## Alcance».';
  } else if (active.length === 0) {
    state = `Sin archivar, pero la compuerta no ve trabajo de esta rama ahí: ${open.join(', ')} (${CHANGES}/). Pregunta si toca seguirlo.`;
  }

  const { avisos, rechazadas, vigentes } = readDecisions(root);
  if (existsSync(path.join(root, '.project-constructor')) && !commitGuard(repository).active) {
    avisos.push('El commit no se revisa: la persona puede activarlo con `npx --no -- project-os hooks`.');
  }
  return {
    alcance: active.length > 0 ? shown.flatMap(({ id, scope }) => scope.map((item) => tag(id, item))) : [],
    avisos,
    cambios: active,
    estado: state,
    falta: missing,
    meta: active.length > 0 ? goal(active) : null,
    pedido: shown.flatMap(({ id, requests }) => (active.length > 0 || open.length === 1 ? requests : requests.slice(0, 1)).map((text) => tag(id, text))),
    rechazadas,
    vigentes,
  };
}

function shorten(model, [requestWidth, requestCount, width, count]) {
  const cut = (items, itemWidth, limit, source) => [
    ...items.slice(0, limit).map(clean).map((item) => (
      [...item].length > itemWidth ? `${[...item].slice(0, itemWidth - 1).join('')}…` : item
    )),
    ...(items.length > limit ? [`y ${items.length - limit} más en ${source}`] : []),
  ];
  const proposal = model.cambios.length === 1 ? `${CHANGES}/${model.cambios[0]}/proposal.md` : `los proposal.md de ${CHANGES}/`;
  return {
    ...model,
    alcance: cut(model.alcance, width, count, proposal),
    avisos: cut(model.avisos, 160, 3, 'project-os doctor'),
    cambios: cut(model.cambios, 255, count, `${CHANGES}/`),
    estado: cut([model.estado], Math.max(width, 330), 1)[0],
    falta: cut(model.falta, width, count, `${GATE} --cierre`),
    pedido: cut(model.pedido, requestWidth, requestCount, proposal),
    rechazadas: cut(model.rechazadas, width, count, DECISIONS),
    vigentes: cut(model.vigentes, width, count, DECISIONS),
  };
}

function toText({ alcance, avisos, estado, falta, meta, pedido, rechazadas, vigentes }) {
  const list = (title, items) => (items.length > 0 ? [title, ...items.map((item) => `- ${item}`)] : []);
  return `${[
    estado,
    ...list('Se pidió, con sus palabras:', pedido),
    ...list('Alcance:', alcance),
    ...list('Falta, según la compuerta:', falta),
    ...list('Decisiones vigentes:', vigentes),
    ...list('Rechazado, no lo propongas otra vez:', rechazadas),
    ...avisos.map((text) => `AVISO ${text}`),
    ...(meta ? ['Para repetir hasta terminar, la persona puede pegar:', meta] : []),
  ].join('\n')}\n`;
}

export async function runStatus({ json = false, targetRoot }) {
  let model;
  try {
    model = await describe(targetRoot);
  } catch (error) {
    const reason = [error.message, ...(error.details ?? []), error.remediation].filter(Boolean).join(' ');
    model = {
      alcance: [], avisos: [], cambios: [], estado: `No sé en qué vas. ${reason}`, falta: [], meta: null, pedido: [], rechazadas: [], vigentes: [],
    };
  }
  const print = json ? (value) => stableStringify({ command: 'status', ...value, mutationPerformed: false }) : toText;
  let output = '';
  for (const level of LEVELS) {
    output = print(shorten(model, level));
    if (Buffer.byteLength(output) <= MAX_BYTES) break;
  }
  return { exitCode: 0, output };
}
