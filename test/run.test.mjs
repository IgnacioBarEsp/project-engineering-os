import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, fstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { run, start } from '../blueprint/core/project-constructor/run.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (file) => pathToFileURL(path.join(packageRoot, 'src', file)).href;
const SANDBOX = ['--import', pathToFileURL(path.join(packageRoot, 'test', 'helpers', 'codex-sandbox.mjs')).href];
const workspace = mkdtempSync(path.join(tmpdir(), 'project-os-run-'));
// El programa que una prueba deja vivo a propósito retiene la carpeta unos segundos.
after(async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      return rmSync(workspace, { force: true, recursive: true });
    } catch {
      await new Promise((resolve) => { setTimeout(resolve, 250); });
    }
  }
  return rmSync(workspace, { force: true, recursive: true });
});

for (const name of Object.keys(process.env)) if (/^(?:GIT_|NODE_TEST_CONTEXT$)/.test(name)) delete process.env[name];
// Cada prueba usa su carpeta temporal: así se ve si quedó algo.
const TEMPORARY = ['TEMP', 'TMP', 'TMPDIR'];
let count = 0;
const ownTemporary = () => {
  const folder = path.join(workspace, `tmp${count += 1}`);
  mkdirSync(folder);
  TEMPORARY.forEach((name) => { process.env[name] = folder; });
  return folder;
};
const left = (folder) => readdirSync(folder).filter((name) => name.startsWith('project-os-'));

const eperm = (syscall) => Object.assign(new Error(`${syscall} EPERM`), { code: 'EPERM', syscall });
const usesPipes = ({ stdio = 'pipe' }) => [stdio].flat().includes('pipe');
const NEVER_STARTED = { error: eperm('spawnSync'), pid: 0, status: null, stderr: null, stdout: null };
// Lanzadores inyectados: anotan cada intento y responden como el entorno cerrado, o con lo que diga `answer`.
const recorder = (launch, answer) => {
  const calls = [];
  return { calls, launch: (command, args, options) => { calls.push(options); return answer?.(options) ?? launch(command, args, options); } };
};
const closedSync = () => recorder(spawnSync, (options) => (usesPipes(options) ? NEVER_STARTED : null));
const script = (text) => ['-e', text];
const ECHO = script("let t='';process.stdin.on('data',(d)=>{t+=d}).on('end',()=>{console.log('año:'+t);console.error('mal');process.exit(3)})");

test('fuera del entorno cerrado se lanza una sola vez, por tuberías y sin tocar el disco', () => {
  const folder = ownTemporary();
  const { calls, launch } = recorder(spawnSync);
  const result = run(process.execPath, ECHO, { input: 'dato', maxBuffer: 4096 }, { launch, platform: 'win32' });
  assert.deepEqual([result.status, result.stdout, result.stderr], [3, 'año:dato\n', 'mal\n']);
  assert.deepEqual(calls, [{ encoding: 'utf8', input: 'dato', maxBuffer: 4096, windowsHide: true }]);
  assert.deepEqual(left(folder), []);
});

test('con las tuberías bloqueadas repite con archivos, da lo mismo y no deja nada', () => {
  const folder = ownTemporary();
  let during = [];
  const { calls, launch } = recorder(spawnSync, (options) => { during = left(folder); return usesPipes(options) ? NEVER_STARTED : null; });
  const result = run(process.execPath, ECHO, { input: 'dato' }, { launch, platform: 'win32' });
  assert.deepEqual([result.error, result.status, result.stdout, result.stderr], [undefined, 3, 'año:dato\n', 'mal\n']);
  assert.equal(calls.length, 2);
  assert.match(during.join(), /^project-os-salida-/);
  for (const descriptor of calls[1].stdio) assert.throws(() => fstatSync(descriptor), { code: 'EBADF' });
  assert.deepEqual(left(folder), []);
  const bytes = run(process.execPath, script("process.stdout.write(Buffer.from([0, 255]))"), { encoding: null }, { ...closedSync(), platform: 'win32' });
  assert.deepEqual([...bytes.stdout], [0, 255]);
});

test('sin tuberías que evitar se lanza una sola vez, y su EPERM se informa', () => {
  const folder = ownTemporary();
  const { calls, launch } = recorder(spawnSync, () => NEVER_STARTED);
  assert.equal(run('git', ['push'], { stdio: 'inherit' }, { launch, platform: 'win32' }).error.code, 'EPERM');
  assert.equal(calls.length, 1);
  assert.deepEqual(left(folder), []);
});

