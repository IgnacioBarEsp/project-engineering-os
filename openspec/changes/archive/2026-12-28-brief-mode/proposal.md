## Why

Casi todos dejan un pedido corriendo y leen solo el final. Lo que el agente cuenta en medio, y lo que un control imprime cuando todo está bien, casi nadie lo lee y se paga. En un proyecto recién creado, `doctor` decía 176 líneas sin ningún fallo.

Refs [#295](https://github.com/IgnacioBarEsp/project-engineering-os/issues/295), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El pedido, sus criterios y lo que no se hará salen de ese issue.

## Pedido
- P1: el modo telegráfico viene puesto en todo proyecto, sin instalar ni activar nada.
- P2: está siempre activo, con cualquier agente y también en sus subagentes.
- P3: solo se quita cuando la persona lo dice directamente.
- P4: gasta los menos tokens posibles sin bajar la calidad del trabajo.

## Alcance
- `blueprint/core/AGENTS.md`, `CHANGELOG.md`, `docs/CLI_GUIDE.md`, `docs/COMPATIBILITY.md`, `openspec/changes/brief-mode/`
- `src/cli.mjs`, `src/constants.mjs`, `src/debt/report.mjs`, `src/harness.mjs`, `src/hooks.mjs`, `src/profile.mjs`, `src/readiness.mjs`, `src/report.mjs`
- `scripts/harness-contract.mjs`, `test/`
- No tocar: `apps/companion/`
- No tocar: `.project-os/`

## What Changes
- `AGENTS.md` abre con «Cómo hablas»: cuatro líneas, 449 bytes. Para hacerles sitio se acortan otras de la guía, sin quitar ninguna obligación.
- La guía pide evidencia de perfiles solo si el proyecto activó alguno. Los dos del núcleo los comprueba PEOS.
- En verde, `sync`, `upgrade --check`, `opsx-check`, `debt check`, `readiness-check` y `hooks` dicen una línea. `doctor` dice una y los avisos que tenga.
- Un aviso o un fallo sale entero, como antes. `--json` y los códigos de salida no cambian: ahí queda el detalle.

## Criterios
- La regla pesa 450 bytes o menos y llega a cada agente soportado una sola vez, antes que cualquier otra sección. La guía sigue en 5120 bytes o menos.
- Cada control en verde dice una línea; con un aviso o un fallo, lo enseña entero.
- `src/` crece 40 líneas netas como máximo.

## Qué no
- Instalar un intermediario, un modelo o una skill para ahorrar tokens.
- Recortar pruebas, revisión, avisos, `status`, ni la línea de alcance de `gate`.
- Una opción nueva para ver el detalle: ya existe `--json`.
- Medir aquí con modelos: la prueba en frío se hace aparte y decide si esto entra.
