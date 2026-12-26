## Why

Unos veinte mensajes de PEOS mandan ejecutar `project-os …` a secas. Fuera de los scripts de npm esa orden no existe: la terminal responde `command not found`. Entre ellos está el que dice cómo deshacer una actualización. Con `npx` es peor: ese nombre está libre en npm y lo puede registrar cualquiera. Además, algunas órdenes no se podían ejecutar aunque el comando existiera: `debt handoff` sin su `--plan`, o `rollback --transaction …` sin decir de qué programa.

Refs [#283](https://github.com/IgnacioBarEsp/project-engineering-os/issues/283), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `src/**`, `bin/**`, `blueprint/core/project-constructor/**`
- `test/**`
- `CHANGELOG.md`

## What Changes

- Una sola función escribe las órdenes de PEOS. Si PEOS corre en la carpeta del proyecto y su lanzador arranca con esta misma versión, da `node .project-constructor/project-os.mjs …`; si no, `npx --yes create-project-engineering-os@<versión> …`.
- La usan todos los mensajes que mandan ejecutar un comando de PEOS: deshacer, reanudar, perfiles, deuda, `doctor`, `status`, `gate`, `hooks`, `opsx-check` y los errores.
- El texto y `--json` llevan la misma orden. `bootstrap` y `sync` también dan `rollback` en `--json`, como ya hacía `upgrade`.
- Lo que solo sabe la persona se escribe `<así>` y el mensaje dice qué poner.
- Lo que viene del proyecto se valida antes de entrar en una orden. Si no pasa, en su lugar queda `<así>` lo que falta.

## Criterios

- Toda orden impresa funciona pegada en la raíz del proyecto, con las herramientas en la raíz y en carpeta aparte.
- Si el proyecto está en otra carpeta, o el lanzador no existe o no arranca, la orden usa `npx --yes create-project-engineering-os@<versión>`.
- Una prueba falla si un mensaje vuelve a mandar `project-os …` a secas o con `npx`.

## Qué no

- Los scripts de `package.json`, donde `project-os` sí se encuentra, ni los textos de `--help`.
- La línea que va dentro de un hook de Git: ahí siempre es el lanzador del proyecto.
