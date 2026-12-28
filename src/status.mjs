import { intake } from './intake.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { CHANGES, SAFE_ID, openChanges, statusText } from '../blueprint/core/project-constructor/status-text.mjs';
import { openRepository } from './gate-git.mjs';
import { readTasks, runGate } from './gate.mjs';
import { needsActivation } from './hooks.mjs';
import { order } from './order.mjs';

// Lo que un agente necesita para seguir: qué se pidió, qué falta y qué se decidió. Qué falta lo dice la
// compuerta; aquí no hay reglas. Informar nunca estorba: pase lo que pase sale con 0 y cuenta qué está roto.

// Así empieza la compuerta lo que ninguna prueba decide.
const FOR_THE_PERSON = /^(?:PARA LA PERSONA|SIN PROBAR POR MÁQUINA):/;

// Desde dónde comparar para ver los cambios enteros. Quien trabaja en la rama principal mueve el punto de comparación
// con cada commit y lo hecho deja de verse: ahí se compara desde antes del cambio. '' si no hace falta; null si no se puede.
function startOf({ current, git, head }, base, ids) {
  const ask = (...args) => git(args, { allowed: [0, 1, 128] }).toString('utf8').trim();
  if (base && !`/${base.name}`.endsWith(current.replace('refs/heads', '') || '/')) return '';
  const starts = ids.map((id) => {
    const [added, parent] = ask('log', '-1', '--no-show-signature', '--diff-filter=A', '--format=%H %P', '--', `${CHANGES}/${id}/proposal.md`).split(' ');
    // Antes del primer commit no hay nada: si el cambio llegó ahí, se compara desde él.
    return parent || added || head;
  });
  return (starts.length > 1 ? ask('merge-base', '--octopus', ...starts) : starts[0]).slice(0, 12) || null;
}

// `--cierre` solo revisa todo lo que toca la rama si además se nombra un cambio: sin código todavía, pasa.
function gateOn(root, ids, start = '') {
  const values = { base: start, id: ids.find((id) => SAFE_ID.test(id)) };
  return order(`gate${start ? ' --base <base>' : ''} --cambio <id>${ids.length > 1 ? ' --cierre' : ''}`, root, values);
}

function pendingTasks(root, id) {
  const file = `${CHANGES}/${id}/tasks.md`;
  let tasks;
  try {
    tasks = readTasks(readFileSync(path.join(root, file), 'utf8'));
  } catch {
    return []; // Un cambio pequeño puede no tener lista de tareas.
  }
  const { ilegible, pendientes } = tasks;
  if (ilegible) return [`${file} tiene texto, pero ninguna casilla que pueda leer. Escribe cada tarea como «- [ ] …», o «- [x] …» si está hecha.`];
  return pendientes.length === 0 ? [] : [`${pendientes.length} tarea(s) sin marcar en ${file}. La siguiente: ${pendientes[0]}`];
}

