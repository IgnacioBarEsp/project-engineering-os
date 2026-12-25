## Why

`upgrade --apply --open-pr` desde la 1.0.0 publicada falla siempre con `UPGRADE_PR_SCOPE_VIOLATION: .githooks/`: `git status` agrupa las carpetas nuevas y el control compara nombres de archivo. Además cambia de rama, escribe y hace commit en la carpeta de la persona: si se detiene, la deja en otra rama, y deshacerlo desde ahí puede borrar ramas o commits suyos.

Refs [#269](https://github.com/IgnacioBarEsp/project-engineering-os/issues/269), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). Se arregla en vez de retirarla: es una opción publicada, y sin la lógica de deshacer queda más corta. El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `src/git-upgrade-pr.mjs`, `src/commands.mjs`, `src/opsx-adapt.mjs`, `src/superseded-seeds.mjs`, `src/cli.mjs`
- `test/git-upgrade-pr.test.mjs`, `test/open-pr/**`
- `docs/RECOVERY.md`, `CHANGELOG.md`

## What Changes

- El PR se prepara en una copia temporal (`git worktree`) que parte de la rama principal de GitHub. La carpeta de la persona no se toca: ya no hace falta que esté limpia ni con todo subido, y no hay nada que deshacer.
- La copia se borra al terminar, falle o no, sin entrar en carpetas enlazadas.
- Si la rama de la actualización ya está en GitHub, sigue desde ella cuando el contenido es el que escribió esta orden; si no, se detiene, nombra los commits y no la toca.
- La compuerta del proyecto revisa el commit antes de publicarlo. Los hooks del proyecto también corren.
- Con pnpm, yarn, bun, herramientas aparte o archivos de PEOS ignorados por Git, se detiene antes de publicar y da una sola orden para hacerlo a mano, que tampoco puede publicar nada ajeno.

## Criterios

- Desde la 1.0.0 publicada, el PR contiene los archivos del plan y ninguno más.
- Pase lo que pase, la carpeta queda igual: estado, HEAD, ramas, índice y cada archivo, también los ignorados.
- Lo que dice al detenerse es cierto, y repetir el comando termina.

## Qué no

- Publicar en npm, fusionar el PR o forzar una rama.
- Instalar herramientas o ejecutar un gestor de paquetes por la persona.
- Borrar la copia si el proceso se cierra a la fuerza: `docs/RECOVERY.md` dice cómo.
