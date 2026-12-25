## Why

Reproducido en `main` (07f07ad): con una prueba rota en `site/`, `gate --base main --cierre --run` sale con 0 y dice «Este proyecto no tiene pruebas automáticas». Con ``- No tocar: `src/legado/**` `` y esa carpeta modificada, el commit y la CI salen con 0. Una línea en `paymentCardStyle.ts` exige abrir un cambio, y `gate.json` solo permite sumar rutas.

Refs [#264](https://github.com/IgnacioBarEsp/project-engineering-os/issues/264), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido
- P1: «Sigo olvidando especificaciones que le di, o se mete lo que quiere»
- P2: «Que sean útiles y que no estorben»

## Alcance
- `src/gate.mjs`, `src/gate-git.mjs`, `src/readiness.mjs`, `src/cli.mjs`
- `test/gate.test.mjs`, `test/readiness.test.mjs`, `test/hooks.test.mjs`
- `blueprint/core/project-os/gate.json`, `blueprint/core/github/workflows/project-os-gate.yml`, `blueprint/core/docs/engineering/SDD_WORKFLOW.md`
- `docs/CLI_GUIDE.md`, `CHANGELOG.md`
- No tocar: `src/commands.mjs`, `src/adoption.mjs`, `src/doctor.mjs`, `.github/workflows/ci.yml`

## What Changes
- `--run` corre también el `test` de cada subcarpeta con `package.json` donde algo cambió o donde vive una prueba citada, salvo que el de la raíz ya la nombre. Si esa prueba no tiene quién la corra, falla y da la línea que falta. La CI sembrada instala cada subcarpeta con su propio lock.
- Lo que prohíbe un cambio abierto rige para todo trabajo desde que está escrito, con commit o sin él, y también al cerrar. Si la persona acepta, la línea se queda y esa ruta se suma al alcance: sale un aviso con lo que decía.
- `gate.json` acepta `noSensible`: archivos, o carpetas de dos niveles o más. Se lee de la rama principal, y quitar protección lo ve la persona, como una prueba borrada.
- `.prettierignore` deja de contar como código. `src/cli.mjs` se suma al alcance del issue: su ayuda quedaría mintiendo.

## Criterios
- Los tres casos de arriba fallan o tienen salida, y ninguno niega pruebas que existen en lo que cambió.
- Un ajuste de una línea sigue pasando sin trámite, y la compuerta sin `--run` tarda menos de 3 s con 1000 archivos.

## Qué no
- Adivinar por contenido si un archivo es sensible, ni cambiar cómo se lee `## Alcance`.
- Correr las pruebas de subcarpetas que el cambio no toca ni cita, ni su `lint`, tipos o build.
