import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHELL = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/sh';
const ci = (await readFile(path.join(packageRoot, '.github/workflows/ci.yml'), 'utf8')).replaceAll('\r\n', '\n');

test('check:workflows exige cancelar la corrida reemplazada de un PR, y ninguna otra', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'peos-ci-cancel-'));
  const check = async (content) => {
    await writeFile(path.join(root, '.github/workflows/ci.yml'), content);
    return spawnSync(process.execPath, [path.join(root, 'scripts/check-workflows.mjs')], { encoding: 'utf8' });
  };
  try {
    for (const item of ['.github/workflows', 'blueprint/core/github/workflows', 'scripts', 'package.json']) {
      await cp(path.join(packageRoot, item), path.join(root, item), { recursive: true });
    }
    for (const content of [ci, ci.replaceAll('\n', '\r\n')]) {
      const accepted = await check(content);
      assert.equal(accepted.status, 0, accepted.stderr);
    }

    const rule = ci.match(/^concurrency:\n(?: .*\n)+\n/m)[0];
    const cancel = "cancel-in-progress: ${{ github.event_name == 'pull_request' }}";
    const mutations = {
      'sin la regla': ci.replace(rule, ''),
      'cancela también en main': ci.replace(cancel, 'cancel-in-progress: true'),
      'no cancela en un PR': ci.replace(cancel, 'cancel-in-progress: false'),
      'main comparte grupo': ci.replace('|| github.run_id', '|| github.ref'),
      'agrupa por nombre de rama': ci.replace('github.event.pull_request.number', 'github.head_ref'),
      'todos los PR en un grupo': ci.replace(/^  group: .*$/m, '  group: ci'),
      'otra clave en la regla': ci.replace(cancel, `${cancel}\n  queue: max`),
      'otra regla en un trabajo': ci.replace('  dependency-audit:\n', '  dependency-audit:\n    concurrency: audit\n'),
    };
    for (const [name, content] of Object.entries(mutations)) {
      assert.notEqual(content, ci, `${name}: la mutación no cambió nada`);
      const rejected = await check(content);
      assert.equal(rejected.status, 1, name);
      assert.match(rejected.stderr, /ci\.yml: only a newer commit of the same pull request may cancel a run/, name);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('una corrida cancelada deja CI / required en rojo', () => {
  const required = ci.slice(ci.indexOf('\n  required:\n'));
  // Sin always(), GitHub omite el trabajo, y un control omitido cuenta como aprobado.
  assert.match(required, /^    if: \$\{\{ always\(\) \}\}$/m);
  const needs = required.match(/^    needs: \[(.+)\]$/m)[1].split(', ');
  const variables = Object.fromEntries([...required.matchAll(/^ +(\w+): \$\{\{ needs\.([\w-]+)\.result \}\}$/gm)]
    .map(([, variable, job]) => [job, variable]));
  assert.deepEqual(Object.keys(variables).sort(), [...needs].sort());
  const script = required.split('        run: |\n')[1].replace(/^ {10}/gm, '');
  const run = (cancelled) => spawnSync(SHELL, ['-e', '-c', script], {
    encoding: 'utf8',
    env: { ...process.env, ...Object.fromEntries(needs.map((job) => [variables[job], job === cancelled ? 'cancelled' : 'success'])) },
  });
  assert.equal(run().status, 0);
  for (const job of needs) {
    const result = run(job);
    assert.equal(result.status, 1, job);
    assert.match(result.stdout, /cancelled/, job);
  }
});
