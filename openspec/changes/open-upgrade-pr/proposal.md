## Why

`upgrade --apply --open-pr` desde la 1.0.0 publicada falla siempre con `UPGRADE_PR_SCOPE_VIOLATION: .githooks/`: `git status` agrupa las carpetas nuevas y el control compara nombres de archivo. Además, si se detiene por cualquier causa, deja a la persona en la rama nueva; con un conflicto dice «no se escribió ningún destino», y el siguiente commit cae en la rama equivocada.

Refs [#269](https://github.com/IgnacioBarEsp/project-engineering-os/issues/269), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). Se arregla en vez de retirarla: es una opción publicada y el arreglo es corto. El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `src/git-upgrade-pr.mjs`, `test/git-upgrade-pr.test.mjs`
- `docs/RECOVERY.md`, `CHANGELOG.md`

## What Changes

- Compara archivo por archivo, también en carpetas nuevas y con nombres que llevan tildes o espacios.
- Si se detiene, deshace lo escrito y vuelve a la rama de partida. No queda rama ni commit a medias, salvo la rama que ya se publicó: repetir el comando abre su PR.
- El mensaje dice la rama y el estado que Git confirma después de deshacer. Si no pudo deshacer, no borra lo que alguien editó y dice los dos comandos que faltan.
- Con commits que aún no están en la rama principal de GitHub se detiene antes de empezar, porque entrarían en el PR.
- El registro de `opsx-adapt`, que 1.0.0 no ignora, ya no queda a la vista de Git.

## Criterios

- Desde la 1.0.0 publicada, el PR contiene los archivos del plan y ninguno más.
- En cada punto de fallo quedan la misma rama, los mismos commits y los mismos archivos, y repetir el comando termina.
- Lo que dice al detenerse es cierto.

## Qué no

- Publicar en npm, ni fusionar el PR.
- Recuperarse solo de un cierre forzado a mitad: `docs/RECOVERY.md` dice cómo.