test('un EPERM que no es de tuberías se informa, y una orden que ya empezó no se repite', () => {
  const folder = ownTemporary();
  const always = recorder(spawnSync, () => NEVER_STARTED);
  const blocked = run('git', ['push'], {}, { launch: always.launch, platform: 'win32' });
  assert.deepEqual([blocked.error.code, blocked.status, blocked.stdout, blocked.stderr, always.calls.length], ['EPERM', null, '', '', 2]);
  assert.deepEqual(left(folder), []);
  for (const [name, answer, platform] of [
    ['ya había empezado', { ...NEVER_STARTED, pid: 4321 }, 'win32'],
    ['no es Windows', NEVER_STARTED, 'linux'],
    ['otro error', { ...NEVER_STARTED, error: Object.assign(new Error('x'), { code: 'ENOENT' }) }, 'win32'],
  ]) {
    const once = recorder(spawnSync, () => answer);
    const { error, stderr, stdout } = run('git', ['push'], {}, { launch: once.launch, platform });
    assert.deepEqual([error, stderr, stdout], [answer.error, '', ''], name);
    assert.equal(once.calls.length, 1, name);
  }
});

test('sin carpeta temporal queda el error original y no se intenta más', () => {
  ownTemporary();
  TEMPORARY.forEach((name) => { process.env[name] = path.join(workspace, 'no-existe'); });
  const { calls, launch } = closedSync();
  assert.equal(run('git', ['status'], {}, { launch, platform: 'win32' }).error.code, 'EPERM');
  assert.equal(calls.length, 1);
  assert.throws(() => start('git', [], {}, () => {}, { launch: () => { throw eperm('spawn'); }, platform: 'win32' }), { code: 'EPERM' });
});

const collect = (launch, platform = 'win32', text = "console.log('hola');console.error('mal');process.exit(4)") => new Promise((resolve) => {
  const output = ['', ''];
  const running = start(process.execPath, script(text), {}, (index, chunk) => { output[index] += chunk; }, { launch, platform });
  running.child.once('close', (status) => { running.close(); running.close(); resolve({ output, status, throughFiles: running.throughFiles }); });
});

test('sin esperar, la salida es la misma por tuberías y por archivos', async () => {
  const folder = ownTemporary();
  assert.deepEqual(await collect(spawn), { output: ['hola\n', 'mal\n'], status: 4, throughFiles: false });
  const { calls, launch } = recorder(spawn, (options) => { if (usesPipes(options)) throw eperm('spawn'); return null; });
  assert.deepEqual(await collect(launch), { output: ['hola\n', 'mal\n'], status: 4, throughFiles: true });
  assert.equal(calls.length, 2);
  assert.deepEqual(left(folder), []);
  const always = recorder(spawn, () => { throw eperm('spawn'); });
  assert.throws(() => start('git', [], {}, () => {}, { launch: always.launch, platform: 'win32' }), { code: 'EPERM' });
  assert.equal(always.calls.length, 2);
  assert.throws(() => start('git', [], {}, () => {}, { launch: always.launch, platform: 'linux' }), { code: 'EPERM' });
  assert.equal(always.calls.length, 3);
  assert.deepEqual(left(folder), []);
});

test('una salida larga se lee por trozos, solo hasta donde iba, y los archivos se borran aunque algo falle', async () => {
  const folder = ownTemporary();
  const launch = (command, args, options) => { if (usesPipes(options)) throw eperm('spawn'); return spawn(command, args, options); };
  const long = (onText) => new Promise((resolve, reject) => {
    const { child, close } = start(process.execPath, script("process.stdout.write('a'+'ñ'.repeat(1e5))"), {}, onText, { launch, platform: 'win32' });
    child.once('close', () => { try { resolve(close()); } catch (error) { reject(error); } });
  });
  const pieces = [];
  await long((index, text) => {
    pieces.push(text);
    assert.ok(pieces.length < 20, 'lee lo que se sigue escribiendo');
    appendFileSync(path.join(folder, left(folder)[0], 'salida'), 'x'.repeat(1e5));
  });
  assert.equal(pieces.join(''), `a${'ñ'.repeat(1e5)}`);
  assert.ok(Math.max(...pieces.map(({ length }) => length)) <= 2 ** 16);
  assert.deepEqual(left(folder), []);
  await assert.rejects(long(() => { throw new Error('no cabe'); }), /no cabe/);
  assert.deepEqual(left(folder), []);
});

