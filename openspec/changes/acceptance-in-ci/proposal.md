## Why

409 pruebas pasaban y el producto no cumplía su promesa. La prueba de aceptación que lo mostró era un guion temporal: nada avisaría si el paquete dejara de cumplirla.

Refs [#236](https://github.com/IgnacioBarEsp/project-engineering-os/issues/236), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «14 de 14 en Windows y Linux», con la prueba en el repositorio y en la CI, contra el paquete empaquetado
- P2: «`upgrade` de 1.0.0 a 1.1.0 en un proyecto con cambios propios»
- P3: «`upgrade --check` no da `DRIFT` solo por haber ejecutado `npm install`»

## Alcance

- `scripts/e2e/acceptance.mjs`, `package.json`, `.github/workflows/ci.yml`
- `scripts/check-workflows.mjs`, `scripts/release-workflow-policy.mjs`, `scripts/release-lib.mjs`, `test/supply-chain.test.mjs`
- `CONTRIBUTING.md`

## What Changes

- `npm run acceptance` empaqueta el repositorio, lo instala como lo haría un proyecto y comprueba los 14 puntos, más la actualización desde la 1.0.0 publicada. Un trabajo propio lo corre en Windows y Linux, y `CI / required` lo exige.
- La 1.0.0 se descarga de npm: no puede cambiar, la CI ya depende del registro y una copia aquí serían 350 KB que nadie revisa.
- Lo empaquetado lleva una versión más que el repositorio: `upgrade` siempre sube desde la 1.0.0.
- La prueba mira códigos de salida, códigos de hallazgo y archivos. La redacción de un mensaje puede cambiar sin romperla.

## Criterios

- Los 14 puntos pasan en Windows y Linux con el paquete empaquetado, y cada uno falla si se rompe PEOS a propósito.
- Un proyecto creado con la 1.0.0 de npm y con cambios de su dueño los conserva al actualizar, `doctor` no da FAIL, `sync --check` queda en orden y `rollback` lo devuelve byte a byte.
- Después de un `npm install` real, `sync --check` y `upgrade --check` terminan con 0.

## Qué no

- La comparación con agentes en frío y el proyecto web real, que también pide #236.
- Que `upgrade` lleve correcciones de dependencias, que también pide #236: va en [#276](https://github.com/IgnacioBarEsp/project-engineering-os/issues/276). Hoy solo cambia la versión de PEOS, y así lo exige la prueba.
- Subir la versión o publicar en npm.
- La app Companion.

## Impact

Sin dependencias nuevas. Cuatro trabajos de CI en paralelo; los que ya existían no se alargan. La 1.0.0 no admite Node 26: ahí corren solo los 14 puntos. Las vulnerabilidades de lo que recibe un proyecto las sigue revisando `check:audit`, que sabe de excepciones.
