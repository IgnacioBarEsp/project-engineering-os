## MODIFIED Requirements

### Requirement: The seeded archive command ends on its own
The seeded instructions SHALL teach one command to archive a change, `openspec.mjs archive <id>`, that ends without an interactive terminal. It SHALL run the closing check first, once, and SHALL archive only if it passes. When the closing check fails, or the change was already archived that day under the same name, it SHALL exit with an error, say what to correct and leave every file as it was.
OpenSpec SHALL work on a copy, and the project SHALL change at the end. If the folder cannot be moved or a spec cannot be written, the command SHALL undo what it wrote without overwriting an edit made meanwhile, and SHALL say where the copy is when it cannot.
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
- **WHEN** a terminal is inside the folder of the change, a program has one of its files open, or a published spec changes or cannot be written
- **THEN** it exits with an error that says what to close, undoes what it wrote, keeps the edit, and if something is left halfway says where the copy is
- **PRUEBA** `test/archive-closes.test.mjs` :: si algo tiene abierta la carpeta o una spec, no cambia nada y dice qué cerrar
- **PRUEBA** `test/archive-closes.test.mjs` :: si una spec no se puede escribir o alguien la cambia mientras tanto, no se pierde nada

#### Scenario: The specs would be lost or the name was already used today (P1)
- **WHEN** `--skip-specs` would leave a spec unpublished, or a change with the same name was archived on the same day
- **THEN** the command fails, says how to go on, and no file changes
- **PRUEBA** `test/archive-closes.test.mjs` :: si OpenSpec no va a poder archivar, no publica nada a medias

#### Scenario: The change is named like a published capability (P2)
- **WHEN** a finished change has the same name as a capability that is already published
- **THEN** the command checks the change and archives it
- **PRUEBA** `test/archive-closes.test.mjs` :: si OpenSpec no va a poder archivar, no publica nada a medias

#### Scenario: OpenSpec warns about something real (P2)
- **WHEN** the change removes a requirement from a capability that does not exist yet
- **THEN** the closing check shows the warning of OpenSpec and does not fail
- **PRUEBA** `test/readiness/openspec.test.mjs` :: el cierre pide el propósito antes de archivar y enseña lo que OpenSpec advierte

## ADDED Requirements

### Requirement: The generated archive instructions never move the folder by hand
`opsx-adapt` SHALL replace, in every skill and command that OpenSpec generates to archive, the steps that go on with pending work, sync the specs and move the folder with the seeded archive command. It SHALL keep what a person wrote around those steps and SHALL NOT touch the steps if a person edited them. `opsx-check` SHALL fail while a file keeps the official steps, and both SHALL name any other instruction that moves the folder.

#### Scenario: The agent uses the skill (P1)
- **WHEN** the pinned OpenSpec generates the nine files that archive, a person writes notes in them, and `opsx-adapt` runs
- **THEN** none of them moves the folder, all teach the seeded command and every note stays; a file edited inside those steps is left as it was and named in a warning
- **PRUEBA** `test/archive-closes.test.mjs` :: ninguna skill ni comando de OpenSpec enseña a mover la carpeta a mano