test('un proceso que sigue vivo no impide terminar', async () => {
  ownTemporary();
  const launch = (command, args, options) => { if (usesPipes(options)) throw eperm('spawn'); return spawn(command, args, options); };
  let seen = '';
  const { child, close } = start(process.execPath, script("console.log('empieza');setTimeout(()=>{},20000)"), {}, (_, text) => { seen += text; }, { launch, platform: 'win32' });
  const exited = new Promise((resolve) => { child.once('exit', resolve); });
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  close();
  assert.equal(seen, 'empieza\n');
  child.kill('SIGKILL');
  await exited;
});

const project = (name) => {
  const root = path.join(workspace, name);
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd: root }).status, 0);
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, '.gitignore'), 'secreto\n');
  writeFileSync(path.join(root, 'src/envio.js'), 'export const envio = 50;\n');
  const scripts = (values, policy = {}) => {
    mkdirSync(path.join(root, '.project-os'), { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: values }));
    writeFileSync(path.join(root, '.project-os/gate.json'), JSON.stringify(policy));
    git('add', '-A');
    git('commit', '-qm', 'scripts', '--allow-empty');
    git('branch', '-f', 'main');
    writeFileSync(path.join(root, 'src/envio.js'), `export const envio = ${count += 1};\n`);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  git('commit', '-qm', 'base', '--allow-empty');
  git('remote', 'add', 'origin', 'https://github.com/example/web.git');
  git('checkout', '-qb', 'trabajo');
  return { root, scripts };
};
const node = (args, options = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', ...options });

test('cada sitio que lee la salida de otro programa responde igual dentro que fuera', () => {
  const folder = ownTemporary();
  const { root, scripts } = project('sitios');
  scripts({});
  const probe = path.join(workspace, 'sitios.mjs');
  writeFileSync(probe, `
import { defaultRunner } from ${JSON.stringify(source('debt/github.mjs'))};
import { doctorInternals } from ${JSON.stringify(source('doctor.mjs'))};
import { inspectOnboardingTarget } from ${JSON.stringify(source('onboarding.mjs'))};
import { gitIgnoredTargets, isGitSymlink, preflightTarget } from ${JSON.stringify(source('preflight.mjs'))};
import { spawnReadOnly } from ${JSON.stringify(source('readiness.mjs'))};
import { context } from ${JSON.stringify(source('tracker/model.mjs'))};
const cwd = process.argv[2];
const bad = ['-C', cwd, 'rev-parse', 'no-existe'];
console.log(JSON.stringify([
  await doctorInternals.spawnReadOnly({ args: ['status', '--short'], command: 'git', timeoutMs: 20000 }, { cwd }),
  await doctorInternals.spawnReadOnly({ args: bad, command: 'git', timeoutMs: 20000 }, { cwd }),
  spawnReadOnly('git', ['status', '--short'], { cwd }), spawnReadOnly('git', bad, { cwd }),
  defaultRunner('git', ['-C', cwd, 'status', '--short']), defaultRunner('git', bad), defaultRunner('no-existe-este-programa', []), defaultRunner('git', ['-C', cwd, 'config', '--get', 'no.existe']),
  await context(process.argv[3]).catch(({ code }) => code),
  await preflightTarget(cwd), isGitSymlink(cwd, 'package.json'), gitIgnoredTargets(cwd, ['secreto', 'src']),
  (await context(cwd)).github, await inspectOnboardingTarget({ targetRoot: cwd }),
], null, 1));
`);
  const plain = path.join(workspace, 'sin-git');
  mkdirSync(plain);
  const [outside, inside] = [[], SANDBOX].map((extra) => node([...extra, probe, root, plain]));
  assert.equal(outside.status, 0, outside.stderr);
  const [doctor, doctorBad, readiness, readinessBad, debt, debtBad, debtMissing, debtSilent, tracker, preflight, , ignored, github, onboarding] = JSON.parse(outside.stdout);
  const DIRTY = ' M src/envio.js\n';
  assert.deepEqual([doctor.ok, doctor.stdout, readiness.stdout, debt.stdout, debt.status], [true, DIRTY, DIRTY, DIRTY, 0]);
  for (const [status, { stderr }] of [[doctorBad.exitCode, doctorBad], [readinessBad.status, readinessBad], [debtBad.status, debtBad]]) {
    assert.equal(status, 128);
    assert.match(stderr, /no-existe/);
  }
  assert.deepEqual([doctorBad.ok, preflight.gitChanges, ignored, github], [false, ['src/envio.js'], ['secreto'], true]);
  // Un programa que falla sin escribir también deja un motivo.
  assert.deepEqual([debtMissing.status, debtSilent.status, debtSilent.stderr], [1, 1, 'git terminó con 1 y no escribió nada.']);
  assert.match(debtMissing.stderr, /ENOENT/);
  assert.equal(tracker, 'TRACKER_GIT_CONTEXT');
  assert.match(JSON.stringify(onboarding), /git\.history.*git\.working-tree.*remote\.provider/);
  assert.equal(inside.stderr, '');
  assert.equal(inside.stdout, outside.stdout);
  assert.deepEqual(left(folder), []);
});

test('la compuerta dentro del entorno cerrado da el mismo resultado, y sin poder correr las pruebas no aprueba', () => {
  const folder = ownTemporary();
  const { root, scripts } = project('compuerta');
  const gate = (extra, options) => {
    const { status, stderr, stdout } = node([...extra, path.join(packageRoot, 'bin/project-os.mjs'), 'gate', '--run', '--json', '--target', root], options);
    assert.equal(stderr, '');
    return { ...JSON.parse(stdout), status };
  };
  const both = () => [gate([]), gate(SANDBOX)];
  scripts({ lint: 'node -e 0', test: 'node -e "console.log(1)"' });
  const [passes, passesInside] = both();
  assert.equal(passes.status, 0);
  assert.deepEqual(passesInside, passes);
  scripts({ test: 'node -e "console.error(\'not ok 1 suma\');process.exit(1)"' });
  const [fails, failsInside] = both();
  assert.deepEqual([fails.status, fails.fallas[0].codigo], [1, 'GATE_RUN_FAILED']);
  assert.deepEqual(failsInside, fails);

  // Lo que escribe `node --test` cuando no lo dejan abrir un proceso por archivo.
  const DENIED = 'node -e "console.error(\'Error: spawn EPERM\');process.exit(1)"';
  scripts({ test: DENIED });
  const [outside, inside] = both();
  assert.deepEqual([outside.status, outside.fallas[0].codigo], [1, 'GATE_RUN_FAILED']);
  assert.deepEqual([inside.status, inside.veredicto, inside.fallas[0].codigo], [2, 'NO_EVALUADA', 'GATE_RUN_BLOCKED']);
  assert.match(inside.fallas[0].accion, /no cambies el código ni las pruebas.*permiso para correr este mismo comando fuera/);
  // Hay corredores que lo escriben y terminan bien: dentro no se sabe si algo corrió; fuera es texto como cualquier otro.
  scripts({ test: DENIED.replace('exit(1)', 'exit(0)') });
  assert.deepEqual(both().map(({ status, veredicto }) => [status, veredicto]), [[0, 'PASA'], [2, 'NO_EVALUADA']]);
  // Los avisos no tapan el fallo, aunque con archivos lleguen todos después.
  scripts({ test: 'node -e "for(let i=0;i<45;i++)console.error(\'aviso \'+i);console.log(\'esperaba 50\');process.exitCode=1"' });
  const noisy = gate(SANDBOX).fallas[0].salida;
  assert.deepEqual([noisy[0], noisy.at(-1), noisy.length], ['esperaba 50', 'aviso 44', 21]);
  // Con un fallo de verdad al lado, el agente todavía tiene algo que arreglar.
  scripts({ lint: 'node -e "process.exit(1)"', test: DENIED });
  assert.equal(gate(SANDBOX).status, 1);
  // Si solo falta la persona, primero hay que poder correr las pruebas.
  scripts({ test: DENIED });
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { lint: 'node -e 0', test: DENIED.replace('exit(1)', 'exit(2)') } }));
  const pending = gate(SANDBOX);
  assert.equal(pending.fallas.some(({ arregla }) => arregla === 'persona'), true);
  assert.equal(pending.status, 2);
  assert.deepEqual(left(folder), []);
});

