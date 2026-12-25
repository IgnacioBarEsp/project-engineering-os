import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  ALL, CONTRACT, follow, former, git, json, launcher, manifest, NEW, OLD, peos, PEOS, project,
  save, snapshot, workspace, write,
} from './helpers.mjs';

test('adoptar con una versión vieja fijada se detiene y dice el comando', { timeout: 180_000 }, async () => {
  const root = path.join(workspace, 'fijado');
  mkdirSync(root);
  await git(root, 'init', '-q', '-b', 'main');
  write(root, '.gitignore', 'node_modules/\n');
  write(root, 'package.json', manifest(OLD));
  await save(root);
  const original = snapshot(root);
  for (const mode of [['--dry-run'], []]) {
    const stopped = await peos(root, 'bootstrap', '--adopt', ...mode);
    assert.equal(stopped.code, 2, stopped.out);
    assert.match(stopped.out, new RegExp(`Tu package\\.json fija PEOS ${OLD} y hace falta ${NEW}[\\s\\S]*commit y repite`));
    assert.deepEqual(snapshot(root), original);
    if (mode.length === 0) await follow(root, stopped, `npm install -D -E ${ALL}`);
  }
  await save(root);
  // Lo que deja \`npm install\` sin -E es la misma versión.
  write(root, 'package.json', manifest(`^${NEW}`));
  await save(root);
  const adopted = await peos(root, 'bootstrap', '--adopt');
  assert.equal(adopted.code, 0, adopted.out);
  assert.doesNotMatch(adopted.out, new RegExp(`Se conserva tu ${PEOS}`));
  assert.equal(json(root, 'package.json').devDependencies[PEOS], `^${NEW}`);

  // Con otro gestor las herramientas van aparte: la versión de la raíz no decide nada.
  write(root, 'package.json', manifest(OLD));
  rmSync(path.join(root, '.project-constructor'), { recursive: true });
  rmSync(path.join(root, 'package-lock.json'));
  write(root, 'pnpm-lock.yaml', '');
  assert.doesNotMatch((await peos(root, 'bootstrap', '--adopt', '--dry-run')).out, /ADOPTION_VERSION_PINNED/);
});

test('los módulos de PEOS se reemplazan aunque no haya registro, y nunca queda en verde un lanzador que no arranca', { timeout: 180_000 }, async () => {
  const root = await project({ version: NEW });
  const [tools, wrapper] = ['.project-constructor/toolchain.mjs', '.project-constructor/openspec.mjs'];
  const STATE = '.project-constructor/state.json';
  const current = snapshot(root);
  const restored = async () => {
    assert.deepEqual([snapshot(root)[tools], snapshot(root)[wrapper]], [current[tools], current[wrapper]]);
    const started = await launcher(root, 'hooks');
    assert.equal(started.code, 0, started.out);
    assert.equal((await peos(root, 'sync', '--check')).code, 0);
  };
  write(root, tools, former('toolchain.mjs.txt').replaceAll('\n', '\r\n'));
  write(root, wrapper, former('openspec.mjs.txt'));
  rmSync(path.join(root, STATE));
  await save(root);
  const adopted = await peos(root, 'bootstrap', '--adopt');
  assert.equal(adopted.code, 0, adopted.out);
  for (const file of [tools, wrapper]) assert.match(adopted.out, new RegExp(`\\nCambian \\(\\d+\\):[\\s\\S]*\\n {2}${file}: `));
  await restored();

  // Así lo dejó una adopción anterior: el módulo viejo, anotado como del proyecto.
  write(root, tools, former('toolchain.mjs.txt'));
  const state = json(root, STATE);
  const record = { ...state.files[tools], adopted: true, hash: createHash('sha256').update(former('toolchain.mjs.txt')).digest('hex'), owner: 'project' };
  write(root, STATE, { ...state, files: { ...state.files, [tools]: record } });
  assert.notEqual((await launcher(root, 'hooks')).code, 0);
  const seen = await peos(root, 'sync', '--check');
  assert.equal(seen.code, 1, seen.out);
  assert.match(seen.out, /toolchain\.mjs/);
  assert.equal((await peos(root, 'sync')).code, 0);
  await restored();

  // Si no es de ninguna versión publicada, no se sabe de quién es: se detiene y dice cuál mover.
  write(root, tools, `${former('toolchain.mjs.txt')}// mío\n`);
  rmSync(path.join(root, STATE));
  await save(root);
  const original = snapshot(root);
  const refused = await peos(root, 'bootstrap', '--adopt');
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /- \.project-constructor\/toolchain\.mjs: PEOS lo necesita con ese nombre[\s\S]*Mueve tu versión a otro archivo y repite el comando\. Las reglas/);
  assert.deepEqual(snapshot(root), original);
  renameSync(path.join(root, tools), path.join(root, 'mio.mjs'));
  await save(root);
  assert.equal((await peos(root, 'bootstrap', '--adopt')).code, 0);
  await restored();
});

test('desde 0.1.x se renuevan el contrato y los scripts que nadie tocó, con upgrade y con --adopt', { timeout: 180_000 }, async () => {
  // Lo único que cambió entre 0.1.x y 0.2.0 fue cómo se llama a OpenSpec.
  const raw = 'npm exec --yes=false -- openspec';
  const contract = former('openspec-ownership.json').replaceAll('node ./.project-constructor/openspec.mjs', raw)
    .replace('"npm run openspec:init"', `"${raw} init --tools codex,claude,cursor,github-copilot,opencode"`).replace('"npm run openspec:update"', `"${raw} update"`);
  for (const adopt of [false, true]) {
    const root = await project({ version: adopt ? NEW : OLD });
    const [current, seeded] = [json(root, 'package.json').scripts, snapshot(root)[CONTRACT]];
    const own = 'npm exec --yes=false -- openspec list';
    write(root, 'package.json', readFileSync(path.join(root, 'package.json'), 'utf8')
      .replaceAll('"node ./.project-constructor/openspec.mjs ', `"${raw} `).replace('"scripts": {', `"scripts": {\n    "mio": "${own}",`));
    assert.equal(json(root, 'package.json').scripts['openspec:update'], `${raw} update`);
    write(root, CONTRACT, contract);
    if (adopt) rmSync(path.join(root, '.project-constructor/state.json'));
    await save(root);
    const done = await peos(root, ...(adopt ? ['bootstrap', '--adopt'] : ['upgrade', '--apply']));
    assert.equal(done.code, 0, done.out);
    assert.doesNotMatch(done.out, /tiene cambios tuyos/);
    assert.match(done.out, /\) npm run openspec:init \d\) npm run project-os:opsx:adapt \d\) npm run project-os:check/);
    assert.deepEqual(json(root, 'package.json').scripts, { mio: own, ...current });
    assert.equal(snapshot(root)[CONTRACT], seeded);
  }
});
