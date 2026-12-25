## MODIFIED Requirements

### Requirement: The seeded archive command ends on its own
The seeded instructions SHALL teach one command to archive a change, `openspec.mjs archive <id>`, that ends without an interactive terminal. It SHALL run the closing check first, once, and SHALL archive only if it passes. When the closing check fails, or the change was already archived that day under the same name, it SHALL exit with an error, say what to correct and leave every file as it was.
It SHALL publish each new capability with the `## Purpose` written in the change, and SHALL mark the archived change as closed. It SHALL NOT print the warning about a `## Why` section that the guide never asks for.

#### Scenario: Archiving without a terminal (P1)
- **WHEN** the seeded command archives a change with a new capability and standard input is closed
- **THEN** it exits 0, moves the change, publishes the capability with its purpose, and `opsx-check` passes with no other step
- **PRUEBA** `test/archive-closes.test.mjs` :: siguiendo la guía, archivar cierra el cambio, publica su propósito y deja todo en verde

#### Scenario: The work is not finished (P1)
- **WHEN** a test fails, the tests do not end in time, a task is not marked or a new capability has no purpose
- **THEN** the command exits with an error, names what to do, tells a run that did not end from a broken test, and no file changes
- **PRUEBA** `test/archive-closes.test.mjs` :: con algo sin terminar no archiva, no cambia ningún archivo y dice qué corregir

#### Scenario: The name was already used today (P1)
- **WHEN** a change with the same name was archived on the same day
- **THEN** the command fails before publishing any spec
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
`opsx-adapt` SHALL replace, in every skill and command that OpenSpec generates to archive, the steps that go on with pending work, sync the specs and move the folder with the seeded archive command. `opsx-check` SHALL fail while one of them keeps those steps.

#### Scenario: The agent uses the skill (P1)
- **WHEN** the pinned OpenSpec generates its skills and commands and `opsx-adapt` runs
- **THEN** none of them moves the folder and all those that archive teach the seeded command
- **PRUEBA** `test/archive-closes.test.mjs` :: ninguna skill ni comando de OpenSpec enseña a mover la carpeta a mano
