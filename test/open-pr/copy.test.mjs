import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { TIMEOUT, caught, copies, git, photo, project, put, read, untouched } from './helpers.mjs';

test('con Ctrl+C termina el paso en curso, borra la copia y no publica', TIMEOUT, async () => {
  const world = await project();
  const was = await photo(world.root);
  const listening = process.listenerCount('SIGINT');
  const error = await caught(world.upgrade({ breaks: (call) => { if (call.startsWith('git write-tree')) process.emit('SIGINT'); } }));
  assert.deepEqual([error.code, error.remediation], ['UPGRADE_PR_INTERRUPTED', 'Para seguir, repítelo. Tu carpeta no cambió. No se publicó nada.']);
  assert.deepEqual([world.pushes(), process.listenerCount('SIGINT')], [0, listening]);
  await untouched(world, was);
});

test('si matan el proceso al publicar, la carpeta sigue igual, repetir abre el PR y la guía borra la copia', TIMEOUT, async () => {
  const world = await project();
  const was = await photo(world.root);
  const script = `
    import { run } from ${JSON.stringify(new URL('../../blueprint/core/project-constructor/run.mjs', import.meta.url).href)};
    import { runUpgradePullRequest } from ${JSON.stringify(new URL('../../src/git-upgrade-pr.mjs', import.meta.url).href)};
    import { smallUpgrade } from ${JSON.stringify(new URL('./small-upgrade.mjs', import.meta.url).href)};
    await runUpgradePullRequest({ applyUpgrade: smallUpgrade, targetRoot: process.argv[1], runner(executable, args, settings) {
      if (args.includes('push')) { process.stdout.write('publicando'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); }
      return executable === 'git' ? run(executable, args, settings) : { status: 0, stderr: '', stdout: 'main' };
    } });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, world.root], { cwd: path.dirname(fileURLToPath(import.meta.url)), stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => { child.stdout.once('data', resolve); child.once('close', resolve); });
  child.kill('SIGKILL');
  if (child.signalCode === null) await new Promise((resolve) => { child.once('close', resolve); });
  assert.deepEqual(await photo(world.root), { ...was, files: { ...was.files, ...await leftovers(world.root) } });

  assert.equal((await world.upgrade()).pullRequest.created, true);
  const guide = await read(fileURLToPath(new URL('../..', import.meta.url)), 'docs/RECOVERY.md');
  assert.match(guide, /git -c core\.longpaths=true worktree remove --force "<ruta>"/);
  const [copy] = git(world.root, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.includes('project-os-copia-'));
  git(world.root, 'worktree', 'remove', '--force', copy.slice('worktree '.length));
  await untouched(world, was);
});

/** Lo único que deja un proceso muerto: el registro de su copia. */
async function leftovers(root) {
  const { files } = await photo(root);
  return Object.fromEntries(Object.entries(files).filter(([file]) => file.startsWith('.git/worktrees/project-os-copia-')));
}

test('borrar la copia no entra en una carpeta enlazada', TIMEOUT, async () => {
  const world = await project();
  const outside = path.join(path.dirname(world.root), 'ajena');
  await mkdir(outside);
  await put(outside, 'tesoro.txt', 'mío\n');
  let linked = false;
  await world.upgrade({
    breaks(call, cwd) {
      if (!call.startsWith('git push')) return;
      mkdirSync(path.join(cwd, 'dentro'));
      symlinkSync(outside, path.join(cwd, 'dentro/enlace'), 'junction');
      linked = true;
    },
  });
  assert.deepEqual([linked, await read(outside, 'tesoro.txt'), await copies()], [true, 'mío\n', []]);
});

/** Otro programa con la copia como carpeta de trabajo. No vuelve hasta que ya la retiene. */
function hold(cwd) {
  const child = spawn(process.execPath, ['-e', "require('fs').writeFileSync('en-uso.txt', ''); setInterval(() => {}, 1000)"], { cwd, stdio: 'ignore' });
  while (!existsSync(path.join(cwd, 'en-uso.txt'))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  return child;
}

test('si otro programa retiene la copia o una carpeta suya, el PR se abre igual y el comando que da la borra', { ...TIMEOUT, skip: process.platform !== 'win32' && 'solo Windows retiene una carpeta en uso' }, async () => {
  const world = await project();
  for (const [index, folder] of ['', 'app'].entries()) {
    let holder;
    const { notices, pullRequest } = await world.upgrade({
      breaks(call, cwd) {
        if (call.startsWith('git diff --cached')) holder = hold(path.join(cwd, folder));
      },
    });
    holder.kill();
    await new Promise((resolve) => { holder.once('close', resolve); });
    assert.equal(pullRequest.created, index === 0);
    const [, command] = notices.at(-1).match(/^Otro programa está usando la copia temporal: cuando termine, bórrala con `git (-c core\.longpaths=true worktree remove .*project-os-copia-\w+")`\.$/);
    git(world.root, ...command.match(/"[^"]+"|\S+/g).map((word) => word.replaceAll('"', '')));
    assert.deepEqual([await readdir(process.env.TEMP), git(world.root, 'worktree', 'list').split('\n').length], [[], 1]);
  }
});
