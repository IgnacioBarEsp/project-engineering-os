import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { json, packageRoot, project, write, NEW } from '../upgrade-existing/helpers.mjs';
import { NODE, accepted, paste } from './helpers.mjs';

// Lo que PEOS imprime: su código y los scripts que deja en cada proyecto.
const FOLDERS = ['src', 'bin', 'blueprint/core/project-constructor', 'blueprint/core/project-os'];
const files = FOLDERS.flatMap((folder) => readdirSync(path.join(packageRoot, folder), { recursive: true })
  .filter((file) => file.endsWith('.mjs')).map((file) => path.posix.join(folder, file.replaceAll('\\', '/'))));

// Sin comentarios ni las tres ayudas (`--help`), y con las mismas líneas.
const blank = (text) => text.replace(/[^\n]/g, '');
const HELPS = /const (?:HELP = `project-os \$\{CONSTRUCTOR_VERSION\}\n|USAGE = `Uso: project-os debt <comando>|TRACKER_HELP = `Uso:\n)[^`]*`/g;
const messages = (source) => source
  .replace(/^\s*(?:\/\*[\s\S]*?\*\/|\/\/.*)|\s\/\/ .*$/gm, blank)
  .replace(HELPS, blank);

const SUBCOMMANDS = 'bootstrap|sync|upgrade|doctor|profile|opsx-adapt|opsx-check|readiness-check|gate|status|hooks|rollback|debt';
const BARE = new RegExp([
  String.raw`(?<![\w./@-])project-os (?=[a-z<$])`, // `project-os …`, también detrás de npx.
  String.raw`\bnpx (?:--?\S+ )*project-os\b`,
  String.raw`\$\{CLI\} |\bCLI \+`, // La constante con el lanzador: vale solo en la raíz del proyecto, y si arranca.
  // «ejecuta rollback…», «usa `sync`», «con rollback --transaction …»: falta decir de qué programa.
  String.raw`\b(?:(?:re)?ejecut(?:a|e|ar)|usa|use)\s+(?:primero\s+)?(?:\\?\`)?(?:${SUBCOMMANDS})\b(?!:)`,
  String.raw`\bcon\s+(?:\\?\`)?(?:${SUBCOMMANDS}) --`,
].join('|'), 'i');
// Nombran algo; no mandan ejecutar nada.
const MENTIONS = [
  /`project-os debt \$\{[^}]+\}: /, // El título del informe de deuda.
  /Lo generó PEOS con \\`upgrade/, // El texto del PR.
  /`project-os status (?:terminó|tardó)/,
  /const decision = `project-os profile enable/, // Un dato de profiles.json, igual en todos los proyectos.
  /const COMMIT = `\$\{CLI\} gate --staged`/, // La línea que va dentro del hook.
  /`\$\{CLI\} hooks, una vez por clon/, // Un paso de «Falta: 1) … 2) …», que ya dice en qué carpeta.
];
const bare = (source) => messages(source).split('\n').flatMap((line, index) => {
  const rest = MENTIONS.reduce((text, mention) => text.replace(mention, ''), line);
  return BARE.test(rest) ? [`${index + 1}: ${line.trim()}`] : [];
});

test('ningún mensaje manda ejecutar project-os a secas, con npx ni un subcomando suelto', () => {
  const found = files.flatMap((file) => bare(readFileSync(path.join(packageRoot, file), 'utf8')).map((line) => `${file}:${line}`));
  assert.deepEqual(found, [], `Usa order() de src/order.mjs:\n${found.join('\n')}`);

  for (const [caught, line] of [
    [true, "remediation: 'Ejecuta project-os doctor.',"],
    [true, 'text: `Usa \\`project-os debt handoff\\`.`,'],
    [true, "hint: 'npx project-os@latest sync',"],
    [true, "hint: 'npx --yes project-os rollback',"],
    [true, 'remediation: `Ejecute rollback --transaction ${id} y repita.`,'],
    [false, "remediation: `Ejecuta \\`${order('rollback --transaction <id>', root, { id })}\\`.`,"],
    [true, "remediation: 'Si solo cambiaste las fuentes, usa `sync`.',"],
    [true, "remediation: 'Revierte la última con rollback --transaction 1.',"],
    [false, "// Lo usan `project-os status` y los hooks."],
    [false, "run: 'npm run project-os:sync:check',"],
    [false, "const HELP = `project-os ${CONSTRUCTOR_VERSION}\n  project-os sync [--check]\n`;"],
    [true, "const USAGE = 'project-os profile <enable|disable> <perfil>';"],
    [true, 'const USAGE = `Uso: project-os profile <enable|disable> <perfil>`;'],
    [true, 'const FIX_HELP = `Uso:\n  project-os rollback --transaction 1`;'],
    [true, 'remediation: `Ejecuta \\`${CLI} gate --cambio ${change.id}\\`.`,'],
    [true, "remediation: CLI + ' doctor',"],
    [false, 'const COMMIT = `${CLI} gate --staged`;'],
    [false, "import '../node_modules/create-project-engineering-os/bin/project-os.mjs';"],
    [false, 'summary: `npx --yes create-project-engineering-os@${version} sync`,'],
  ]) assert.equal(bare(line).length > 0, caught, line);
});

// Dentro de una orden solo va lo que está escrito en el código o lo que validó `toolchain.mjs`.
const PROGRAM = /(?<![\w./@-])(?:attrib|bun|chmod|gh|git|node|npm|npx|pnpm|project-os|yarn|--target) (?=\S)/g;
const SAFE = /^(?:(?:argument|bare|quoted)\(|[A-Z][A-Z_]+$|[^?`]+ \? '[^'`]*' : '[^'`]*'$)/;
const CHECKED = [
  /git restore --source=\$\{commit\} -- \$\{targets\.join\(' '\)\}|git show \$\{commit\}/, // Un hash de Git y nombres ya filtrados con otra lista.
  /\$\{nest\(steps\)\}/, // La receta de `--open-pr`: sus pasos también se revisan aquí.
  /node \$\{FOLDER\}\/project-os\.mjs \$\{command\}|@\$\{version\} \$\{command\.replace\(.*/, // El propio order().
  /npm install --save-dev \$\{missing\.join\(' '\)\}/, // Los dos paquetes que nombra ese archivo.
  /order\((?:command, targetRoot, \{ version: newer \}|control, root)\)/, // Una lista escrita en el mismo archivo.
  // Cuentan qué falló; no mandan ejecutar nada.
  /(?:git \$\{args\[0\]\}|npm install actualiza|gh issue \w+ fallo:|project-os status t(?:erminó|ardó)|`project-os debt \$\{\w).*/,
  /const decision = `project-os profile enable .*/,
];
function inserted(text) {
  const found = [];
  for (let at = 0; at < text.length && !/[`\n»]/.test(text[at]); at += 1) {
    if (!text.startsWith('${', at)) continue;
    const start = at + 2;
    for (let depth = 1; depth > 0 && at < text.length; at += 1) depth += { '{': 1, '}': -1 }[text[at + 2]] ?? 0;
    found.push(text.slice(start, at + 1));
  }
  return found;
}
// Lo que se pega detrás de order(): otro texto con `+`, un `.replace()`, o un `${…}` antes de que cierre la orden.
function glued(line) {
  return [...line.matchAll(/(?<!function )\b(?:o|undoO)rder\(/g)].some(({ 0: call, index }) => {
    let at = index + call.length;
    for (let depth = 1; depth > 0 && at < line.length; at += 1) depth += { '(': 1, ')': -1 }[line[at]] ?? 0;
    const rest = line.slice(at);
    return /^\s*[+.]/.test(rest) || (rest.startsWith('}') && inserted(rest.slice(1)).length > 0);
  });
}
const unchecked = (source) => CHECKED.reduce((text, known) => text.replace(new RegExp(known, 'g'), ''), messages(source)).split('\n').flatMap((line, index, all) => {
  const values = [...line.matchAll(PROGRAM)].flatMap((match) => inserted(line.slice(match.index + match[0].length)));
  // El primer argumento de order(): un texto entero, sin sumarle nada.
  const first = [...line.matchAll(/(?<!function )\border\((?:(['"`])((?:\$\{[^}]*\}|(?!\1).)*)\1(?=[,)]))?/g)];
  // Aquí el `+` va al empezar la línea siguiente.
  const wrong = glued(line + (/^\s*\+/.exec(all[index + 1])?.[0] ?? '')) || values.some((value) => !SAFE.test(value))
    || first.some(([, quote, text]) => !quote || [...text.matchAll(/\$\{([^}]*)\}/g)].some(([, value]) => !SAFE.test(value)))
    || new RegExp(`${PROGRAM.source}[^'"\`]*['"] \\+ (?!['"\`])`).test(line);
  return wrong ? [`${index + 1}: ${line.trim()}`] : [];
});

