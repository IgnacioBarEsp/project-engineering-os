import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TEMPLATE = await readFile(new URL('../blueprint/core/project-os/web-check.mjs', import.meta.url), 'utf8');

// El núcleo no depende de Playwright ni de axe. Estos dobles ejercitan las decisiones de la plantilla y corren
// su medición sobre un documento falso; que Chromium mida lo mismo se comprueba a mano.
const PLAYWRIGHT = `
import { writeFile } from 'node:fs/promises';
const site = JSON.parse(process.env.SITE);
const never = () => new Promise(() => { setInterval(() => {}, 1000); });
function element(spec, parentElement) {
  const self = {
    parentElement, overflowX: spec.overflowX ?? 'visible', shadowRoot: spec.shadow ? {} : null,
    childNodes: spec.text ? [{ nodeType: 3, data: spec.text }] : [],
    matches: (selector) => selector.split(', ').includes(spec.tag),
    cloneNode: () => ({ outerHTML: '<' + spec.tag + ' id="' + spec.id + '">' }),
    getBoundingClientRect: () => ({ left: spec.left ?? 0, right: spec.right ?? 100, width: (spec.right ?? 100) - (spec.left ?? 0), height: 10 }),
  };
  self.all = (spec.children ?? []).flatMap((child) => { const made = element(child, self); return [made, ...made.all]; });
  return self;
}
function page(width, on) {
  let loaded = false;
  return {
    site, on: (name, listener) => { on[name] = listener; },
    async goto(url) {
      if (site.refused) throw new Error('net::ERR_CONNECTION_REFUSED at ' + url);
      console.log('abre ' + url + ' ' + width);
      this.landed = site.redirect ?? url;
      for (const text of site.console ?? []) on.console({ type: () => 'error', text: () => text, location: () => ({ url }) });
      for (const text of site.warnings ?? []) on.console({ type: () => 'warning', text: () => text, location: () => ({ url }) });
      for (const text of site.thrown ?? []) on.pageerror(new Error(text));
    },
    url() { return this.landed; },
    async title() { return 'Tienda'; },
    async screenshot({ path, fullPage }) { await writeFile(path, 'completa ' + fullPage); },
    async waitForLoadState() { loaded = true; throw new Error('timeout'); },
    async evaluate(measure, argument) {
      if (site.hang) return never();
      const body = element({ tag: 'body', children: site.body ?? [] }, null);
      Object.assign(body, { innerText: loaded ? site.text ?? 'Hola' : '', querySelectorAll: () => body.all, scrollWidth: site.bodyWidth ?? width });
      globalThis.getComputedStyle = ({ overflowX }) => ({ overflowX });
      globalThis.document = { body, documentElement: { scrollWidth: site.documentWidth ?? width, clientWidth: width }, querySelector: () => (site.noViewport ? null : {}) };
      return measure(argument);
    },
  };
}
export const chromium = { async launch() {
  if (site.launch) throw new Error(site.launch);
  return {
    async close() { console.log('cierra el navegador'); if (site.stuck) await never(); },
    async newContext({ viewport }) { return { async close() {}, newPage: async () => page(viewport.width, {}) }; },
  };
} };
`;
const AXE = `
const rules = (list = []) => list.map(([id, impact]) => ({ id, impact, help: 'ayuda ' + id, nodes: [{ target: ['.nodo'] }] }));
export class AxeBuilder { constructor({ page }) { this.site = page.site; }
  async analyze() { return { violations: rules(this.site.violations), incomplete: rules(this.site.incomplete) }; } }
`;
const BOTH = { playwright: PLAYWRIGHT, '@axe-core/playwright': AXE };
const HOME = 'http://localhost:4321';

async function project(t, packages = BOTH, edits = []) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'project-os-web-check-')));
  t.after(() => rm(root, { force: true, recursive: true }));
  for (const [name, source] of Object.entries(packages)) {
    const directory = path.join(root, 'node_modules', name);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'package.json'), JSON.stringify({ name, type: 'module', exports: './index.mjs' }));
    await writeFile(path.join(directory, 'index.mjs'), source);
  }
  let source = TEMPLATE;
  for (const [name, value] of edits) {
    const edited = source.replace(new RegExp(`^const ${name} = .*$`, 'm'), () => `const ${name} = ${value};`);
    assert.notEqual(edited, source, `la plantilla ya no declara ${name}`);
    source = edited;
  }
  await mkdir(path.join(root, '.project-os'));
  await writeFile(path.join(root, '.project-os', 'web-check.mjs'), source);
  return root;
}

