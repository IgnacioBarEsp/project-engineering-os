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

// Sin comentarios ni ayudas (`--help`), y con las mismas líneas.
const blank = (text) => text.replace(/[^\n]/g, '');
const messages = (source) => source
  .replace(/^\s*(?:\/\*[\s\S]*?\*\/|\/\/.*)|\s\/\/ .*$/gm, blank)
  .replace(/const (?:[A-Z_]*HELP|USAGE) = (?:`[^`]*`|'[^']*')/g, blank);

const SUBCOMMANDS = 'bootstrap|sync|upgrade|doctor|profile|opsx-adapt|opsx-check|readiness-check|gate|status|hooks|rollback|debt';
const BARE = new RegExp([
  String.raw`(?<![\w./@-])project-os (?=[a-z<$])`, // `project-os …`, también detrás de npx.
  String.raw`\bnpx (?:--?\S+ )*project-os\b`,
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
    [false, 'remediation: `Ejecuta \\`${order(`rollback --transaction ${id}`, root)}\\`.`,'],
    [true, "remediation: 'Si solo cambiaste las fuentes, usa `sync`.',"],
    [true, "remediation: 'Revierte la última con rollback --transaction 1.',"],
    [false, "// Lo usan `project-os status` y los hooks."],
    [false, "run: 'npm run project-os:sync:check',"],
    [false, "const HELP = `project-os 1.0.0\n  project-os sync [--check]\n`;"],
    [false, "import '../node_modules/create-project-engineering-os/bin/project-os.mjs';"],
    [false, 'summary: `npx --yes create-project-engineering-os@${version} sync`,'],
  ]) assert.equal(bare(line).length > 0, caught, line);
});

// Un valor de ejemplo por lo que el código o la persona ponen en su sitio.
const example = (name) => (/transaction|journal|last|later|incomplete/i.test(name) ? 'tx-1'
  : /archivo|ruta/.test(name) ? 'package.json' : /plan/i.test(name) ? 'product-roadmap' : 'ui');

test('cada orden escrita en el código existe y acepta sus argumentos', { timeout: 300_000 }, async () => {
  const written = files.flatMap((file) => [...messages(readFileSync(path.join(packageRoot, file), 'utf8'))
    .matchAll(/\border\((['"`])(.+?)\1/g)].map(([, , text]) => text));
  // Las que se arman por partes se ejecutan en upgrade-existing, status y short-output.
  const orders = [...new Set(written.filter((text) => /^[a-z]/.test(text))
    .map((text) => text.replace(/\$\{([^}]+)\}|<([^>]+)>/g, (all, code, blankName) => example(code ?? blankName))))];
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