test('ningún mensaje mete en una orden un valor sin validar', () => {
  const found = files.flatMap((file) => unchecked(readFileSync(path.join(packageRoot, file), 'utf8')).map((line) => `${file}:${line}`));
  assert.deepEqual(found, [], `Usa order(), o argument() de toolchain.mjs:\n${found.join('\n')}`);

  for (const [caught, line] of [
    [true, 'undo: order(`rollback --transaction ${id}`, root),'],
    [true, "undo: order('rollback --transaction ' + id, root),"],
    [true, 'undo: order(text, root),'],
    [true, 'undo: order(`gate --cambio <id>${extra}`, root, { id }),'],
    [false, "undo: order(`gate --cambio <id>${many ? ' --cierre' : ''}`, root, { id }),"],
    [false, "undo: order('rollback --transaction <id>', root, { id }),"],
    [true, 'remediation: `Ejecuta \\`git merge ${name}\\`.`,'],
    [true, "remediation: `Ejecuta \\`git merge ${argument(name, '<rama>')} ${other}\\`.`,"],
    [false, "remediation: `Trae ${name} con \\`git merge ${argument(name, '<rama>')}\\`.`,"],
    [true, 'remediation: `Repite el comando con --target "${real}"`,'],
    [true, 'others.map((name) => `npm run ${name}`)'],
    [true, "next: 'npm run ' + name,"],
    [true, 'const order = `attrib -R "${shut}"`;'],
    [false, "const order = `attrib -R ${quoted(shut, '<archivo>')}`;"],
    [false, 'const start = `npx --yes ${PACKAGE_NAME}@${CONSTRUCTOR_VERSION} sync`;'],
    [true, "undo: order('rollback --transaction', root) + ` ${id}`,"],
    [true, "undo: order('rollback --transaction', path.join(root, 'a'))\n  + ` ${id}`,"],
    [true, "undo: undoOrder(id, root).replace('tx', id),"],
    [true, "undo: `Ejecuta \\`${order('rollback --transaction', root)} ${id}\\`.`,"],
    [true, "undo: `Para deshacer: ${order('rollback --transaction', root)} ${id}`,"],
    [false, "undo: `Ejecuta \\`${order('sync', root)}\\` en ${name}.`\n  + ' Después revisa.',"],
  ]) assert.equal(unchecked(line).length > 0, caught, line);
});