test('si nada se puede lanzar, el mensaje pide correr fuera en vez de culpar al proyecto', () => {
  ownTemporary();
  const { root, scripts } = project('bloqueo');
  scripts({ test: 'node -e 0' });
  const env = { ...process.env, PROJECT_OS_TEST_BLOCK_ALL: '1' };
  const cli = (...args) => node([...SANDBOX, path.join(packageRoot, 'bin/project-os.mjs'), ...args, '--target', root], { env });
  const gate = cli('gate');
  assert.equal(gate.status, 2);
  assert.match(gate.stdout + gate.stderr, /EPERM[^]*pide permiso para correr este mismo comando fuera/);
  const sync = cli('sync', '--check');
  assert.match(sync.stdout + sync.stderr, /GIT_BLOCKED[^]*pide permiso para correr este mismo comando fuera/);
  assert.doesNotMatch(sync.stdout + sync.stderr, /no es un repositorio|trim/);
  const runner = node([...SANDBOX, '-e', `import(${JSON.stringify(source('gate-git.mjs'))}).then(async (m) => console.log(JSON.stringify(await m.runCommand('npm test', { cwd: '.', timeoutMs: 9000 }))))`], { env });
  const { blocked, status, tail } = JSON.parse(runner.stdout);
  assert.deepEqual([blocked, status, tail], [true, null, ['spawn EPERM']]);
  const onboarding = node([...SANDBOX, '-e', `import(${JSON.stringify(source('onboarding.mjs'))}).then(async (m) => console.log(JSON.stringify(await m.inspectOnboardingTarget({ targetRoot: ${JSON.stringify(root)} }))))`], { env });
  assert.match(onboarding.stdout, /git-history-unverified/);
});

