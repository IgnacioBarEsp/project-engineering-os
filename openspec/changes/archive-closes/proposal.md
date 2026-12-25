# Archivar un cambio es cerrarlo de verdad (#271)

## Why

En un proyecto sembrado, el agente archivó en `main` un cambio con dos pruebas rotas y tareas sin marcar, y después la
compuerta, `status` y `project-os:check` dijeron que todo estaba bien. Las skills de OpenSpec, además, mueven la carpeta a mano.

## What Changes

- `openspec.mjs archive <id>` corre el cierre y solo archiva si pasa. Escribe el propósito de cada capability nueva.
- Las skills y los comandos de archivar enseñan esa orden en vez de mover la carpeta.
- La compuerta falla si un cambio se archivó sin pasar por ahí.

## Pedido

- P1: «Sigo olvidando especificaciones que le di, o se mete lo que quiere»
- P2: «Que sean útiles y que no estorben»

## Alcance

- `blueprint/core/project-constructor/openspec.mjs`
- `blueprint/core/AGENTS.md`, `blueprint/core/docs/engineering/SDD_WORKFLOW.md`
- `blueprint/core/github/PULL_REQUEST_TEMPLATE.md`
- `blueprint/core/openspec/**`
- `src/opsx-check.mjs`, `src/opsx-adapt.mjs`, `src/superseded-seeds.mjs`, `src/adoption.mjs`
- `src/readiness.mjs`, `src/spec-purpose.mjs`, `src/gate.mjs`
- `test/**`
- `docs/CLI_GUIDE.md`, `docs/SPEC_PURPOSE.md`, `CHANGELOG.md`

## Criterios

- Archivar es un solo comando que hace el cierre dentro. Si algo falla, no archiva, no cambia ningún archivo y dice qué corregir.
- Vale por cualquier camino que la guía o los comandos de OpenSpec sembrados le den al agente.
- Una capability nueva queda archivada con su propósito escrito, sin un segundo arreglo a mano.
- El camino completo, siguiendo solo la guía sembrada, termina con `project-os:check` en verde y sin avisos sin explicar.

## Qué no

- Cambiar OpenSpec ni su versión.
- Correr la suite dos veces en el mismo cierre, ni en cada commit.
