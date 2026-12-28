import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { GUIDANCE_FILES, guidanceContractFailures, inspectPublicGuidance } from '../scripts/public-guidance.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = Object.fromEntries(await Promise.all(GUIDANCE_FILES.map(async name => [name, await readFile(path.join(root, name), 'utf8')])));
test('public routes, current source and published download remain distinguishable', async () => {
  assert.deepEqual(await inspectPublicGuidance(root), []);
});
for (const [name, file, mutate, expected] of [
  ['missing bootstrap', 'README.md', text => text.replaceAll('bootstrap --target', 'init --target'), 'bootstrap command'],
  ['inconsistent release', 'README.md', text => text.replaceAll(/releases\/tag\/v\d+\.\d+\.\d+/g, 'releases/tag/v99.0.0'), 'release identity'],
  ['missing technical route', 'README.md', text => text.replaceAll('docs/CLI_GUIDE.md', 'docs/README.md'), 'entry docs/CLI_GUIDE.md'],
  ['integrated source presented as delivered', 'docs/PROJECT_STATUS.md', text => text.replaceAll('página final y publicación pendientes', 'página final publicada'), 'delivery distinction'],
]) {
  test(`rejects ${name}`, () => {
    assert.ok(guidanceContractFailures({ ...files, [file]: mutate(files[file]) }).includes(expected));
  });
}
test('reports broken local links and missing surfaces', async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'peos-public-guidance-'));
  try {
    await writeFile(path.join(fixture, 'README.md'), '[Missing](missing.md)\n[Malformed](%nothex)\n[Outside](../outside.md)');
    const failures = await inspectPublicGuidance(fixture);
    assert.ok(failures.includes('link README.md: missing.md'));
    assert.ok(failures.includes('missing docs/USER_GUIDE.md'));
    assert.ok(failures.includes('invalid link encoding README.md: %nothex'));
    assert.ok(failures.includes('outside link README.md'));
  } finally { await rm(fixture, { recursive: true, force: true }); }
});
async function guidanceFixture(use) {
  const fixture = await mkdtemp(path.join(tmpdir(), 'peos-bare-command-'));
  const added = new Set();
  const bare = async (name, text) => {
    await mkdir(path.dirname(path.join(fixture, name)), { recursive: true });
    await writeFile(path.join(fixture, name), text);
    if (!added.has(name)) execFileSync('git', ['add', name], { cwd: fixture, stdio: 'ignore' });
    added.add(name);
    return (await inspectPublicGuidance(fixture)).filter((failure) => failure.startsWith('bare command'));
  };
  try {
    assert.ok((await inspectPublicGuidance(fixture)).includes('no tracked documents'));
    execFileSync('git', ['init', '-q'], { cwd: fixture });
    await use(bare, fixture);
  } finally { await rm(fixture, { recursive: true, force: true }); }
}
test('un bloque que manda `project-os` a secas o con npx falla; el lanzador, la prosa y la ayuda del CLI no', () => guidanceFixture(async (bare) => {
  assert.deepEqual(await bare('docs/sano.md', [
    'El comando `project-os gate` compara.', '```sh', 'node bin/project-os.mjs gate', 'npm run project-os:check',
    'node .project-constructor/project-os.mjs status', 'git restore .project-os docs', '```', 'Prosa: project-os gate.', '```text', 'Uso:',
    '  project-os sync [--check]', '```', ''].join('\n')), []);
  assert.deepEqual(await bare('openspec/historia.md', '```sh\nproject-os gate\n```\n'), []);
  assert.deepEqual(await bare('docs/guía/roto.md', '# Uso\r\n\r\n```sh\r\nnpm ci && project-os gate --target .\r\n```\r\n'),
    ['bare command docs/guía/roto.md: «npm ci && project-os gate --target .»; usa «node .project-constructor/project-os.mjs …»']);
  await bare('docs/guía/roto.md', '');
  assert.deepEqual(await bare('prompt.md', '1. Pega esto:\n   ```text\n   2. Repite con npx project-os doctor.\n   ```\n'),
    ['bare command prompt.md: «2. Repite con npx project-os doctor.»; usa «node .project-constructor/project-os.mjs …»']);
}));
test('ningún documento pide `project-os` al registro de npm, se escriba como se escriba', () => guidanceFixture(async (bare) => {
  for (const text of [
    '```sh\nnpx project-os\n```', '```sh\nnpx --yes project-os@1.1.0 doctor --target .\n```', '```sh\nnpx project-os@latest sync\n```',
    '```sh\nnpx --package=project-os@1.1.0 sync\n```', '```sh\nnpx "project-os" gate\n```', '```sh\nnpx \\\n  project-os \\\n  gate\n```',
    '```sh\nbunx project-os@1.1.0\n```', '```sh\npnpm dlx project-os@1.1.0\n```', '```sh\nnpm exec project-os@1.1.0\n```',
    '```json\n{"scripts":{"check":"npx project-os sync"}}\n```', '```sh\n# npx project-os sync\n```', '```text\nUso:\n  npx project-os sync\n```',
    '```sh\nnpm install -g project-os\n```', '```sh\npnpm add project-os@1.1.0\n```', '```powershell\nnpx `\n  project-os@1.1.0\n```', '```powershell\nnpx \'project-os\'\n```',
    '```text\nPara revisar, ejecuta npx --yes\n  project-os@1.1.0 doctor\n```', '> Ejecuta `npx\n> project-os doctor`.', '\tEjecuta `npx --yes\r\n\tproject-os@1.1.0`.', '```sh\r\nnpx \\\r\n  project-os@1.1.0\r\n```',
    'Ejecuta `npx project-os doctor`.', 'El comando `npx --yes\nproject-os@1.1.0 doctor` comprueba.', 'Escribe npx project-os.',
  ]) assert.equal((await bare('a.md', `${text}\n`)).length, 1, text);
  for (const text of [
    '```sh\nnpx --yes create-project-engineering-os@1.1.0 sync\nnpm run project-os:check\n```', 'Con `npx` se busca `project-os` en npm.',
    '```sh\nnpm exec -- node bin/project-os.mjs gate\n```', '```sh\nnpx rimraf .project-os/x\n```',
    '```text\nnpx --yes create-project-engineering-os@1.1.0 debt check\nproject-os debt check: PASS\n```', 'Con `npx`, project-os no es de este proyecto.', 'El nombre project-os no va con npx.',
    '```sh\nnpm install && npm run project-os:check && ls project-os.mjs project-os/app project-os-web\n```',
  ]) assert.deepEqual(await bare('a.md', `${text}\n`), [], text);
}));
test('una orden a secas se ve en citas, viñetas, `~~~` y código en línea; un ejemplo o una salida pegada no es una orden', () => guidanceFixture(async (bare, fixture) => {
  for (const text of [
    '~~~sh\nproject-os gate\n~~~', '````sh\n```\nproject-os gate\n````', '> ```sh\n> project-os gate\n> ```', '- ```sh\n  project-os gate\n  ```',
    '1. a\n\t```sh\n\tproject-os gate\n\t```', '```sh\nproject-os\tgate\n```', '```text\nUso: pega esto\nproject-os gate\n```',
    '```text\nUso:\n  project-os sync\n\nproject-os gate\n```', '```json\n{}\n```\n```sh\nproject-os gate\n```', '```json\r\n{}\r\n```\r\n```sh\r\nproject-os gate\r\n```\r',
    '```text\nUso:\n  a\n```\n```sh\nproject-os gate\n```', '```text\n```sh\nproject-os gate\n```', '1. ```sh\n   project-os gate\n   ```',
    'Hay dos formas de usar npx\n```sh\nproject-os gate\n```', '```text\nEjecuta `project-os sync`.\n```', 'Hay que ejecutar\n`project-os sync`.',
    'Edita el archivo y ejecuta primero `project-os sync --check`.', 'Si lo borras, ejecuta después `project-os sync`.', 'Repite `project-os sync`.',
    'Usa `project-os sync`.', 'restore the version, run\n`project-os sync --check`.', 'Record it with\n  `project-os debt capture`.',
  ]) assert.equal((await bare('a.md', `${text}\n`)).length, 1, text);
  for (const text of [
    '```json\n{"scripts":{"project-os:check":"project-os sync --check"}}\n```', '```yaml\nname: project-os gate\n```',
    '```diff\n- project-os gate\n+node bin/project-os.mjs gate\n```', '```text\nproject-os debt check: PASS\n```', '```text\nproject-os debt capture: FAIL - no cumple\n```',
    '```sh\n./node_modules/.bin/project-os gate\ncd project-os && ls\n```', 'Eso causa `project-os sync`.', '```x``` es un ejemplo.\nproject-os gate compara.',
    '```sh\n# project-os es el nombre del CLI\nnpm test\n```', '```powershell\nnode_modules\\.bin\\project-os gate\n```',
    '```sh\nnpm test\n```\nproject-os gate compara.', 'Al cerrar corre `project-os gate --run`.', 'usa ```project-os``` como nombre',
  ]) assert.deepEqual(await bare('a.md', `${text}\n`), [], text);
  await bare('b.md', '');
  await rm(path.join(fixture, 'a.md'));
  assert.ok(!(await inspectPublicGuidance(fixture)).includes('no tracked documents'));
}));
