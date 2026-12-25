// La prueba de aceptación (#236): lo que vive quien usa PEOS, con el paquete ya empaquetado. Cada punto es un hecho que se
// ve desde fuera: mira códigos y archivos, nunca cómo está redactado un mensaje. Se corre con `npm run acceptance`;
// `npm test` no la incluye porque necesita el registro de npm.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveNpmCli } from '../release-lib.mjs';

const PACKAGE = 'create-project-engineering-os';
const NPM = 'https://registry.npmjs.org';
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const npmCli = await resolveNpmCli();
const lab = await mkdtemp(path.join(tmpdir(), 'peos con espacios '));

// Nada toca la configuración de quien la corre: OpenSpec escribe en CODEX_HOME, y Git usaría sus hooks y su firma.
const env = {
  ...process.env, CODEX_HOME: path.join(lab, 'codex'), DO_NOT_TRACK: '1', GIT_CONFIG_GLOBAL: path.join(lab, 'gitconfig'), OPENSPEC_TELEMETRY: '0',
};
delete env.NODE_TEST_CONTEXT; // Con ella, el `node --test` de la web no diría que falló.
await mkdir(env.CODEX_HOME);
await writeFile(env.GIT_CONFIG_GLOBAL, '[user]\nname = Prueba\nemail = prueba@example.invalid\n[init]\ndefaultBranch = main\n');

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

// El registro de npm con este paquete en lugar del publicado: `npm install` trae lo que se va a publicar, con cualquier versión.
const packed = (await ok(npm(repository, 'pack', '--silent', '--pack-destination', lab))).out.trim();
const tarball = await readFile(path.join(lab, packed));
const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
const manifest = JSON.parse(await readFile(path.join(repository, 'package.json'), 'utf8'));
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
env.npm_config_registry = `http://127.0.0.1:${registry.address().port}`;

async function install(name, ...source) {
  await ok(npm(lab, 'install', '--prefix', path.join(lab, name), '--ignore-scripts', '--no-audit', ...source));
  return path.join(lab, name, 'node_modules', PACKAGE, 'bin/project-os.mjs');
}
const packedCli = await install('empaquetado', path.join(lab, packed));

after(async () => {
  registry.close();
  await rm(lab, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 });
});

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
    peos: (command, ...args) => node(packedCli, ...command.split(' '), '--target', '.', ...args),
    read: (file) => readFile(at(file), 'utf8'),
    root,
    write: async (file, text) => {
      await mkdir(path.dirname(at(file)), { recursive: true });
      await writeFile(at(file), text);
    },
  };
}
const doctorFails = async ({ peos }) => JSON.parse((await peos('doctor', '--json')).out).results.filter(({ status }) => status === 'FAIL');
const lines = (count) => Array.from({ length: count }, (_, index) => `export const v${index} = ${index};\n`).join('');

