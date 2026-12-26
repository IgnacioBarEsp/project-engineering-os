## MODIFIED Requirements

### Requirement: The seeded archive command ends on its own
The seeded instructions SHALL teach one command to archive a change, `openspec.mjs archive <id>`, that ends without an interactive terminal. It SHALL run the closing check first, once, and SHALL archive only if it passes. When the closing check fails, or the change was already archived that day under the same name, it SHALL exit with an error, say what to correct and leave every file as it was.
OpenSpec SHALL work on a copy that can always be written, and the project SHALL change at the end, with the permissions that each file had. The command SHALL NOT delete the folder of the change before it checks that all its content is in the archive, nor mix it with a folder that already exists. If a step fails, it SHALL undo only what it did, without overwriting an edit made meanwhile, and SHALL delete the copy; when it cannot undo, it SHALL keep the copy and say what to bring back from it and what to delete.
It SHALL publish each new capability with the `## Purpose` written in the change, and SHALL mark the archived change as closed. It SHALL NOT print the warning about a `## Why` section that the guide never asks for.

#### Scenario: Archiving without a terminal (P1)
- **WHEN** the seeded command archives a change with a new capability and standard input is closed
- **THEN** it exits 0, moves the change, publishes the capability with its purpose, and `opsx-check` passes with no other step
- **PRUEBA** `test/archive-closes.test.mjs` :: siguiendo la guía, archivar cierra el cambio, publica su propósito y deja todo en verde

#### Scenario: The work is not finished (P1)
- **WHEN** a test fails, the tests do not end in time, a task is not marked or a new capability has no purpose
- **THEN** the command exits with an error, names what to do, tells a run that did not end from a broken test, and no file changes
- **PRUEBA** `test/archive-closes.test.mjs` :: con algo sin terminar no archiva, no cambia ningún archivo y dice qué corregir

#### Scenario: Something is open or someone edits a spec meanwhile (P1)
- **WHEN** a terminal is inside the folder of the change, a program has one of its files open, a published spec changes, something it has to write is read-only, the copy fails, another run archives the same change, or the process dies halfway
- **THEN** it exits with an error, undoes what it wrote, keeps what others wrote, and following what it says, or what it says when repeated, archives the change once and loses nothing; for a read-only path it names it and the command that gives permission, and leaves no copy
- **PRUEBA** `test/archive-closes.test.mjs` :: si algo tiene abierta la carpeta o una spec, no cambia nada y dice qué cerrar
- **PRUEBA** `test/archive-closes.test.mjs` :: si una spec no se puede escribir o alguien la cambia mientras tanto, no se pierde nada
- **PRUEBA** `test/archive-closes.test.mjs` :: si la copia falla o no se puede deshacer, no se pierde nada y seguir lo que dice lo termina
- **PRUEBA** `test/archive-closes.test.mjs` :: si el proceso muere a mitad del cierre, repetir dice cómo terminarlo y no archiva dos veces
- **PRUEBA** `test/archive-closes.test.mjs` :: si otra orden archiva mientras tanto, no se mezcla con lo suyo ni lo deshace
- **PRUEBA** `test/archive-closes.test.mjs` :: si el proyecto no deja escribir, dice dónde y cómo darle permiso, y respeta los permisos de cada archivo

#### Scenario: The specs would be lost or the name was already used today (P1)
- **WHEN** `--skip-specs` would leave a spec or a new requirement unpublished, or a change with the same name was archived on the same day
- **THEN** the command fails, says how to go on, and no file changes; a change named like a published capability is archived
- **PRUEBA** `test/archive-closes.test.mjs` :: si OpenSpec no va a poder archivar, no publica nada a medias

## ADDED Requirements

### Requirement: The generated archive instructions never move the folder by hand
`opsx-adapt` SHALL replace, in every skill and command that OpenSpec generates to archive, the steps that go on with pending work, sync the specs and move the folder with the seeded archive command. It SHALL keep what a person wrote around those steps and SHALL NOT touch the steps if a person edited them. `opsx-check` SHALL fail while a file keeps the official steps, and both SHALL name any other instruction that moves the folder.

#### Scenario: The agent uses the skill (P1)
- **WHEN** the pinned OpenSpec generates the nine files that archive, a person writes notes in them, and `opsx-adapt` runs
- **THEN** none of them moves the folder, all teach the seeded command and every note stays; a file edited inside those steps is left as it was and named in a warning
- **PRUEBA** `test/archive-closes.test.mjs` :: ninguna skill ni comando de OpenSpec enseña a mover la carpeta a mano

### Requirement: Rollback brings back the OpenSpec files
When `rollback` undoes an operation that renewed the OpenSpec ownership contract, it SHALL give every generated file the bytes it had before the first adaptation that followed, from the copies of that adaptation. It SHALL keep and name a file that changed since, except for its line endings, SHALL NOT undo any other adaptation, and SHALL finish when a cut rollback is repeated. Without the copies it SHALL adapt the files to the contract that came back and name those it could not bring back.

#### Scenario: An upgrade is undone (P2)
- **WHEN** the files have LF or CRLF and were adapted by the upgrade, by hand later, halfway or never, or the upgrade or the rollback is cut and repeated
- **THEN** every file has its previous bytes, no transaction is left open, and `doctor`, `opsx-check` and `sync --check` say the same as before the upgrade
- **PRUEBA** `test/archive-closes.test.mjs` :: rollback devuelve byte a byte los archivos de OpenSpec, con LF y con CRLF
- **PRUEBA** `test/archive-closes.test.mjs` :: rollback devuelve los archivos de OpenSpec aunque se adaptaran después, a medias o nunca
- **PRUEBA** `test/archive-closes.test.mjs` :: un rollback cortado mientras devuelve los archivos de OpenSpec se termina repitiéndolo
- **PRUEBA** `test/archive-closes.test.mjs` :: con el contrato editado, una actualización cortada y repetida se deshace igual que sin el corte

#### Scenario: A file changed or its copy is gone (P2)
- **WHEN** a person edits, deletes or adds a file after the upgrade, or deletes the copies
- **THEN** the rollback finishes, brings back the rest, changes none of what the person wrote, and names each file it could not bring back and the command to run
- **PRUEBA** `test/archive-closes.test.mjs` :: rollback conserva y nombra lo que alguien cambió después, y no toca lo que no es de esa orden
- **PRUEBA** `test/archive-closes.test.mjs` :: sin las copias, rollback termina, deja en orden los archivos de OpenSpec y nombra los que no pudo devolver