function check(root, site = {}, args = [HOME]) {
  const run = spawnSync(process.execPath, ['.project-os/web-check.mjs', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, SITE: JSON.stringify(site) }, timeout: 30_000, windowsHide: true,
  });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
}

test('web-check dice el comando exacto de lo que falta y no instala nada', async (t) => {
  const none = check(await project(t, {}));
  assert.equal(none.code, 2);
  assert.match(none.out, /^ {2}npm install --save-dev playwright @axe-core\/playwright$/m);
  assert.match(none.out, /^ {2}npx playwright install chromium$/m);

  const withoutAxe = check(await project(t, { playwright: PLAYWRIGHT }));
  assert.equal(withoutAxe.code, 2);
  assert.match(withoutAxe.out, /^ {2}npm install --save-dev @axe-core\/playwright$/m);
});

test('web-check muestra el error original si el navegador no abre', async (t) => {
  const root = await project(t);
  const absent = check(root, { launch: "Executable doesn't exist at /x\nnpx playwright install" });
  assert.equal(absent.code, 2);
  assert.match(absent.out, /Executable doesn't exist at \/x/);
  assert.match(absent.out, /^ {2}npx playwright install chromium$/m);

  const libraries = check(root, { launch: 'Host system is missing dependencies\n sudo npx playwright install-deps' });
  assert.equal(libraries.code, 2);
  assert.match(libraries.out, /sudo npx playwright install-deps/);
  assert.doesNotMatch(libraries.out, /install chromium/);

  const other = check(root, { launch: 'spawn EPERM' });
  assert.equal(other.code, 2);
  assert.match(other.out, /spawn EPERM/);
});

test('web-check exige la dirección y no adivina un puerto', async (t) => {
  const root = await project(t);
  for (const args of [[], ['localhost:4321'], ['/entrar']]) {
    const run = check(root, {}, args);
    assert.equal(run.code, 2, args.join());
    assert.match(run.out, /node \.project-os\/web-check\.mjs http:\/\/localhost:3000/);
    assert.doesNotMatch(run.out, /^abre/m);
  }
});

test('web-check abre cada ruta a 360 y 1280 px y dice qué página comprobó', async (t) => {
  const root = await project(t, BOTH, [['ROUTES', "['/', '/precios']"]]);
  const run = check(root, { warnings: ['solo un aviso'], violations: [['region', 'moderate']] });
  assert.equal(run.code, 0, run.out);
  for (const [route, width] of [['/', 360], ['/', 1280], ['/precios', 360], ['/precios', 1280]]) {
    assert.ok(run.out.includes(`abre ${HOME}${route} ${width}\n`), run.out);
    assert.ok(run.out.includes(`PASA  ${route} · ${width} px · ${HOME}${route} · «Tienda»\n`), run.out);
  }
  assert.match(run.out, /No prueba clics, contenido que aparece más tarde ni páginas tras iniciar sesión\.\s*$/);

  const only = check(root, {}, [`${HOME}/panel?a=1`]);
  assert.equal(only.code, 0, only.out);
  assert.deepEqual(only.out.match(/^abre .*$/gm), [`abre ${HOME}/panel?a=1 360`, `abre ${HOME}/panel?a=1 1280`]);

  const redirected = check(root, { redirect: `${HOME}/entrar` }, [`${HOME}/panel`]);
  assert.ok(redirected.out.includes(`PASA  /panel · 360 px · ${HOME}/entrar · «Tienda»\n`), redirected.out);
});

test('web-check falla por error de consola, excepción y accesibilidad seria', async (t) => {
  const root = await project(t);
  for (const [site, expected] of [
    [{ console: ['algo falló'] }, /algo falló/],
    [{ thrown: ['sin capturar'] }, /sin capturar/],
    [{ violations: [['color-contrast', 'serious']] }, /color-contrast/],
    [{ violations: [['image-alt', 'critical']] }, /image-alt/],
    [{ text: '', thrown: ['no montó'] }, /no montó[\s\S]*vacía/],
  ]) {
    const run = check(root, site);
    assert.equal(run.code, 1, run.out);
    assert.match(run.out, expected);
    assert.match(run.out, /No prueba clics/);
  }
});

test('web-check mide el desborde del documento y del body, y señala al culpable', async (t) => {
  const root = await project(t);
  const wide = { tag: 'div', id: 'tabla', right: 500, text: 'Precios' };
  for (const site of [{ documentWidth: 500, body: [wide] }, { bodyWidth: 500, body: [wide] }]) {
    const run = check(root, site);
    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /desborde horizontal: 500 px en una pantalla de 360 px\. <div id="tabla">/);
    assert.match(run.out, /^PASA {2}\/ · 1280 px/m);
    assert.doesNotMatch(run.out, /viewport|Aviso/);
  }
  assert.match(check(root, { documentWidth: 980, noViewport: true }).out, /980 px.*<meta name="viewport">/);
});