describe('El paquete', { concurrency: true }, () => {
  describe('en una web que ya existe', { concurrency: 1 }, () => {
    const web = project('web');
    const change = (...scenarios) => web.write('openspec/changes/carrito/specs/carrito/spec.md', [
      '## ADDED Requirements\n\n### Requirement: Carrito\nThe system SHALL sum the cart.\n',
      ...scenarios.map(([title, proof]) => `#### Scenario: ${title}\n- **WHEN** hay dos productos\n- **THEN** se ve\n- **PRUEBA** \`test/carrito.test.js\` :: ${proof}\n`),
    ].join('\n'));
    const cartTests = (second) => web.write('test/carrito.test.js', "import test from 'node:test';\nimport assert from 'node:assert';\n"
      + `test('suma dos productos', () => { assert.equal(1 + 1, 2); });\ntest('recuerda el carrito', () => { assert.ok(${second}); });\n`);
    // La orden que corre la CI sembrada en cada proyecto, con su resultado en JSON.
    const ci = async (closing = '') => {
      const [order] = (await web.read('.github/workflows/project-os-gate.yml')).match(/node \S+ gate .*/);
      const { code, out } = await run(`${order.replace('"$BASE"', 'main').replace('$CIERRE', closing)} --json`, [], { cwd: web.root, shell: true });
      return { code, ...JSON.parse(out) };
    };
    const found = ({ fallas }) => fallas.map(({ codigo }) => codigo);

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
      await ok(web.peos('bootstrap', '--adopt'));
    });

    test('1b npm install y npm ci funcionan y el lock es del proyecto', async () => {
      await ok(web.npm('install', '--no-audit'));
      await ok(web.npm('ci', '--no-audit'));
      const lock = await web.json('package-lock.json');
      assert.equal(lock.name, 'mi-web');
      assert.equal(lock.packages[`node_modules/${PACKAGE}`].integrity, integrity, 'se instaló otro PEOS');
    });

    test('1c nace con las herramientas de PEOS y sin vulnerabilidades altas ni críticas', async () => {
      assert.equal((await web.json('package.json')).devDependencies[PACKAGE], manifest.version);
      const { all, out } = await web.npm('audit', '--json', '--registry', NPM);
      const { critical, high } = JSON.parse(out).metadata?.vulnerabilities ?? {};
      assert.deepEqual({ critical, high }, { critical: 0, high: 0 }, all.slice(0, 3000));
    });

    test('2a AGENTS.md cabe en 6 KB y CLAUDE.md solo lo importa', async () => {
      const size = Buffer.byteLength(await web.read('AGENTS.md'));
      assert.ok(size > 0 && size <= 6144, `${size} bytes`);
      assert.equal((await web.read('CLAUDE.md')).trim(), '@AGENTS.md');
    });

    test('2b tras compactar, el agente recibe el pedido, el alcance y lo que falta en 2 KB', async () => {
      await ok(web.node('.project-constructor/project-os.mjs', 'hooks'));
      await ok(web.commit());
      await ok(web.git('checkout', '-qb', 'carrito'));
      await web.write('openspec/changes/carrito/proposal.md', '## Why\nUn carrito.\n\n## Pedido\n- P1: «que sume»\n- P2: «que recuerde el carrito al volver»\n\n'
        + '## Alcance\n- `src/carrito/**`\n\n## What Changes\n- Carrito\n');
      await change(['suma (P1)', 'suma dos productos']);
      const { hooks } = await web.json('.claude/settings.json');
      const [{ command }] = hooks.SessionStart.filter(({ matcher = '' }) => new RegExp(matcher).test('compact')).flatMap((group) => group.hooks);
      const input = JSON.stringify({ cwd: web.root, hook_event_name: 'SessionStart', source: 'compact' });
      const { out } = await ok(run(command, [], { cwd: web.root, input, shell: true }));
      for (const text of ['que recuerde el carrito al volver', 'src/carrito/**']) assert.ok(out.includes(text), out);
      assert.ok(out.split('\n').filter((line) => line.includes('P2')).length > 1, `P2 está pedido, pero no dice que falta:\n${out}`);
      assert.ok(Buffer.byteLength(out) <= 2048, `${Buffer.byteLength(out)} bytes`);
    });

    test('3a instalar una dependencia y editar el README no da falsa alarma', async () => {
      await ok(web.npm('install', '--no-audit', 'clsx'));
      await web.add('README.md', 'hola\n');
      const { all, code } = await web.peos('sync', '--check'); // Cuando entre #263, también `upgrade --check`.
      assert.equal(code, 0, all);
      await ok(web.commit());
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
      await ok(web.commit()); // Que el hook sí revisa lo demuestra 4a.
    });

    test('4a 200 líneas que nadie pidió: el commit se rechaza', async () => {
      await web.write('src/inventado.js', lines(200));
      const { all, code } = await web.commit();
      assert.equal(code, 1, all);
      assert.deepEqual(found(JSON.parse((await web.peos('gate', '--staged', '--json')).out)), ['GATE_UNCOVERED']);
    });

    test('4b y la CI también las rechaza aunque se salte el hook', async () => {
      await ok(web.commit('--no-verify'));
      const result = await ci();
      await ok(web.git('reset', '-q', '--hard', 'HEAD~1'));
      assert.equal(result.code, 1);
      assert.deepEqual(found(result), ['GATE_UNCOVERED']);
    });

    test('4c con un pedido olvidado y una prueba que no existe no se puede cerrar', async () => {
      await web.write('src/carrito/suma.js', lines(120));
      await ok(web.commit());
      const { code, fallas } = await ci('--cierre');
      assert.equal(code, 1);
      const closure = fallas.filter(({ codigo }) => codigo === 'GATE_CLOSURE').map(({ texto }) => texto);
      for (const name of ['P2', 'suma dos productos']) assert.ok(closure.some((text) => text.includes(name)), `${name} no frena: ${closure}`);
    });

    test('4d con una prueba que falla no se puede cerrar', async () => {
      await change(['suma (P1)', 'suma dos productos'], ['recuerda (P2)', 'recuerda el carrito']);
      await cartTests(false);
      await ok(web.commit());
      const result = await ci('--cierre');
      assert.equal(result.code, 1);
      assert.deepEqual(found(result), ['GATE_RUN_FAILED']);
    });

    test('4e con cada pedido probado y en verde se cierra sin escribir JSON', async () => {
      await cartTests(true);
      await ok(web.commit());
      const { code, corrio, fallas } = await ci('--cierre');
      assert.equal(code, 0, JSON.stringify(fallas));
      assert.ok(corrio.includes('test'), 'cerró sin correr las pruebas');
    });

    test('5 el perfil web se activa con un comando y doctor no falla', async () => {
      await ok(web.peos('profile enable ui'));
      assert.ok((await web.json('.project-constructor/state.json')).activeProfiles.includes('ui'));
      assert.deepEqual(await doctorFails(web), []);
    });
  });

  // La publicada no cambia y la CI ya usa el registro: descargarla prueba el paquete real sin guardar una copia aquí.
  const skip = Number(process.versions.node.split('.')[0]) > 24 && 'la 1.0.0 no admite este Node';
  describe('al actualizar un proyecto 1.0.0 con cambios de su dueño', { concurrency: 1, skip }, () => {
    const shop = project('tienda');
    const governed = '.github/workflows/project-constructor.yml';
    const own = ['.githooks/pre-commit', '.github/workflows/mio.yml', '.project-constructor/config.json', '.project-os/instructions.md', '.project-os/profiles.json', 'README.md'];
    let applied;
    let original;
    const snapshot = async () => {
      const entries = (await readdir(shop.root, { recursive: true, withFileTypes: true }))
        .map((entry) => [path.relative(shop.root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'), entry.isFile()])
        .filter(([file]) => !/^(?:\.git|node_modules|\.project-constructor\/(?:opsx-)?transactions)(?:\/|$)/.test(file));
      return Object.fromEntries(await Promise.all(entries.map(async ([file, isFile]) => [file, isFile ? await readFile(shop.at(file), 'latin1') : 'carpeta'])));
    };

    before(async () => {
      const published = await install('publicado', `${PACKAGE}@1.0.0`, '--registry', NPM);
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
      await shop.write('.githooks/pre-commit', '#!/bin/sh\nnpm run lint\n');
      await shop.add(governed, '# mi cambio\n');
      await shop.add('README.md', '\nTienda de discos.\n');
      await ok(shop.npm('install', '--no-audit', '--registry', NPM, 'nanoid@5.1.16'));
      await ok(shop.commit());
    });

    test('6a si editó un workflow de PEOS, lo nombra y no escribe nada', async () => {
      const edited = await snapshot();
      const { all, code } = await shop.peos('upgrade', '--apply');
      assert.notEqual(code, 0);
      assert.ok(all.includes(governed), all);
      assert.deepEqual(await snapshot(), edited);
      await rename(shop.at(governed), shop.at('.github/workflows/mio.yml')); // Su versión pasa a ser un archivo suyo.
    });

    test('6b conserva sus reglas, su perfil, su hook, su workflow y sus dependencias', async () => {
      original = await snapshot();
      assert.equal((await shop.peos('upgrade', '--check')).code, 1);
      assert.deepEqual(await snapshot(), original, 'upgrade --check escribió');
      applied = JSON.parse((await ok(shop.peos('upgrade', '--apply', '--json'))).out);
      const updated = await snapshot();
      for (const file of own) assert.equal(updated[file], original[file], file);
      assert.match(await shop.read('AGENTS.md'), /Los precios van en pesos chilenos\./);
      assert.ok((await shop.json('.project-constructor/state.json')).activeProfiles.includes('ui'));
      const expected = JSON.parse(original['package.json']);
      expected.devDependencies[PACKAGE] = manifest.version;
      assert.deepEqual(JSON.parse(updated['package.json']), expected);
    });

    test('6c con npm ci queda en orden y doctor no falla', async () => {
      await ok(shop.npm('ci', '--no-audit'));
      await ok(shop.node('.project-constructor/project-os.mjs', 'status')); // La 1.0.0 no tiene este comando.
      await ok(shop.npm('run', 'project-os:check'));
      await ok(shop.peos('upgrade', '--check'));
      assert.deepEqual(await doctorFails(shop), []);
    });

    test('6d rollback devuelve lo anterior byte a byte', async () => {
      await ok(shop.peos('rollback', '--transaction', applied.transaction.transactionId));
      assert.deepEqual(await snapshot(), original);
    });
  });
});
