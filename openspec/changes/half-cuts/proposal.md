## Why

Cuatro cortes dejan el proyecto a medias y PEOS no los reconoce:

1. `bootstrap --adopt` muere al dar nombre al `.gitignore` del registro. Repetirlo pide «haz un commit con tu trabajo» por un temporal que es de PEOS.
2. `rollback` cortado queda en `rolling-back`. `sync` no lo mira y vuelve a aplicar lo que se estaba revirtiendo.
3. Si `.claude/skills` es un enlace a otra carpeta del proyecto, en Windows `bootstrap --adopt` se corta a medias y repetirlo falla igual. Ese Windows no crea nada nuevo a través de un enlace, y `openspec:init` tampoco puede después.
4. Si otra operación escribió encima de un `rollback` cortado, `doctor` aconseja terminarlo, y eso deshace la operación nueva.

Refs [#253](https://github.com/IgnacioBarEsp/project-engineering-os/issues/253), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `src/transaction.mjs`, `src/preflight.mjs`, `test/**`
- `src/commands.mjs`, `src/plan.mjs`, `src/profile.mjs` y `src/doctor.mjs`: solo las líneas que llaman a cada comprobación
- `docs/EXISTING_PROJECTS.md`, `docs/RECOVERY.md`, `CHANGELOG.md`

## What Changes

- El temporal de PEOS en su propio registro no cuenta como trabajo sin guardar. Todo lo demás sigue contando.
- Con un `rollback` a medias, `sync`, `upgrade`, `bootstrap`, `profile` y `rollback` sin id se detienen antes de leer nada más y dan el comando que lo termina. Lo decide lo que hay en el disco: si Git restauró el proyecto u otra operación ya escribió encima, no bloquea, `doctor` no lo aconseja y `rollback` no toca la operación nueva.
- Antes de escribir a través de un enlace se prueba si el sistema deja crear algo ahí. Si no, la orden (también `rollback`) se detiene y da el comando que cambia el enlace por una copia.

## Criterios

- Repetir `bootstrap --adopt` tras el corte funciona sin pedir un commit.
- Con un `rollback` a medias, las órdenes que escriben o planean se detienen sin escribir y dicen el comando que lo termina.
- Donde no se puede crear a través del enlace, la orden se detiene antes de escribir y su comando lo resuelve. Donde se puede, sigue funcionando.
- Con otra operación encima del corte, seguir a `doctor` no pierde nada.
- Una prueba por caso mata el proceso en ese punto (1, 2 y 4) o usa un enlace real (3).

## Qué no

- Cambiar el formato del journal ni borrar archivos del proyecto.
- Que `--dry-run` anuncie el caso 3: comprobarlo exige crear una carpeta, y ese modo no escribe.
