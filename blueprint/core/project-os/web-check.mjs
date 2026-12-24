// Comprobación web opcional del perfil ui. Este archivo es del proyecto: edita la dirección y las rutas.
// Con la web en marcha: node .project-os/web-check.mjs [dirección]
// Sale con 0 si todo pasa, 1 si encuentra fallos y 2 si no pudo comprobar.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const BASE_URL = process.argv[2] ?? 'http://localhost:5173';
const ROUTES = ['/'];
const WIDTHS = [360, 1280];
const SHOTS = path.join(import.meta.dirname, 'web-check');

function stop(...lines) {
  console.error(lines.join('\n'));
  process.exit(2);
}

async function load(name) {
  try {
    return await import(name);
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw error;
  }
}

// Corre dentro de la página. Mide aunque overflow-x: hidden tape la barra, porque el contenido queda cortado.
function measureOverflow(width) {
  const { body, documentElement } = document;
  const found = Math.max(documentElement.scrollWidth, body.scrollWidth);
  if (found <= width) return null;
  const clipped = (element) => {
    for (let parent = element.parentElement; parent && parent !== body; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX !== 'visible') return true;
    }
    return false;
  };
  const culprits = [...body.querySelectorAll('*')]
    .filter((element) => element.getBoundingClientRect().right > width + 1 && !clipped(element))
    .slice(0, 3)
    .map((element) => element.cloneNode(false).outerHTML.slice(0, 120));
  const viewport = document.querySelector('meta[name="viewport"]') ? '' : ' Falta <meta name="viewport">.';
  return `desborde horizontal: ${found} px en una pantalla de ${width} px.${viewport} ${culprits.join(' ')}`.trim();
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
  const overflow = await page.evaluate(measureOverflow, width);
  if (overflow) problems.add(overflow);
  await page.screenshot({ path: shot, fullPage: true });
  const { violations } = await new AxeBuilder({ page }).analyze();
  for (const { id, impact, help, nodes } of violations) {
    if (!['serious', 'critical'].includes(impact)) continue;
    const targets = nodes.slice(0, 3).map((node) => node.target.join(' ')).join(', ');
    problems.add(`accesibilidad ${id} (${impact}): ${help}. ${nodes.length} elementos: ${targets}`);
  }
  // Una redirección se muestra: si /panel lleva a la entrada, lo comprobado es la entrada.
  const landed = page.url() === url ? '' : ` → ${page.url()}`;
  await context.close();
  return { landed, problems: [...problems] };
}

const [playwright, axe] = [await load('playwright'), await load('@axe-core/playwright')];
const missing = [!playwright && 'playwright', !axe && '@axe-core/playwright'].filter(Boolean);
if (missing.length > 0) {
  stop(
    `Falta ${missing.join(' y ')} en este proyecto. Para instalarlo:`,
    `  npm install --save-dev ${missing.join(' ')}`,
    '  npx playwright install chromium',
  );
}
if (ROUTES.length === 0) stop('ROUTES está vacío: declara al menos una ruta en .project-os/web-check.mjs.');

let browser;
try {
  browser = await playwright.chromium.launch();
} catch (error) {
  if (!error.message.includes('playwright install')) throw error;
  stop('Falta el navegador de Playwright. Para instalarlo:', '  npx playwright install chromium');
}

// La carpeta se ignora a sí misma: una captura puede mostrar datos y no debe llegar al repositorio.
await mkdir(SHOTS, { recursive: true });
await writeFile(path.join(SHOTS, '.gitignore'), '*\n');

let failed = 0;
for (const route of ROUTES) {
  const name = encodeURIComponent(route.replace(/^\//, ''));
  for (const width of WIDTHS) {
    const shot = path.join(SHOTS, `${name ? `${width}-${name}` : width}.png`);
    let result;
    try {
      result = await inspect(browser, axe.AxeBuilder, new URL(route, BASE_URL).href, width, shot);
    } catch (error) {
      await browser.close();
      stop(
        `No se pudo comprobar ${route} en ${BASE_URL}: ${error.message.split('\n')[0]}`,
        'Arranca la web y pasa su dirección: node .project-os/web-check.mjs http://localhost:3000',
      );
    }
    const { landed, problems } = result;
    if (problems.length > 0) failed += 1;
    console.log(`${problems.length > 0 ? 'FALLA' : 'PASA '} ${route}${landed} · ${width} px`);
    for (const problem of problems) console.log(`  - ${problem}`);
  }
}
await browser.close();
console.log(`Capturas en ${SHOTS}`);
console.log(failed > 0 ? `${failed} de ${ROUTES.length * WIDTHS.length} con fallos` : 'Sin fallos');
process.exitCode = failed > 0 ? 1 : 0;
