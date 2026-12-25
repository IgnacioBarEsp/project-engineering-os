## Why

`bootstrap` imprime 5995 líneas (214 KB) y `upgrade --apply` desde 1.0.0, 5320 (229 KB): el diff de cada archivo, lockfile incluido. Un agente gasta en eso decenas de miles de tokens, y lo que importa queda enterrado al final.

Refs [#257](https://github.com/IgnacioBarEsp/project-engineering-os/issues/257), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026. No aprobó por separado el texto de esta spec.

## Pedido

- P1: «Que sean útiles y que no estorben»
- P2: «tú ya sabes qué skills sirven para ahorrar tokens, uso, etcétera»

## Alcance

- `src/cli.mjs`, `src/adoption.mjs`, `test/**`
- `src/readiness.mjs` y `src/doctor.mjs`: no estaban en el issue. El cierre lee los nombres de `sync --check`, y `doctor` manda a ese comando «para obtener el diff».
- `src/superseded-seeds.mjs`: da nombre al aviso de que faltan los comandos de OpenSpec.
- `docs/CLI_GUIDE.md`, `docs/EXISTING_PROJECTS.md`, `docs/COMPATIBILITY.md`, `docs/RECOVERY.md`, `CHANGELOG.md`

## What Changes

- Cada archivo sale con su nombre, agrupado por carpeta. Lo que se borra y lo que choca, con la ruta entera.
- `sync --check` y `upgrade --check` dicen cómo recuperar un archivo de PEOS que alguien editó.
- Al aplicar dicen cómo deshacer y qué falta, en orden; en `--check` y `--dry-run`, cómo aplicarlo.
- `upgrade --check` avisa que `--apply` también pone al día los comandos de OpenSpec, que no están en el plan.
- Tras un corte dicen qué comando se cortó, qué alcanzó a hacer y cómo salir, también si ya editaste algo encima.
- `--diff` suma el contenido. Con `--adopt` también muestra entero el bloque de `AGENTS.md`, que antes solo salía en `--dry-run`.

## Criterios

- `bootstrap`, `sync` y `upgrade` desde 1.0.0 imprimen menos de 4 KB en un proyecto limpio y menos de 5 KB en los demás, con `--check` o aplicando.
- Todo lo que se crea, cambia, borra, choca o conserva sale con su nombre, sin recortar.
- `--diff` muestra el contenido de hoy, y la salida corta lo dice mientras no se haya escrito. `--json` y los códigos de salida no cambian.
- Seguir al pie de la letra lo que dice la salida funciona, también tras un corte con ediciones encima.

## Qué no

- Cambiar qué archivos se escriben, la transacción o los mensajes de error.
- Acortar `doctor`, `opsx-adapt` o `rollback`.
- Mostrar con `--adopt --diff` los archivos que PEOS crea: son suyos y pasan de 200 KB.
