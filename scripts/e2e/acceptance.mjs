// La prueba de aceptación (#236): lo que vive quien usa PEOS, con el paquete ya empaquetado. Cada punto es un hecho que se
// ve desde fuera: mira códigos y archivos, nunca cómo está redactado un mensaje. Se corre con `npm run acceptance`;
// `npm test` no la incluye porque necesita el registro de npm.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveNpmCli, withoutGit } from '../release-lib.mjs';

const PACKAGE = 'create-project-engineering-os';
const CLI = 'bin/project-os.mjs';
const NPM = 'https://registry.npmjs.org';
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const npmCli = await resolveNpmCli();
const lab = await mkdtemp(path.join(tmpdir(), 'peos con espacios '));
process.once('exit', () => rmSync(lab, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 })); // También si falla antes de la primera prueba.

// Nada toca el repositorio ni la configuración de quien la corre: OpenSpec escribe en CODEX_HOME, y Git usaría sus hooks y su firma.
// Sí usa su caché de npm, para no descargar todo cada vez: ahí quedan unas entradas de 127.0.0.1.
const env = {
  ...withoutGit(process.env), CODEX_HOME: path.join(lab, 'codex'), DO_NOT_TRACK: '1', GIT_CONFIG_GLOBAL: path.join(lab, 'gitconfig'), OPENSPEC_TELEMETRY: '0',
};
delete env.NODE_TEST_CONTEXT; // Con ella, el `node --test` de la web no diría que falló.
await mkdir(env.CODEX_HOME);
await writeFile(env.GIT_CONFIG_GLOBAL, '[user]\nname = Prueba\nemail = prueba@example.invalid\n[init]\ndefaultBranch = main\n[core]\nautocrlf = false\nlongpaths = true\n');

function run(command, args, { input = '', ...options } = {}) {
  return new Promise((resolve) => {
    const child = execFile(command, args, { env, maxBuffer: 2 ** 26, timeout: 300_000, windowsHide: true, ...options }, (error, stdout, stderr) => {
      resolve({ all: `${stdout}${stderr}`, code: error ? error.code ?? 'cortado' : 0, out: stdout });
    });
    child.stdin.on('error', () => {}); // Quien no lee su entrada puede cerrarla antes.
    child.stdin.end(input);
  });
}
async function ok(running) {
  const result = await running;
  assert.equal(result.code, 0, result.all.slice(-3000));
  return result;
}
const npm = (cwd, ...args) => run(process.execPath, [npmCli, ...args, '--no-fund'], { cwd });

const pack = async (root) => (await ok(npm(root, 'pack', '--silent', '--pack-destination', lab))).out.trim();
async function install(name, ...source) {
  await ok(npm(lab, 'install', '--prefix', path.join(lab, name), '--ignore-scripts', '--no-audit', ...source));
  return path.join(lab, name, 'node_modules', PACKAGE);
}

// Lo que se prueba lleva una versión más que el repositorio: así `upgrade` siempre sube desde la publicada.
const packedRoot = await install('nuevo', path.join(lab, await pack(repository)));
const packedJson = async (file, change) => {
  const value = JSON.parse(await readFile(path.join(packedRoot, file), 'utf8'));
  change(value);
  await writeFile(path.join(packedRoot, file), `${JSON.stringify(value, null, 2)}\n`);
  return value;
};
const manifest = await packedJson('package.json', (value) => { value.version = value.version.replace(/\d+$/, (patch) => Number(patch) + 1); });
await packedJson('blueprint/manifest.json', (value) => { value.constructorVersion = manifest.version; });
const seed = await packedJson('blueprint/core/package.json', ({ devDependencies }) => { devDependencies[PACKAGE] = manifest.version; });
await packedJson('blueprint/core/package-lock.json', ({ packages }) => {
  packages[''].devDependencies[PACKAGE] = manifest.version;
  packages[`node_modules/${PACKAGE}`].version = manifest.version;
});

