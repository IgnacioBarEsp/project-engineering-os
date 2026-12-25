## Why

El control de cierre acepta cualquier texto como evidencia. Un cambio de pagos sin código, declarado como documentación y con evidencia «x», da `PASS 17, FAIL 0`. De 37 validaciones, 33 no tienen quien las ejecute. La entrada pide 16 campos y falla sin GitHub.

Refs [#231](https://github.com/IgnacioBarEsp/project-engineering-os/issues/231), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «que sean útiles y que no estorben»
- P2: que un cambio sin trabajo real no se pueda cerrar
- P3: que lo ya creado con 1.0.0 siga sirviendo y lo ya archivado no estorbe

## Alcance

- `src/readiness.mjs`, `src/cli.mjs`, `src/index.mjs`, `src/debt/gates.mjs`, `src/debt/handoff.mjs`
- `src/superseded-seeds.mjs`, `src/commands.mjs`, `src/git-upgrade-pr.mjs`
- `blueprint/core/**`, `blueprint/schema/**`, `blueprint/manifest.json`, `.project-os/readiness-policy.json`
- `test/**`, `docs/**`, `.github/**`, `AGENTS.md`, `CONTRIBUTING.md`, `CHANGELOG.md`

## What Changes

- La entrada pide cuatro datos (pedido, alcance, criterios y qué no) y los lee de un issue o de `proposal.md`.
- El cierre lo decide `project-os gate --cambio <id> --run`, más OpenSpec estricto, tareas, claves escritas y deuda registrada. En la rama principal compara desde antes del cambio, y siempre dice contra qué.
- **BREAKING:** `readiness.json`, `TLDR.md`, `brownfield-baseline.md` y el assessment vacío dejan de pedirse y de contar.
- La plantilla de PR sembrada pierde las casillas que nadie comprueba, y `skills.json`, una skill que nada usaba.
- `upgrade` renueva las dos semillas de 1.0.0 que los pedían si nadie las editó; si no, dice qué líneas quitar.

## Criterios

- El cambio inventado falla y un cambio normal se cierra con proposal, specs y tasks.
- Un repositorio sin remoto propone; los issues con los 16 campos siguen sirviendo.
- Un proyecto 1.0.0 actualizado no gana ningún FAIL y se puede revertir.

## Qué no

- Cambiar el contrato de `project-os gate`, los hooks o el workflow sembrado.
- Tocar los cambios archivados o el registro de deuda.
