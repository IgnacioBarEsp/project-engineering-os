import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROMPT_00 = ['docs/prompts/PROMPT_00_BOOTSTRAP_ENTORNO.md', 'blueprint/core/docs/engineering/PROMPT_00_BOOTSTRAP_ENTORNO.md'];
const PROMPT_01 = ['docs/prompts/PROMPT_01_DISCOVERY_PROYECTO.md', 'blueprint/core/docs/engineering/PROMPT_01_DISCOVERY_PROYECTO.md'];

const read = (relative) => readFile(path.join(packageRoot, relative), 'utf8');
const flat = async (relative) => (await read(relative)).replace(/\s+/g, ' ');

test('los prompts de cada etapa se encadenan, no piden elegir tecnología y no repiten lo respondido', async () => {
  for (const relative of PROMPT_00) {
    const text = (await flat(relative)).toLowerCase();
    for (const marker of ['preguntes por stack', 'prompt_01']) assert.ok(text.includes(marker), `${relative}: ${marker}`);
  }
  for (const relative of PROMPT_01) assert.ok((await flat(relative)).includes('confirma solo lo que cambió'), relative);
});

test('las dos copias preparan un proyecto con contenido', async () => {
  for (const relative of PROMPT_00) assert.ok((await flat(relative)).includes('bootstrap --adopt --dry-run'), relative);
});

test('las dos copias del Prompt 00 instalan antes de usar los comandos, y no guardan claves', async () => {
  for (const relative of PROMPT_00) {
    const text = await read(relative);
    const install = text.indexOf('npm ci');
    assert.ok(install > 0 && install < text.indexOf('npm run '), relative);
    assert.match(text.replace(/\s+/g, ' '), /commit.{0,160} salvo `?\.env`? y claves/, relative);
  }
  // Con pnpm, yarn o bun, `npm ci` a secas falla: no hay `package-lock.json` en la raíz.
  assert.ok((await read(PROMPT_00[1])).includes('npm ci --ignore-scripts --prefix .project-os/toolchain'));
});
