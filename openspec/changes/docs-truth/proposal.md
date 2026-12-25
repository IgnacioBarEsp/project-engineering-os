## Why

Los documentos describen una versión anterior y quien los sigue tal cual se atasca: la guía ofrece un instalador viejo, los prompts terminan en `PLAN_CONFLICT` en un proyecto con contenido, verificar la ruta registrada la cambia y muchos comandos dan `command not found`.

Refs [#270](https://github.com/IgnacioBarEsp/project-engineering-os/issues/270), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `README.md`, `docs/**/*.md`, `docs/prompts/**`, `CHANGELOG.md`
- `blueprint/core/docs/engineering/**`
- `scripts/check-docs.mjs`, `scripts/public-guidance.mjs`, `test/**`

## Criterios

- Cada comando que un documento manda ejecutar existe y, en una carpeta de prueba, hace lo que dice.
- Las dos copias de cada prompt dicen lo mismo.
- Un control falla si un documento vuelve a mandar `project-os …` a secas.

## What Changes

- Los prompts preparan un proyecto con contenido con `bootstrap --adopt` y verifican la ruta con las dos banderas.
- La versión que se copia la da `npm view`, no un número escrito. El estado de las entregas vive en `docs/PROJECT_STATUS.md`.
- Dentro de un proyecto con PEOS los comandos usan `node .project-constructor/project-os.mjs`, que sirve con las herramientas en la raíz o aparte. `check:docs` rechaza `project-os …`, a secas o con `npx`, en los bloques de todos los documentos, salvo `openspec/`.

## Qué no

- Borrar o unir documentos: lo decide quien mantiene el proyecto.
- El `1.1.0` de `docs/CLI_GUIDE.md` y `docs/EXISTING_PROJECTS.md`: se resuelve al publicar (#236).
- Documentos del Companion, de deuda y presentaciones.