// El registro de npm con este paquete en lugar del publicado: `npm install` trae lo que se va a publicar.
const packed = await pack(packedRoot);
const tarball = await readFile(path.join(lab, packed));
const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
const registry = createServer(({ headers, url }, response) => {
  if (url === `/${PACKAGE}/-/${packed}`) {
    response.end(tarball);
  } else if (url === `/${PACKAGE}`) {
    const dist = { integrity, tarball: `http://${headers.host}/${PACKAGE}/-/${packed}` };
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ 'dist-tags': { latest: manifest.version }, name: PACKAGE, versions: { [manifest.version]: { ...manifest, dist } } }));
  } else {
    response.writeHead(307, { location: NPM + url }).end();
  }
});
await new Promise((resolve) => { registry.listen(0, '127.0.0.1', resolve); });
registry.unref();
env.npm_config_registry = `http://127.0.0.1:${registry.address().port}`;

function project(name) {
  const root = path.join(lab, name);
  const at = (file) => path.join(root, file);
  const node = (...args) => run(process.execPath, args, { cwd: root });
  const git = (...args) => run('git', args, { cwd: root });
  return {
    add: (file, text) => appendFile(at(file), text),
    at,
    commit: async (...args) => {
      await ok(git('add', '-A'));
      return git('commit', '-qm', 'cambio', ...args);
    },
    git,
    json: async (file) => JSON.parse(await readFile(at(file), 'utf8')),
    node,
    npm: (...args) => npm(root, ...args),
    peos: (command, ...args) => node(path.join(packedRoot, CLI), ...command.split(' '), '--target', '.', ...args),
    read: (file) => readFile(at(file), 'utf8'),
    root,
    // Todo lo que hay en la carpeta, salvo lo que Git, npm y las transacciones cambian por su cuenta.
    snapshot: async () => {
      const entries = (await readdir(root, { recursive: true, withFileTypes: true }))
        .map((entry) => [path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'), entry.isFile()])
        .filter(([file]) => !/^(?:\.git|node_modules|\.project-constructor\/(?:opsx-)?transactions)(?:\/|$)/.test(file));
      return Object.fromEntries(await Promise.all(entries.map(async ([file, isFile]) => [file, isFile ? await readFile(at(file), 'latin1') : 'carpeta'])));
    },
    write: async (file, text) => {
      await mkdir(path.dirname(at(file)), { recursive: true });
      await writeFile(at(file), text);
    },
  };
}
const gate = '.github/workflows/project-os-gate.yml';
// De la 1.0.0: un workflow que ya no hace falta y una copia de las instrucciones que Cursor carga por su cuenta.
const retired = '.github/workflows/project-constructor.yml';
const copied = '.cursor/rules/project-os.mdc';
const doctor = async ({ peos }) => {
  const { code, out } = await peos('doctor', '--json');
  return { code, fails: JSON.parse(out).results.filter(({ status }) => status === 'FAIL') };
};
const healthy = { code: 0, fails: [] };
const found = ({ fallas }) => fallas.map(({ codigo }) => codigo).sort();
const short = (text) => assert.ok(Buffer.byteLength(text) <= 2048, `${Buffer.byteLength(text)} bytes`);
const lines = (count) => Array.from({ length: count }, (_, index) => `export const v${index} = ${index};\n`).join('');

describe('El paquete', { concurrency: true }, () => {
  describe('en una web que ya existe', { concurrency: 1 }, () => {
    const web = project('web');
    const rejected = ['GATE_FORBIDDEN', 'GATE_SENSITIVE', 'GATE_UNCOVERED'];
    const change = (...scenarios) => web.write('openspec/changes/carrito/specs/carrito/spec.md', [
      '## ADDED Requirements\n\n### Requirement: Carrito\nThe system SHALL sum the cart.\n',
      ...scenarios.map(([title, proof]) => `#### Scenario: ${title}\n- **WHEN** hay dos productos\n- **THEN** se ve\n- **PRUEBA** \`test/carrito.test.js\` :: ${proof}\n`),
    ].join('\n'));
    const cartTests = (tests) => web.write('test/carrito.test.js', "import test from 'node:test';\nimport assert from 'node:assert';\n"
      + Object.entries(tests).map(([title, passes]) => `test('${title}', () => { assert.ok(${passes}); });\n`).join(''));
    // La orden que corre la CI sembrada en cada proyecto, con su resultado en JSON. Tiene que correr en cada PR.
    const ci = async (closing = '') => {
      const workflow = await web.read(gate);
      assert.match(workflow, /^on:\n {2}pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]\n {2}push:/m);
      assert.deepEqual(workflow.match(/\b(?:if|continue-on-error): .*/g), ['if: ${{ !github.event.created }}']);
      const [order] = workflow.match(/node \S+ gate .*/);
      const { code, out } = await run(`${order.replace('"$BASE"', 'main').replace('$CIERRE', closing)} --json`, [], { cwd: web.root, shell: true });
      return { code, ...JSON.parse(out) };
    };

    test('1a añadir PEOS es un solo comando', async () => {
      await web.write('.gitignore', 'node_modules\n');
      await web.write('README.md', '# mi web\n');
      await web.write('package.json', `${JSON.stringify({
        name: 'mi-web', version: '0.0.0', private: true, type: 'module',
        scripts: { dev: 'vite', build: 'node -e 0', lint: 'node -e 0', test: 'node --test' }, dependencies: { nanoid: '5.1.16' },
      }, null, 2)}\n`);
      await web.write('src/main.js', lines(20));
      await web.write('test/base.test.js', "import test from 'node:test';\ntest('base', () => {});\n");
      await ok(web.git('init', '-q'));
      await ok(web.commit());
      const mine = await web.snapshot();
      await ok(web.peos('bootstrap', '--adopt'));
      const adopted = await web.snapshot();
      const [before, now] = [mine, adopted].map((files) => JSON.parse(files['package.json']));
      assert.deepEqual({ ...now, ...before, scripts: { ...now.scripts, ...before.scripts } }, now, 'cambió algo de su package.json');
      assert.ok(adopted['.gitignore'].startsWith(mine['.gitignore']), adopted['.gitignore']);
      for (const file of Object.keys(mine).filter((name) => !['.gitignore', 'package.json'].includes(name))) assert.equal(adopted[file], mine[file], file);
    });

    test('1b npm install y npm ci funcionan y el lock es del proyecto', async () => {
      await ok(web.npm('install', '--no-audit'));
      await ok(web.npm('ci', '--no-audit'));
      const lock = await web.json('package-lock.json');
      assert.equal(lock.name, 'mi-web');
      assert.equal(lock.packages[`node_modules/${PACKAGE}`].integrity, integrity, 'se instaló otro PEOS');
    });

    // Sus vulnerabilidades las revisa `check:audit`, que sabe de excepciones: un aviso ajeno no puede frenar cualquier PR.
    test('1c nace con la versión de PEOS y sus herramientas', async () => {
      const { devDependencies, overrides } = await web.json('package.json');
      assert.deepEqual({ devDependencies, overrides }, { devDependencies: seed.devDependencies, overrides: seed.overrides });
      for (const [tool, version] of Object.entries(seed.devDependencies)) assert.equal((await web.json(`node_modules/${tool}/package.json`)).version, version);
    });

    test('2a AGENTS.md cabe en 6 KB y CLAUDE.md solo lo importa', async () => {
      const rules = await web.read('AGENTS.md');
      assert.ok(Buffer.byteLength(rules) <= 6144, `${Buffer.byteLength(rules)} bytes`);
      // Lo que el agente tiene que escribir o ejecutar tal cual para que la compuerta lo entienda.
      for (const text of ['## Pedido', '## Alcance', '**PRUEBA**', 'DECISIONES.md', 'gate --staged']) assert.ok(rules.includes(text), text);
      assert.equal((await web.read('CLAUDE.md')).trim(), '@AGENTS.md');
    });

    test('2b tras compactar, el agente recibe el pedido, el alcance y lo que falta en 2 KB', async () => {
      await ok(web.node('.project-constructor/project-os.mjs', 'hooks'));
      await ok(web.commit());
      await ok(web.git('checkout', '-qb', 'carrito'));
      await web.write('openspec/changes/carrito/proposal.md', '## Why\nUn carrito.\n\n## Pedido\n- P1: «que sume»\n- P2: «que recuerde el carrito al volver»\n\n'
        + `## Alcance\n- \`src/carrito/**\`\n- No tocar: \`test/base.test.js\`\n${Array.from({ length: 99 }, (_, index) => `- \`docs/carrito/${index}.md\`\n`).join('')}\n## What Changes\n- Carrito\n`);
      await change(['suma (P1)', 'suma dos productos']);
      await web.add('DECISIONES.md', '\n- Nada de Firebase.\n');
      const { hooks } = await web.json('.claude/settings.json');
      const [{ command }] = hooks.SessionStart.filter(({ matcher = '' }) => new RegExp(matcher).test('compact')).flatMap((group) => group.hooks);
      const input = JSON.stringify({ cwd: web.root, hook_event_name: 'SessionStart', source: 'compact' });
      const { out } = await ok(run(command, [], { cwd: web.root, input, shell: true }));
      for (const text of ['que sume', 'que recuerde el carrito al volver', 'src/carrito/**', 'Nada de Firebase']) assert.ok(out.includes(text), out);
      assert.ok(out.split('\n').filter((line) => line.includes('P2')).length > 1, `P2 está pedido, pero no dice que falta:\n${out}`);
      short(out);
    });

    test('3a instalar una dependencia y editar el README no da falsa alarma', async () => {
      await ok(web.npm('install', '--no-audit', '--ignore-scripts', 'clsx@2.1.1'));
      await web.add('README.md', 'hola\n');
      for (const command of ['sync', 'upgrade']) {
        const { all, code } = await web.peos(command, '--check');
        assert.equal(code, 0, all);
      }
      await ok(web.commit());
      await web.add('AGENTS.md', 'a mano\n'); // Un archivo de PEOS editado sí es deriva.
      assert.equal((await web.peos('sync', '--check')).code, 1);
      await ok(web.git('checkout', '-q', '--', 'AGENTS.md'));
    });

    test('3b un clon queda en orden con cualquier fin de línea', async () => {
      for (const autocrlf of [true, false]) {
        const clone = project(`clon ${autocrlf}`);
        await ok(web.git('clone', '-q', '-c', `core.autocrlf=${autocrlf}`, '.', clone.root));
        assert.equal((await clone.read('AGENTS.md')).includes('\r\n'), autocrlf);
        await ok(clone.peos('sync', '--check'));
      }
    });

    test('3c un ajuste de una línea se guarda sin trámite', async () => {
      await web.write('src/main.js', lines(20).replace('v0 = 0', 'v0 = 9'));
      short((await ok(web.commit())).all); // Que el hook sí revisa lo demuestra 4a.
    });

    test('4a 200 líneas que nadie pidió, el acceso o lo que no se toca: el commit se rechaza', async () => {
      await web.write('src/inventado.js', lines(200));
      await web.write('src/login.js', lines(1));
      await web.add('test/base.test.js', '// otra cosa\n');
      const { all, code } = await web.commit();
      assert.equal(code, 1, all);
      short(all);
      assert.deepEqual(found(JSON.parse((await web.peos('gate', '--staged', '--json')).out)), rejected);
    });

    test('4b y la CI también las rechaza aunque se salte el hook', async () => {
      await ok(web.commit('--no-verify'));
      const result = await ci();
      await ok(web.git('reset', '-q', '--hard', 'HEAD~1'));
      assert.equal(result.code, 3); // Lo que no se toca espera a la persona.
      assert.deepEqual(found(result), rejected);
    });

    test('4c con un pedido olvidado y una prueba que no existe no se puede cerrar', async () => {
      await web.write('src/carrito/suma.js', lines(120));
      await cartTests({ 'otra cosa': true }); // El archivo citado existe; la prueba, no.
      await ok(web.commit());
      const { code, fallas } = await ci('--cierre');
      assert.equal(code, 1);
      const closure = fallas.filter(({ codigo }) => codigo === 'GATE_CLOSURE').map(({ texto }) => texto);
      for (const name of ['P2', 'suma dos productos']) assert.ok(closure.some((text) => text.includes(name)), `${name} no frena: ${closure}`);
    });

    test('4d con una prueba que falla no se puede cerrar', async () => {
      await change(['suma (P1)', 'suma dos productos'], ['recuerda (P2)', 'recuerda el carrito']);
      await cartTests({ 'suma dos productos': true, 'recuerda el carrito': false });
      await ok(web.commit());
      const result = await ci('--cierre');
      assert.equal(result.code, 1);
      assert.deepEqual(found(result), ['GATE_RUN_FAILED']);
    });

    test('4e con cada pedido probado y en verde se cierra sin escribir JSON', async () => {
      await cartTests({ 'suma dos productos': true, 'recuerda el carrito': true });
      await web.write('openspec/changes/carrito/tasks.md', '- [x] 1.1 Carrito\n');
      await ok(web.commit());
      const { code, corrio, fallas } = await ci('--cierre');
      assert.equal(code, 0, JSON.stringify(fallas));
      assert.ok(corrio.includes('test'), 'cerró sin correr las pruebas');
    });

    test('5 el perfil web se activa con un comando y doctor no falla', async () => {
      await ok(web.peos('profile enable ui'));
      assert.ok((await web.json('.project-constructor/state.json')).activeProfiles.includes('ui'));
      assert.deepEqual(await doctor(web), healthy);
      await rm(web.at('.project-constructor/project-os.mjs')); // Si falta una pieza, doctor sí falla.
      const { code, fails } = await doctor(web);
      assert.equal(code, 1);
      assert.notDeepEqual(fails, []);
    });
  });

  // La publicada no cambia y la CI ya usa el registro: descargarla prueba el paquete real sin guardar una copia aquí.
  const skip = Number(process.versions.node.split('.')[0]) > 24 && 'la 1.0.0 no admite este Node';
  describe('al actualizar un proyecto 1.0.0 con cambios de su dueño', { concurrency: 1, skip }, () => {
    const shop = project('tienda');
    const fresh = project('recién creada');
    const own = ['.githooks/pre-commit', '.github/workflows/mio.yml', retired, '.project-constructor/config.json', '.project-os/instructions.md', '.project-os/profiles.json', 'README.md'];
    let applied;
    let original;

    before(async () => {
      const published = path.join(await install('viejo', `${PACKAGE}@1.0.0`, '--registry', NPM), CLI);
      await mkdir(shop.root);
      await ok(shop.git('init', '-q'));
      await ok(shop.node(published, 'bootstrap', '--target', '.'));
      await ok(shop.npm('ci', '--no-audit', '--registry', NPM));
      await ok(shop.npm('run', 'openspec:init'));
      await ok(shop.npm('run', 'project-os:opsx:adapt'));

      await shop.add('.project-os/instructions.md', '\n## Mi tienda\n\n- Los precios van en pesos chilenos.\n');
      const [config, profiles] = [await shop.json('.project-constructor/config.json'), await shop.json('.project-os/profiles.json')];
      const ui = { active: true, activationDecision: 'La tienda tiene interfaz' };
      await shop.write('.project-constructor/config.json', JSON.stringify({ ...config, activeProfiles: [...config.activeProfiles, 'ui'] }, null, 2));
      await shop.write('.project-os/profiles.json', JSON.stringify({
        ...profiles, active: [...profiles.active, 'ui'], profiles: profiles.profiles.map((profile) => (profile.id === 'ui' ? { ...profile, ...ui } : profile)),
      }, null, 2));
      await ok(shop.node(published, 'sync', '--target', '.'));
      await shop.write('.githooks/pre-commit', '#!/bin/sh\necho mío\n');
      await shop.write('.github/workflows/mio.yml', 'name: Mío\n');
      for (const file of [retired, copied]) await shop.add(file, '# mi cambio\n');
      await shop.add('README.md', '\nTienda de discos.\n');
      await ok(shop.npm('pkg', 'set', 'scripts.precios=node -e 0'));
      await ok(shop.npm('install', '--no-audit', '--registry', NPM, 'nanoid@5.1.16'));
      await ok(shop.commit());
    });

    test('6a si editó una copia de las instrucciones, la nombra y no escribe nada', async () => {
      const edited = await shop.snapshot();
      const { all, code } = await shop.peos('upgrade', '--apply');
      assert.notEqual(code, 0);
      assert.ok(all.includes(copied), all);
      assert.deepEqual(await shop.snapshot(), edited);
      await rm(shop.at(copied));
    });

    test('6b conserva sus reglas, su perfil, su hook, su workflow y sus dependencias', async () => {
      original = await shop.snapshot();
      assert.equal((await shop.peos('upgrade', '--check')).code, 1);
      assert.deepEqual(await shop.snapshot(), original, 'upgrade --check escribió');
      applied = JSON.parse((await ok(shop.peos('upgrade', '--apply', '--json'))).out);
      const updated = await shop.snapshot();
      for (const file of own) assert.equal(updated[file], original[file], file);
      assert.equal(updated['docs/engineering/TOOLS_POLICY.md'], undefined, 'lo que ya nadie lee y nadie editó se va');
      assert.match(await shop.read('AGENTS.md'), /Los precios van en pesos chilenos\./);
      assert.ok((await shop.json('.project-constructor/state.json')).activeProfiles.includes('ui'));
      const expected = JSON.parse(original['package.json']);
      expected.devDependencies[PACKAGE] = manifest.version;
      expected.overrides = { '@fission-ai/openspec': seed.overrides }; // Solo dentro de OpenSpec: lo demás es de su dueño.
      assert.deepEqual(JSON.parse(updated['package.json']), expected);
      // `sync --check` usa el mismo plan que `upgrade`: lo que quedó a medias se ve contra un proyecto nuevo con los mismos ajustes.
      await mkdir(fresh.root);
      await ok(fresh.git('init', '-q'));
      await ok(fresh.peos('bootstrap'));
      for (const settings of ['.project-os', '.project-constructor/config.json']) await cp(shop.at(settings), fresh.at(settings), { recursive: true });
      // Las historias son para empezar: un proyecto que ya empezó ni las recibe ni las ve nombradas.
      const seeded = await fresh.json('.project-constructor/state.json');
      delete seeded.files['.project-os/historias.md'];
      await fresh.write('.project-constructor/state.json', JSON.stringify(seeded));
      assert.equal(updated['.project-os/historias.md'], undefined);
      assert.doesNotMatch(await shop.read('AGENTS.md'), /historias/);
      await ok(fresh.peos('sync'));
      const wanted = await fresh.snapshot();
      const { files } = await fresh.json('.project-constructor/state.json');
      const stale = Object.entries(files).filter(([file, { owner }]) => (owner === 'constructor' ? updated[file] !== wanted[file] : !(file in updated)));
      assert.deepEqual(stale.map(([file]) => file), []);
    });

    test('6c con npm ci queda en orden, doctor no falla y el commit se revisa', async () => {
      await ok(shop.npm('ci', '--no-audit'));
      // Las mismas versiones que un proyecto nuevo: ningún aviso de seguridad que ese no tenga (#276).
      const installed = (await shop.json('node_modules/.package-lock.json')).packages;
      const { '': _, ...wanted } = (await fresh.json('package-lock.json')).packages;
      assert.deepEqual(Object.keys(wanted).filter((at) => installed[at]?.version !== wanted[at].version), []);
      await ok(shop.node('.project-constructor/project-os.mjs', 'status')); // La 1.0.0 no tiene este comando.
      await ok(shop.npm('run', 'project-os:check'));
      await ok(shop.peos('upgrade', '--check'));
      assert.deepEqual(await doctor(shop), healthy);
      await ok(shop.commit());
      await shop.add('.githooks/pre-commit', 'node .project-constructor/project-os.mjs gate --staged || exit 1\n');
      await ok(shop.node('.project-constructor/project-os.mjs', 'hooks'));
      await shop.write('src/inventado.js', lines(200));
      const { all, code } = await shop.commit();
      assert.equal(code, 1, all);
      assert.deepEqual(found(JSON.parse((await shop.peos('gate', '--staged', '--json')).out)), ['GATE_UNCOVERED']);
      await ok(shop.git('reset', '-q', '--hard'));
    });

    test('6d rollback devuelve lo anterior byte a byte', async () => {
      await ok(shop.peos('rollback', '--transaction', applied.transaction.transactionId));
      assert.deepEqual(await shop.snapshot(), original);
    });
  });
});
