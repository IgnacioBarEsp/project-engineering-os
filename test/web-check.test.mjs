import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TEMPLATE = new URL('../blueprint/core/project-os/web-check.mjs', import.meta.url);

// El núcleo no depende de Playwright ni de axe: estos dobles solo ejercitan las decisiones de la plantilla.
// La medición dentro de la página se comprueba a mano con Chromium real.
const PLAYWRIGHT = `
import { writeFile } from 'node:fs/promises';
const site = JSON.parse(process.env.SITE);
export const chromium = { async launch() {
  if (site.launch) throw new Error(site.launch);
  return { async close() {}, async newContext({ viewport, isMobile }) {
    const on = {};
    return { async close() {}, async newPage() { return { site, on: (name, listener) => { on[name] = listener; },
      async goto(url) {
        if (site.refused) throw new Error('net::ERR_CONNECTION_REFUSED at ' + url);
        console.log('abre ' + url + ' ' + viewport.width + ' ' + isMobile);
        for (const text of site.console ?? []) on.console({ type: () => 'error', text: () => text, location: () => ({ url }) });
        for (const text of site.warnings ?? []) on.console({ type: () => 'warning', text: () => text, location: () => ({ url }) });
        for (const text of site.thrown ?? []) on.pageerror(new Error(text));
      },
      url() { return site.redirect ?? 'http://localhost:4321/'; },
      async screenshot({ path, fullPage }) { await writeFile(path, 'completa ' + fullPage); },
      async waitForLoadState() { throw new Error('timeout'); },
      async evaluate(_measure, width) { return width < site.width ? 'desborde de prueba' : null; },
    }; } };
  } };
} };
`;
const AXE = `
export class AxeBuilder { constructor({ page }) { this.site = page.site; }
  async analyze() { return { violations: (this.site.violations ?? []).map(([id, impact]) => (
    { id, impact, help: 'ayuda ' + id, nodes: [{ target: ['.nodo'] }] })) }; } }
`;

async function project(t, packages) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os-web-check-')));
  t.after(() => rm(root, { force: true, recursive: true }));
  for (const [name, source] of Object.entries(packages)) {
    const directory = path.join(root, 'node_modules', name);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'package.json'), JSON.stringify({ name, type: 'module', exports: './index.mjs' }));
    await writeFile(path.join(directory, 'index.mjs'), source);
  }
  await mkdir(path.join(root, '.project-os'));
  await copyFile(TEMPLATE, path.join(root, '.project-os', 'web-check.mjs'));
  return root;
}

function check(root, site = {}) {
  const run = spawnSync(process.execPath, ['.project-os/web-check.mjs', 'http://localhost:4321'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, SITE: JSON.stringify(site) }, windowsHide: true,
  });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
}

const BOTH = { playwright: PLAYWRIGHT, '@axe-core/playwright': AXE };

test('web-check dice el comando exacto de lo que falta y no instala nada', async (t) => {
  const none = check(await project(t, {}));
  assert.equal(none.code, 2);
  assert.match(none.out, /^ {2}npm install --save-dev playwright @axe-core\/playwright$/m);
  assert.match(none.out, /^ {2}npx playwright install chromium$/m);

  const withoutAxe = check(await project(t, { playwright: PLAYWRIGHT }));
  assert.equal(withoutAxe.code, 2);
  assert.match(withoutAxe.out, /^ {2}npm install --save-dev @axe-core\/playwright$/m);

  const withoutBrowser = check(await project(t, BOTH), { launch: "Executable doesn't exist\nnpx playwright install" });
  assert.equal(withoutBrowser.code, 2);
  assert.match(withoutBrowser.out, /^ {2}npx playwright install chromium$/m);
});

test('web-check abre cada ruta a 360 y 1280 px y pasa si no encuentra nada', async (t) => {
  const run = check(await project(t, BOTH), { warnings: ['solo un aviso'], violations: [['region', 'moderate']] });
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /abre http:\/\/localhost:4321\/ 360 true/);
  assert.match(run.out, /abre http:\/\/localhost:4321\/ 1280 false/);
  assert.match(run.out, /^PASA {2}\/ · 360 px$/m);

  const redirected = check(await project(t, BOTH), { redirect: 'http://localhost:4321/entrar' });
  assert.match(redirected.out, /^PASA {2}\/ → http:\/\/localhost:4321\/entrar · 360 px$/m);
});

test('web-check falla por desborde, error de consola, excepción y accesibilidad seria', async (t) => {
  const root = await project(t, BOTH);
  for (const [site, expected] of [
    [{ width: 500 }, /desborde de prueba/],
    [{ console: ['algo falló'] }, /algo falló/],
    [{ thrown: ['sin capturar'] }, /sin capturar/],
    [{ violations: [['color-contrast', 'serious']] }, /color-contrast/],
    [{ violations: [['image-alt', 'critical']] }, /image-alt/],
  ]) {
    const run = check(root, site);
    assert.equal(run.code, 1, run.out);
    assert.match(run.out, expected);
  }
});

test('web-check guarda una captura por ruta y ancho donde git no la ve, y dice la carpeta', async (t) => {
  const root = await project(t, BOTH);
  execFileSync('git', ['init', '--quiet', root], { windowsHide: true });
  const file = path.join(root, '.project-os', 'web-check.mjs');
  const source = await readFile(file, 'utf8');
  await writeFile(file, source.replace(/^const ROUTES = .*$/m, "const ROUTES = ['/', '/precios/anual?a=1'];"));

  const run = check(root, { width: 500 });
  assert.equal(run.code, 1, 'las capturas también sirven cuando hay fallos');
  const folder = path.join(root, '.project-os', 'web-check');
  assert.ok(run.out.includes(`Capturas en ${folder}`), run.out);
  const images = (await readdir(folder)).filter((name) => name.endsWith('.png')).sort();
  assert.deepEqual(images, ['1280-precios%2Fanual%3Fa%3D1.png', '1280.png', '360-precios%2Fanual%3Fa%3D1.png', '360.png']);
  assert.equal(await readFile(path.join(folder, '360.png'), 'utf8'), 'completa true');
  const status = execFileSync('git', ['-C', root, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' });
  assert.match(status, /web-check\.mjs/);
  assert.doesNotMatch(status, /web-check\//);
});

test('web-check no pasa si la web no responde o si nadie declaró rutas', async (t) => {
  const root = await project(t, BOTH);
  const refused = check(root, { refused: true });
  assert.equal(refused.code, 2);
  assert.match(refused.out, /localhost:4321[\s\S]*ERR_CONNECTION_REFUSED/);

  const file = path.join(root, '.project-os', 'web-check.mjs');
  const source = await readFile(file, 'utf8');
  const empty = source.replace(/^const ROUTES = .*$/m, 'const ROUTES = [];');
  assert.notEqual(empty, source);
  await writeFile(file, empty);
  assert.equal(check(root).code, 2);
});