async function describe(targetRoot, session) {
  const repository = openRepository(targetRoot);
  const { git, root } = repository;
  const open = openChanges(root);
  // Con un solo cambio abierto no hay duda de cuál es. Con varios, cuál se está trabajando lo dice la compuerta.
  const single = open.length === 1;
  let review = await runGate({ changeId: single ? open[0] : null, repository });
  const active = single ? open : open.filter((id) => review.cambios?.includes(id));
  if (active.length > 0 && !single) review = await runGate({ changeId: active[0], closure: true, repository });
  const idle = open.filter((id) => !active.includes(id));

  const nameable = active.some((id) => SAFE_ID.test(id));
  const start = nameable ? startOf(repository, review.base, active) : null;
  const command = `${gateOn(root, active, start ?? '')} --run`;
  const committed = start ? ' Haz commit antes: solo mira lo que ya lo tiene.' : '';

  // «Nadie trabajó en él» no es algo que falte: tras un commit en la rama principal sale siempre.
  const isMissing = ({ codigo }) => codigo !== 'GATE_NO_WORK';
  const missing = [
    ...review.fallas.filter(isMissing).map(({ accion, arregla, texto }) => {
      // Esa opción es de la compuerta; `status` no la tiene.
      const advice = accion.split(/(?<=\.)\s+/).filter((sentence) => !sentence.includes('--base')).join(' ');
      const lead = review.veredicto === 'NO_EVALUADA' ? 'No pude comparar tu trabajo: ' : arregla === 'persona' && 'Decide la persona: ';
      return `${lead || ''}${texto.replace(/\.$/, '')}${advice && ` → ${advice}`}`;
    }),
    // En la rama principal toda prueba con commit «ya existía»: ahí ese aviso no dice nada.
    ...review.avisos.filter(({ codigo, texto }) => FOR_THE_PERSON.test(texto) && !(start && codigo === 'GATE_TEST_EXISTING')).map(({ texto }) => texto.replace(FOR_THE_PERSON, 'Falta que lo mire la persona:')),
    ...active.flatMap((id) => pendingTasks(root, id)),
  ];
  if (active.length > 0 && !nameable) missing.push(`${active[0]}: renombra su carpeta con minúsculas, números y guiones, para poder nombrarlo en una orden.`);
  if (missing.length === 0 && active.length > 0) missing.push(`Nada a la vista. Confírmalo con: ${command}.${committed}`);

  let state = `Cambio${active.length > 1 ? 's' : ''} en vuelo: ${active.join(', ')} (${CHANGES}/).`
    + (idle.length > 0 ? ` Siguen abiertos, sin trabajo en esta rama: ${idle.join(', ')}.` : '');
  if (open.length === 0) {
    state = 'No hay ningún cambio abierto.';
  } else if (active.length === 0) {
    state = `Cambios abiertos: ${open.join(', ')} (${CHANGES}/). Cualquiera puede ser el trabajo en curso: pregunta cuál toca.`;
  } else if (single && !review.fallas.every(isMissing)) {
    state = `Cambio abierto: ${active[0]} (${CHANGES}/). No veo código suyo fuera de la rama principal: falta hacerlo, o ya está ahí.`;
  }

  return {
    archivados: git(['log', '-20', '--no-show-signature', '--diff-filter=A', '--format=', '--name-only', '--', `${CHANGES}/archive`], { allowed: [0, 128] }).toString('utf8'),
    avisos: [
      ...review.avisos.filter(({ codigo }) => codigo === 'GATE_NESTED').map(({ texto }) => texto),
      ...(needsActivation(repository) ? [`El commit no se revisa en esta copia. Falta ejecutar una vez, con el visto de la persona: ${order('hooks', root)}`] : []),
    ],
    cambios: active.length > 0 ? active : open,
    estado: state,
    falta: missing,
    // La línea para repetir la pega la persona: no va en el texto que recibe el agente. Con 3 decide la persona, y
    // repetir no lo cambia: también termina. Es corta porque qué arreglar y qué decidir ya lo dice la compuerta.
    meta: session || start === null ? null : `/goal «${command}» sale con 0 o con 3, y su salida se ve aquí.${committed} Con 1, corrige y repite; con 2, para. Máximo 5 rondas. No cambies pruebas existentes ni .project-os. Al final, dime qué me toca mirar o decidir.`,
    root,
    todo: active.length > 0 ? gateOn(root, active) : order('gate', root),
  };
}

export async function runStatus({ session = false, targetRoot }) {
  let model;
  try {
    model = await describe(targetRoot, session);
  } catch (error) {
    const reason = [error.message, ...(error.details ?? []), error.remediation].filter(Boolean).join(' ');
    model = { cambios: openChanges(targetRoot), estado: `No sé en qué vas. ${reason}` };
  }
  const root = model.root ?? targetRoot;
  const output = statusText(root, model);
  const { next } = intake(root);
  return { exitCode: 0, output: next ? next + '\n' + output : output };
}
