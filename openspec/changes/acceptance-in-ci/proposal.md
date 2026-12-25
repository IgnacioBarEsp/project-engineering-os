## Why

409 pruebas pasaban y el producto no cumplía su promesa. La prueba de aceptación que lo mostró era un guion temporal: nada avisaría si el paquete dejara de cumplirla.

Al pasarla a limpio falló un punto. `upgrade --check` daba `DRIFT` después de cualquier `npm install`, y `upgrade` reordenaba `package.json` y el lock enteros.

Refs [#236](https://github.com/IgnacioBarEsp/project-engineering-os/issues/236), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «14 de 14 en Windows y Linux», con la prueba en el repositorio y en la CI, contra el paquete empaquetado
- P2: «`upgrade` de 1.0.0 a 1.1.0 en un proyecto con cambios propios»
- P3: «`upgrade --check` no da `DRIFT` solo por haber ejecutado `npm install`»

## Alcance

- `scripts/e2e/acceptance.mjs`, `package.json`, `.github/workflows/ci.yml`
- `scripts/check-workflows.mjs`, `scripts/release-workflow-policy.mjs`, `test/supply-chain.test.mjs`
- `src/commands.mjs`, `src/json.mjs`, `src/profile.mjs`, `test/constructor.integration.test.mjs`
- `CHANGELOG.md`, `CONTRIBUTING.md`

## What Changes

- `npm run acceptance` empaqueta el repositorio, lo instala como lo haría un proyecto y comprueba los 14 puntos, más la actualización desde la 1.0.0 publicada. Un trabajo propio lo corre en Windows y Linux, y `CI / required` lo exige.
- La 1.0.0 se descarga de npm: no puede cambiar, la CI ya depende del registro y una copia aquí serían 350 KB que nadie revisa.
- `upgrade` cambia en `package.json` y en el lock solo su propia versión. Si ya es la que toca, no los cambia.

## Criterios

- Los 14 puntos pasan en Windows y Linux con el paquete empaquetado, y cada uno falla si se rompe PEOS a propósito.
- Un proyecto creado con la 1.0.0 de npm y con cambios de su dueño los conserva al actualizar, `doctor` no da FAIL, `sync --check` queda en orden y `rollback` lo devuelve byte a byte.
- Después de un `npm install` real, `sync --check` y `upgrade --check` terminan con 0.

## Qué no

- La comparación con agentes en frío y el proyecto web real, que también pide #236.
- Subir la versión o publicar en npm.
- La app Companion.

## Impact

Sin dependencias nuevas. Cuatro trabajos de CI en paralelo; los que ya existían no se alargan. La 1.0.0 no admite Node 26: ahí corren solo los 14 puntos. Un aviso de seguridad alto en una dependencia de PEOS pone la prueba en rojo, aunque `check:audit` lo haya aceptado como excepción.