// Un valor de ejemplo por lo que el código o la persona ponen en su sitio.
const example = (name) => ({ archivo: 'package.json', id: 'tx-1', orden: 'doctor', plan: 'product-roadmap', ruta: 'package.json' })[name.split('.')[0]] ?? 'ui';

test('cada orden escrita en el código existe y acepta sus argumentos', { timeout: 300_000 }, async () => {
  const written = files.flatMap((file) => [...messages(readFileSync(path.join(packageRoot, file), 'utf8'))
    .matchAll(/\border\((['"`])(.+?)\1/g)].map(([, , text]) => text));
  const orders = [...new Set(written.map((text) => text.replace(/\$\{[^?}]+\? '([^']*)'[^}]*\}/g, '$1').replace(/<([^>]+)>/g, (all, name) => example(name))))];
  assert.ok(orders.length >= 12, orders.join('\n'));

  const root = await project({ version: NEW });
  const policy = json(root, '.project-os/debt/config.json');
  write(root, '.project-os/debt/config.json', { ...policy, github: { ...policy.github, mode: 'off' } }); // Sin red.
  for (const order of orders) await paste(root, `${NODE} ${order}`);
  for (const wrong of ['rollbak --transaction tx-1', 'sync --chek', 'debt handoff', 'profile enable', 'debt capture --flow ui', 'debt sink']) {
    await assert.rejects(paste(root, `${NODE} ${wrong}`), wrong);
  }
  assert.doesNotThrow(() => accepted({ out: '[FAIL] ROLLBACK_NOT_FOUND: no existe' }, 'rollback'));
});
