## Why

PEOS se ejecuta también sobre proyectos que escribió otra persona. Lo que esos proyectos traen no puede decidir de dónde salen los programas del sistema que usa PEOS, ni dónde escribe o borra.

Parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «Ningún comando de PEOS debe ejecutar un `git`, `gh`, `npm` o `node` que esté en la carpeta actual o en la del proyecto»
- P2: «Un registro de operación que viene con el repositorio no puede hacer que PEOS escriba ni borre dentro de `.git/`, fuera del proyecto o a través de un enlace»
- P3: «`sync` no puede borrar un archivo que PEOS nunca sembró»

## Alcance

- `blueprint/core/project-constructor/toolchain.mjs`, `blueprint/core/project-constructor/run.mjs`, `blueprint/core/project-constructor/openspec.mjs`
- `src/gate-git.mjs`
- `src/paths.mjs`, `src/transaction.mjs`, `src/opsx-check.mjs`
- `src/plan.mjs`, `src/retired-targets.mjs`, `src/preflight.mjs`
- `src/opsx-adapt.mjs`, `src/doctor.mjs`, `src/hooks.mjs`, `src/cli.mjs`, `src/gate.mjs`
- `test/**`, `CHANGELOG.md`, `docs/INSTALL_HARDENING.md`, `docs/RECOVERY.md`

## What Changes

- Todo programa que lanza PEOS, el CLI o los scripts que deja en el proyecto, se busca solo en las carpetas del sistema: no en la actual, ni en `node_modules/.bin`, ni en una entrada relativa del `PATH`. Lo que ese programa lance hereda la misma regla.
- Un registro de operación que nombra `.git`, una ruta de fuera o un enlace que lleva a cualquiera de las dos no se usa: ninguna orden lo reanuda ni aconseja revertirlo, y el mensaje dice qué carpeta mover.
- `sync` borra solo rutas que alguna versión de PEOS sembró. Las demás se conservan y salen de su registro.

## Criterios

- Con programas del mismo nombre en la carpeta, cada orden contesta lo mismo que sin ellos y ninguno corre, en Node 22, 24 y 26.
- Con un registro así, ninguna orden cambia nada dentro de `.git` ni fuera del proyecto. Un corte de verdad se recupera igual que antes, también si el proyecto tiene enlaces a sus propias carpetas.
- Lo que versiones anteriores sembraron y esta retiró se sigue borrando si nadie lo editó.

## Qué no

- Cambiar los scripts de `package.json`: los corre npm antes que PEOS, y quien puede agregar un programa al proyecto también puede cambiarlos.
- El OpenSpec del proyecto: `readiness-check`, `opsx-adapt` y el archivado corren el que está fijado en su `node_modules`, y solo miran su nombre y su versión. Instalar lo que trae un proyecto ya es confiar en él.
- El hook de sesión abierto desde `cmd`: lo arranca el agente, antes que PEOS. La guía de instalación dice cómo protegerlo.
- Vigilar carpetas del proyecto que la persona agregó al `PATH` con su ruta completa.
- Cambiar el formato de los registros ni de `state.json`.