test('web-check avisa del contenido cortado sin fallar y no confunde lo que se puede desplazar', async (t) => {
  const root = await project(t);
  const inside = (overflowX, child) => ({ body: [{ tag: 'div', id: 'caja', overflowX, right: 300, children: [child] }] });
  const button = { tag: 'button', id: 'comprar', left: 250, right: 400 };
  const run = check(root, inside('hidden', button));
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /Aviso: .*<button id="comprar">/);
  assert.match(check(root, inside('clip', { tag: 'p', id: 'texto', text: 'Total', right: 400 })).out, /Aviso: .*<p id="texto">/);
  // Una barra fija más ancha que la pantalla no agranda la página, pero también queda cortada.
  assert.match(check(root, { body: [{ ...button, right: 900 }] }).out, /^PASA {2}\/ · 360 px.*\n {2}Aviso: .*<button id="comprar">/m);
  for (const site of [
    inside('auto', button),
    inside('hidden', { tag: 'div', id: 'adorno', right: 400 }),
    inside('hidden', { ...button, left: 300 }),
    inside('hidden', { ...button, right: 300 }),
  ]) assert.doesNotMatch(check(root, site).out, /Aviso/);
});

test('web-check dice lo que axe no pudo decidir sin contarlo como fallo', async (t) => {
  const run = check(await project(t), { incomplete: [['color-contrast', 'serious']] });
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /Sin decidir: color-contrast: ayuda color-contrast.*\.nodo/);
});

test('web-check no aprueba una página vacía', async (t) => {
  const root = await project(t);
  const empty = check(root, { text: ' \n', body: [{ tag: 'div', id: 'root' }, { tag: 'svg', id: 'iconos', right: 0 }] });
  assert.equal(empty.code, 2, empty.out);
  assert.match(empty.out, /no muestra texto ni imágenes/);
  assert.doesNotMatch(empty.out, /PASA|Sin fallos|en marcha/);
  assert.equal(check(root, { text: '', body: [{ tag: 'canvas', id: 'juego' }] }).code, 0);
  assert.equal(check(root, { text: '', body: [{ tag: 'mi-app', id: 'app', shadow: true }] }).code, 0);
});

test('web-check corta una página que no responde y cierra el navegador aunque se resista', async (t) => {
  const root = await project(t, BOTH, [['PAGE_LIMIT_MS', '300'], ['CLOSE_LIMIT_MS', '300']]);
  const run = check(root, { hang: true, stuck: true });
  assert.equal(run.code, 2, run.out);
  assert.match(run.out, /no respondió/);
  assert.match(run.out, /cierra el navegador/);
});

test('web-check guarda una captura por ruta y ancho donde git no la ve, y dice la carpeta', async (t) => {
  const root = await project(t, BOTH, [['ROUTES', "['/', '/precios/anual?a=1']"]]);
  execFileSync('git', ['init', '--quiet', root], { windowsHide: true });

  const run = check(root, { documentWidth: 500 });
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

test('web-check sale con 2 si la web no responde, si no hay rutas o si algo se rompe por dentro', async (t) => {
  const root = await project(t);
  const refused = check(root, { refused: true });
  assert.equal(refused.code, 2);
  assert.match(refused.out, /localhost:4321[\s\S]*ERR_CONNECTION_REFUSED[\s\S]*en marcha/);
  assert.match(refused.out, /cierra el navegador/);

  assert.equal(check(await project(t, BOTH, [['ROUTES', '[]']])).code, 2);

  const blocked = await project(t);
  await writeFile(path.join(blocked, '.project-os', 'web-check'), 'un archivo donde iría la carpeta');
  assert.equal(check(blocked).code, 2);
});
