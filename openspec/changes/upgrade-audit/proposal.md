## Why

Un proyecto creado con la 1.0.0 da en `npm audit` 1 aviso alto y 2 críticos; uno creado con `main`, 0. `upgrade --apply` ni los quita ni los nombra. La causa son dos cosas que solo reciben los proyectos nuevos:

- `cross-spawn`: OpenSpec 1.6.0 pide exactamente la 7.0.6. Solo cambia con `overrides`, y el `package.json` de la 1.0.0 no lo trae.
- `zod`: OpenSpec acepta la corregida, pero el lock de la 1.0.0 quedó en la 4.4.3 y `npm ci` instala lo que dice el lock.

Refs [#276](https://github.com/IgnacioBarEsp/project-engineering-os/issues/276), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `src/commands.mjs`, `src/safe-openspec.mjs`, `src/plan.mjs`, `src/adoption.mjs`, `src/cli.mjs`
- `blueprint/core/project-constructor/toolchain.mjs`
- `test/**`, `scripts/e2e/acceptance.mjs`
- `docs/COMPATIBILITY.md`, `docs/ISOLATED_TOOLCHAIN.md`, `CHANGELOG.md`

## What Changes

- `upgrade` deja en `package.json` y en `package-lock.json` las versiones de `cross-spawn` y `zod` que recibe un proyecto nuevo, dentro de la misma transacción. Las instala el `npm ci` que ya pedía: ninguna orden más.
- El `overrides` vale solo dentro de OpenSpec, y del lock cambian solo esas dos entradas. Si otro paquete instalado comparte la copia y su rango acepta la corregida, se corrige para los dos.
- Con las herramientas en su propia carpeta hace lo mismo ahí, y pide `npm ci` en esa carpeta.
- Lo que la persona fijó, en un `overrides` que alcanza a OpenSpec, como dependencia suya o en un workspace, no cambia: OpenSpec recibe su propia copia si se puede, y la salida nombra lo que queda y da el comando que lo quita sin dejar a npm en conflicto.
- Con pnpm, yarn o bun PEOS no edita su configuración: si OpenSpec tiene instalada una versión con avisos, la salida dice qué agregar y dónde lo lee la versión de pnpm instalada.
- Un `package-lock.json` con entradas que npm no entiende cuenta como ilegible: `upgrade` se detiene sin escribir, dice que lo recuperes o lo borres y da el comando que lo rehace.

## Criterios

- Tras `upgrade --apply` y seguir solo lo que imprime, un proyecto de 1.0.0 queda sin avisos que un proyecto nuevo no tenga, con las herramientas en la raíz y en carpeta aparte.
- Las versiones que la persona fijó no cambian, y la salida lo dice.
- `rollback` devuelve cada byte y un corte se puede reanudar.

## Qué no

- Ejecutar `npm audit` ni `npm audit fix`, consultar un servicio de avisos o tocar otras dependencias.
- Repetir el aviso sobre la versión de la persona cuando OpenSpec ya quedó corregido: si `upgrade` se corta después de escribir el lock, o se repite, no vuelve a salir.
- Dar otro texto para bun 1.3, que ignora un `resolutions` anidado. Queda en `docs/COMPATIBILITY.md`.
- Cambiar cuándo se detiene `upgrade` si falta una herramienta (#263) ni el texto de las demás órdenes (#283).
