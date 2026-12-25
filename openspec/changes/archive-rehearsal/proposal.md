## Why

El control de cierre aprueba un cambio que OpenSpec se niega a archivar. Pasó en [#257](https://github.com/IgnacioBarEsp/project-engineering-os/issues/257): PASS 8, FAIL 0, y después «current spec contains scenario(s) not present in the modified block». El cambio había puesto `(P1)` en el título de cuatro escenarios ya publicados, y OpenSpec los reconoce por el título.

`openspec validate --strict` no compara con lo publicado; `openspec archive` sí. El mensaje de OpenSpec no dice la causa y la guía que PEOS siembra no lo avisa.

Refs [#260](https://github.com/IgnacioBarEsp/project-engineering-os/issues/260), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `src/readiness.mjs`, `test/readiness.test.mjs`
- `blueprint/core/docs/engineering/SDD_WORKFLOW.md`, `blueprint/core/openspec/config.yaml`, `docs/CLI_GUIDE.md`, `CHANGELOG.md`

## What Changes

- Al cerrar, después de `validate --strict`, el OpenSpec fijado calcula el archivo sin escribirlo. Si lo rechaza, el cierre falla antes de correr las pruebas.
- Cuando la causa es un título cambiado, dice qué hacer.
- La regla que lee el agente (`openspec/config.yaml` sembrado) pide el pedido solo en los escenarios nuevos.
- Si la causa puede ser que alguien ya sincronizó las specs, avisa y no falla.

## Qué no

- Reimplementar las comprobaciones de OpenSpec.
- Revisar esto antes de proponer: ahí OpenSpec puede no estar instalado.
- Cambiar cómo se reparten los pedidos entre escenarios.

## Impact

Usa `applySpecs` de OpenSpec 1.6.0 con `dryRun`. No es una API pública: al cambiar la versión fijada, la prueba con el OpenSpec real avisa si dejó de servir. Añade unos 0,2 s al cierre. Sin dependencias nuevas.