test('si un comando se cuelga y no se puede cerrar todo, el mensaje lo dice', () => {
  ownTemporary();
  const { root, scripts } = project('colgado');
  scripts({ test: 'node -e "setTimeout(()=>require(\'fs\').writeFileSync(\'fin\',\'\'),8000)"' }, { minutos: 0.01 });
  const gate = (extra) => node([...extra, path.join(packageRoot, 'bin/project-os.mjs'), 'gate', '--run', '--target', root]);
  const [outside, inside] = [gate([]), gate(SANDBOX)];
  assert.deepEqual([outside.status, inside.status], [1, 1]);
  assert.equal(existsSync(path.join(root, 'fin')), false, 'no espera a que el programa termine solo');
  assert.match(outside.stdout, /no terminó en 0\.01 min/);
  assert.doesNotMatch(outside.stdout, /puede quedar un programa corriendo/);
  assert.match(inside.stdout, /no terminó en 0\.01 min[^]*puede quedar un programa corriendo[^]*Administrador de tareas/);
  // Si se cuelga porque no pudo lanzar sus procesos, no se manda a buscar el fallo en el proyecto.
  scripts({ test: 'node -e "console.error(\'Error: spawn EPERM\');setTimeout(()=>{},12000)"' }, { minutos: 0.1 });
  const stuck = gate(SANDBOX);
  assert.equal(stuck.status, 2);
  assert.match(stuck.stdout, /no pudo lanzar sus procesos[^]*puede quedar un programa corriendo[^]*no cambies el código ni las pruebas/);
});

test('al interrumpir la compuerta no quedan archivos temporales', () => {
  const folder = ownTemporary();
  // Un bucle de la propia consola: así no hay un segundo proceso que retenga los archivos.
  const loop = process.platform === 'win32' ? 'for /L %i in (0,0,1) do @rem' : 'while :; do :; done';
  const { status, stdout } = node([...SANDBOX, '-e', `import(${JSON.stringify(source('gate-git.mjs'))}).then((m) => {
    m.runCommand(${JSON.stringify(loop)}, { cwd: '.', timeoutMs: 20000 });
    console.log(require('node:fs').readdirSync(${JSON.stringify(folder)}).length);
    process.emit('SIGINT');
  })`]);
  assert.deepEqual([status, stdout], [2, '1\n']);
  assert.deepEqual(left(folder), []);
});

test('solo run.mjs lee la salida de otros programas, en el CLI y en los scripts sembrados', () => {
  const direct = ['src', 'blueprint'].flatMap((folder) => readdirSync(path.join(packageRoot, folder), { recursive: true })
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('.mjs') && /node:child_process/.test(readFileSync(path.join(packageRoot, file), 'utf8'))));
  const seeded = 'blueprint/core/project-constructor';
  assert.deepEqual(direct.sort(), [`${seeded}/openspec.mjs`, `${seeded}/run.mjs`, 'src/gate-git.mjs']);
  // Los otros dos no leen nada: `taskkill` y OpenSpec, que escribe directo en la consola.
  const read = (file) => readFileSync(path.join(packageRoot, file), 'utf8');
  assert.deepEqual(read('src/gate-git.mjs').match(/spawnSync\([^;]*/g).map((launch) => /'taskkill'[^]*stdio: 'ignore'/.test(launch)), [true]);
  assert.match(read(`${seeded}/openspec.mjs`), /stdio: 'inherit'/);
});
