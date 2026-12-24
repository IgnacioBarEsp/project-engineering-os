## Why

Nada compara lo que un agente escribe con lo que se le pidió. En `main`, 200 líneas inventadas entran sin aviso, y un cambio con un pedido olvidado y una prueba inexistente se puede cerrar. Un agente que trabaja en bucle tampoco tiene una señal externa de «terminado».

Refs [#241](https://github.com/IgnacioBarEsp/project-engineering-os/issues/241), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «se mete lo que quiere»
- P2: «sigo olvidando especificaciones que le di»
- P3: que no estorbe en cambios pequeños y nunca apruebe sin haber comparado
- P4: que sirva como señal de fin de un bucle, sin que el agente pueda aflojar las pruebas para llegar

## Alcance

- `src/gate.mjs`, `src/gate-git.mjs`, `src/cli.mjs`
- `blueprint/manifest.json`, `blueprint/core/project-os/gate.json`, `blueprint/core/openspec/config.yaml`
- `test/gate.test.mjs`

## Capabilities

### New Capabilities

- `change-gate`: qué deja pasar la compuerta, cuándo se puede cerrar un cambio y qué no puede ver.

## Impact

Nada la invoca todavía: hooks, pre-commit y CI llegan con #233. Los proyectos existentes reciben `gate.json` con `upgrade`, pero no las reglas nuevas de `openspec/config.yaml`, porque ese archivo es suyo. Sin dependencias nuevas.
