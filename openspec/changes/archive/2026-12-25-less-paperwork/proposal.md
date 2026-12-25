## Why

Medido el 25 de diciembre de 2026 con un agente y una web pequeña: 195 líneas de papeleo contra 59 de código. Un teléfono opcional costó 83 líneas en 7 archivos, porque la guía manda abrir un cambio si algo «toca datos», aunque la compuerta lo deja pasar. `tasks.md` es obligatorio al cerrar y no comprueba nada si falta. `status` calla `## Qué no` y lo último que se terminó.

Refs [#272](https://github.com/IgnacioBarEsp/project-engineering-os/issues/272), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido
- P1: «Sigo olvidando especificaciones que le di, o se mete lo que quiere»
- P2: «Que sean útiles y que no estorben»

## Alcance
- `blueprint/core/AGENTS.md`, `blueprint/core/docs/engineering/SDD_WORKFLOW.md`, `blueprint/core/DECISIONES.md`
- `blueprint/core/project-constructor/status-text.mjs`, `blueprint/core/project-constructor/project-os.mjs`, `blueprint/core/openspec/config.yaml`, `blueprint/core/openspec/ownership.json`
- `src/status.mjs`, `src/gate.mjs`, `src/readiness.mjs`, `src/cli.mjs`
- `test/status.test.mjs`, `test/hooks.test.mjs`, `test/gate/branches.test.mjs`, `test/gate/closure.test.mjs`, `test/readiness/close.test.mjs`, `test/readiness/compared-with.test.mjs`, `test/readiness/openspec.test.mjs`, `test/instructions.test.mjs`
- `docs/CLI_GUIDE.md`, `CHANGELOG.md`

Se suman al alcance del issue el texto de `status`, que vive en el blueprint, la ayuda de la CLI y la configuración sembrada de OpenSpec: pedían `design.md` con la regla vieja.

## What Changes
- La guía define el riesgo una vez: lo que no se arregla devolviendo el código. Sin riesgo y hasta 80 líneas se hace directamente. Con riesgo, cambio, `design.md` y revisión limpia.
- El cierre ya no exige `tasks.md`; si existe, frena una tarea sin marcar en cualquier forma, y también un texto sin casillas que entienda. Y no dice que un cambio «no necesita» `design.md`: dice que no lo exige por los nombres de los archivos.
- `status` suma «Qué no» y lo último terminado. Si no cabe, cede primero lo terminado, que sale entero antes de tocar un pedido o una regla; después alcance, «Qué no», lo que falta y los pendientes; al final, los pedidos y las reglas.
- Un pendiente menor es una línea en `## Pendientes` de `DECISIONES.md`. `/goal` baja a una línea corta.
- El aviso de `main` sin remoto sale solo si no hay nada que revisar o se pide cerrar, y dice qué opción usar.

## Criterios
- El teléfono opcional: 0 líneas de cambio por la vía directa, y con cambio 40 como máximo en 3 archivos.
- `AGENTS.md` y `SDD_WORKFLOW.md` pesan menos que antes, y `src/` crece 40 líneas como máximo.
- Lo que la compuerta y el cierre frenaban por zona sensible, «No tocar», pruebas y pedidos sigue frenando.

## Qué no
- Quitar la revisión en contexto limpio de los cambios con riesgo, ni cambiar qué nombres son sensibles.
- Comandos, opciones o archivos sembrados nuevos, ni tocar `debt capture`.
