## Why

En el entorno cerrado de Codex en Windows (`windows.sandbox = "unelevated"`), Node no puede abrir las tuberías con los programas que lanza y da EPERM antes de lanzarlos (openai/codex#57122 y libuv/libuv#5464, abiertos). Medido dentro: `gate` sale con 2, `doctor` pasa de 1 a 5 FAIL y `sync --check` termina con `reading 'trim'`. En el proyecto, `gate --staged` deja pasar con un aviso 200 líneas que nadie pidió. El agente lee un proyecto roto donde no lo hay, o uno sano donde falta revisar.

Refs [#254](https://github.com/IgnacioBarEsp/project-engineering-os/issues/254), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: que PEOS dé dentro del entorno cerrado el mismo resultado que fuera
- P2: que un bloqueo real no se oculte ni se repita una orden que ya empezó
- P3: que sin poder correr las pruebas nunca apruebe, y pida permiso en vez de tocar el código

## Alcance

- `blueprint/core/project-constructor/run.mjs`, `blueprint/core/project-constructor/project-os.mjs`, `blueprint/manifest.json`
- `src/gate-git.mjs`, `src/gate.mjs`
- `src/doctor.mjs`, `src/preflight.mjs`, `src/readiness.mjs`, `src/git-upgrade-pr.mjs`, `src/onboarding.mjs`
- `src/tracker/model.mjs`, `src/debt/github.mjs`

## Capabilities

### New Capabilities

- `closed-sandbox`: cómo lanza PEOS otros programas cuando el entorno no permite tuberías.

## Impact

Fuera del entorno cerrado cada programa se lanza una vez, como hoy. Sin dependencias nuevas. Los proyectos reciben un archivo más, `.project-constructor/run.mjs`, con `upgrade`. `openspec.mjs` no cambia: hereda la salida y ya funciona dentro.
