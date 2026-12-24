// Comprobación web opcional del perfil ui. Este archivo es del proyecto: edita las rutas.
// Con la web en marcha: node .project-os/web-check.mjs http://localhost:3000
// Si la dirección trae ruta, comprueba solo esa; si no, las de ROUTES.
// Sale con 0 si no encuentra fallos, 1 si los encuentra y 2 si no pudo comprobar.
/* global URL, clearTimeout, console, document, getComputedStyle, setTimeout */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROUTES = ['/'];
const WIDTHS = [360, 1280];
const PAGE_LIMIT_MS = 60_000;
const CLOSE_LIMIT_MS = 5_000;
const SHOTS = path.join(import.meta.dirname, 'web-check');

function stop(...lines) {
  console.error(lines.join('\n'));
  process.exit(2);
}
process.on('uncaughtException', (error) => stop(`No se pudo comprobar: ${error.message}`));

async function load(name) {
  try {
    return await import(name);
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw error;
  }
}

async function within(limit, work) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`la página no respondió en ${limit / 1000} s`)), limit);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

// Corre dentro de la página, así que solo puede usar lo que recibe y lo que ofrece el navegador.
function measure(width) {
  const { body, documentElement } = document;
  const elements = [...body.querySelectorAll('*')];
  const box = (element) => element.getBoundingClientRect();
  const show = (list) => list.slice(0, 3).map((element) => element.cloneNode(false).outerHTML.slice(0, 120)).join(' ');
  const container = (element) => {
    for (let parent = element.parentElement; parent && parent !== body; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX !== 'visible') return parent;
    }
    return null;
  };

  // scrollWidth cuenta lo que sobra aunque overflow-x: hidden tape la barra: el contenido queda cortado igual.
  const found = Math.max(documentElement.scrollWidth, body.scrollWidth);
  const wide = elements.filter((element) => box(element).right > width + 1 && !container(element));
  const viewport = document.querySelector('meta[name="viewport"]') ? '' : 'Falta <meta name="viewport">. ';
  const overflow = found > width
    && `desborde horizontal: ${found} px en una pantalla de ${width} px. ${viewport}${show(wide)}`;

  // Cortado: asoma por el borde de un contenedor que no se desplaza, o de la pantalla si nada lo contiene.
  const hasContent = (element) => element.matches('a, button, input, select, textarea, img')
    || [...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim() !== '');
  const cut = elements.filter((element) => {
    const parent = container(element);
    if (parent && ['auto', 'scroll'].includes(getComputedStyle(parent).overflowX)) return false;
    const edge = parent ? box(parent).right : Math.max(found, width);
    return hasContent(element) && box(element).left < edge && box(element).right > edge + 1;
  });

  const drawn = (element) => box(element).width > 0 && box(element).height > 0
    && (element.shadowRoot || element.matches('img, svg, canvas, video, iframe, input'));
  return { cut: show(cut), empty: body.innerText.trim() === '' && !elements.some(drawn), overflow };
}

function describe({ help, id, nodes }) {
  const targets = nodes.slice(0, 3).map((node) => node.target.join(' ')).join(', ');
  return `${id}: ${help}. Elementos (${nodes.length}): ${targets}`;
}

async function inspect(browser, AxeBuilder, url, width, shot) {
  const context = await browser.newContext({
    viewport: { width, height: 800 },
    isMobile: width < 768,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const problems = new Set();
  page.on('console', (message) => {
    if (message.type() === 'error') problems.add(`consola: ${message.text()} (${message.location().url})`);
  });
  page.on('pageerror', (error) => problems.add(`error sin capturar: ${error.message}`));
  await page.goto(url);
  // Sin conocer la página no hay un elemento que esperar; se le da un margen para terminar de cargar.
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});

  const { cut, empty, overflow } = await page.evaluate(measure, width);
  const seen = `${page.url()} · «${await page.title()}»`;
  await page.screenshot({ path: shot, fullPage: true });
  if (empty && problems.size === 0) throw new Error(`${seen} no muestra texto ni imágenes`);
  if (empty) problems.add('la página quedó vacía');
  if (overflow) problems.add(overflow);

  const { incomplete, violations } = await new AxeBuilder({ page }).analyze();
  for (const violation of violations) {
    if (['serious', 'critical'].includes(violation.impact)) problems.add(`accesibilidad ${describe(violation)}`);
  }
  const notes = incomplete.map((item) => `Sin decidir: ${describe(item)}`);
  if (cut) notes.unshift(`Aviso: hay contenido que puede quedar cortado: ${cut}`);
  await context.close();
  return { notes, problems: [...problems], seen };
}

if (!/^https?:\/\//.test(process.argv[2] ?? '')) {
  stop('Falta la dirección de tu web en marcha. Ejemplo:', '  node .project-os/web-check.mjs http://localhost:3000');
}
const address = new URL(process.argv[2]);
const own = address.pathname + address.search + address.hash;
const routes = own === '/' ? ROUTES : [own];
if (routes.length === 0) stop('ROUTES está vacío: declara al menos una ruta en .project-os/web-check.mjs.');

const [playwright, axe] = [await load('playwright'), await load('@axe-core/playwright')];
const missing = [!playwright && 'playwright', !axe && '@axe-core/playwright'].filter(Boolean);
if (missing.length > 0) {
  stop(
    `Falta ${missing.join(' y ')} en este proyecto. Para instalarlo:`,
    `  npm install --save-dev ${missing.join(' ')}`,
    '  npx playwright install chromium',
  );
}

// La carpeta se ignora a sí misma: una captura puede mostrar datos y no debe llegar al repositorio.
await mkdir(SHOTS, { recursive: true });
await writeFile(path.join(SHOTS, '.gitignore'), '*\n');

const browser = await playwright.chromium.launch().catch((error) => stop(
  `No se pudo abrir el navegador: ${error.message}`,
  ...(error.message.includes("Executable doesn't exist") ? ['Para instalarlo:', '  npx playwright install chromium'] : []),
));
// Si el cierre no responde, process.exit termina también el navegador que abrió Playwright.
const close = () => within(CLOSE_LIMIT_MS, browser.close()).catch(() => {});

let failed = 0;
for (const route of routes) {
  const name = encodeURIComponent(route.replace(/^\//, ''));
  for (const width of WIDTHS) {
    const shot = path.join(SHOTS, `${name ? `${width}-${name}` : width}.png`);
    const { href } = new URL(route, address);
    const { notes, problems, seen } = await within(PAGE_LIMIT_MS, inspect(browser, axe.AxeBuilder, href, width, shot))
      .catch(async (error) => {
        await close();
        const [reason] = error.message.split('\n');
        const hint = reason.includes('net::ERR_') ? ['¿Está la web en marcha en esa dirección?'] : [];
        stop(`No se pudo comprobar ${href} a ${width} px: ${reason}`, ...hint);
      });
    if (problems.length > 0) failed += 1;
    console.log(`${problems.length > 0 ? 'FALLA' : 'PASA '} ${route} · ${width} px · ${seen}`);
    for (const problem of problems) console.log(`  - ${problem}`);
    for (const note of notes) console.log(`  ${note}`);
  }
}
await close();
console.log(`Capturas en ${SHOTS}`);
console.log(failed > 0 ? `${failed} de ${routes.length * WIDTHS.length} con fallos` : 'Sin fallos en lo comprobado');
console.log('No prueba clics, contenido que aparece más tarde ni páginas tras iniciar sesión.');
process.exit(failed > 0 ? 1 : 0);
