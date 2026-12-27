## ADDED Requirements

### Requirement: Programs come from the system, never from the project

Every program that PEOS or a script it leaves in a project launches by name, such as `git`, `gh`, `npm` or `node`, SHALL be looked up only in absolute `PATH` folders that are not a `node_modules/.bin`, and never in the current folder. Whatever that program launches SHALL inherit the same rule. The rest of the environment SHALL stay as the person has it.

#### Scenario: The project contains programs with those names (P1)

- **WHEN** a command runs in a project that has its own `git`, `gh`, `npm` or `node`, also if `PATH` includes `.` or its `node_modules/.bin`
- **THEN** it answers the same as without them and none of them runs
- **PRUEBA** `test/trusted-programs.test.mjs` :: ninguna orden corre un git, gh, npm o node que esté en el proyecto
- **PRUEBA** `test/trusted-programs.test.mjs` :: del PATH solo se quita lo que depende de la carpeta o del proyecto

#### Scenario: Programs launched through a console or left running (P1)

- **WHEN** PEOS uses the system console, runs the project's own checks or closes a command that took too long
- **THEN** each program it needs still comes from the system
- **PRUEBA** `test/trusted-programs.test.mjs` :: lo que PEOS lanza con cmd o en segundo plano, y lo que eso lanza, tampoco sale del proyecto

#### Scenario: The seeded scripts and hooks (P1)

- **WHEN** the project runs its OpenSpec launcher, also to archive, its PEOS launcher, the commit hook or the session hook, this last one from PowerShell, `sh`, or `cmd` with the setting that the install guide explains
- **THEN** none of them runs a program from the project folder
- **PRUEBA** `test/trusted-programs.test.mjs` :: los scripts y los hooks que PEOS deja en el proyecto tampoco corren programas de su carpeta

### Requirement: An operation record only acts inside the project

PEOS SHALL resume or revert an operation record only if every path it names stays inside the project and outside any `.git` folder, following links and counting every name the system accepts for `.git`; the check and the write SHALL resolve each path the same way. Otherwise nothing SHALL change, no command SHALL advise reverting it, and the message SHALL say which folder to move. A finished record SHALL be checked only when `rollback` asks for it, and SHALL NOT stop any other command. If the folder that keeps the records leads outside the project, the command SHALL stop before writing.

#### Scenario: A record names something that is not the project's (P2)

- **WHEN** an unfinished record names a file, a backup or a folder inside `.git`, outside the project or behind a link that leads to either
- **THEN** the command and the `rollback` of that record stop without changing anything, and neither advises a `rollback`
- **PRUEBA** `test/foreign-records.test.mjs` :: un registro que nombra algo de fuera del proyecto o de .git no se usa ni se aconseja
- **PRUEBA** `test/foreign-records.test.mjs` :: ni opsx-adapt ni rollback usan un registro de OpenSpec que nombra algo de .git
- **PRUEBA** `test/foreign-records.test.mjs` :: se reconoce .git con cualquiera de los nombres que admite el sistema, y nada más

#### Scenario: A finished record goes through a link that the person added later (P2)

- **WHEN** an upgrade finished and then the person links `.claude/skills` to a folder of their own
- **THEN** `sync --check`, `upgrade --check` and `profile` work as before, and the `rollback` of that upgrade stops without touching the linked folder
- **PRUEBA** `test/foreign-records.test.mjs` :: un registro terminado no detiene nada aunque hoy pase por un enlace hacia fuera, y no se deshace a través de él

#### Scenario: The records folder is a link to another place (P2)

- **WHEN** the folder where PEOS keeps its records is a link that leaves the project
- **THEN** the command stops and nothing is written through the link
- **PRUEBA** `test/foreign-records.test.mjs` :: si la carpeta de registros es un enlace hacia fuera, ninguna orden escribe a través de él

#### Scenario: A real interrupted operation (P2)

- **WHEN** an operation of the person was cut, also in a project with links to its own folders
- **THEN** the same command as before recovers it
- **PRUEBA** `test/foreign-records.test.mjs` :: un registro que solo nombra archivos del proyecto se revierte, también a través de un enlace interno

#### Scenario: A hook file is behind a link to another place (P2)

- **WHEN** `hooks` finds `.claude` or `.githooks` linked to a folder outside the project
- **THEN** it writes nothing there; for the session file it prints what to add
- **PRUEBA** `test/hooks.test.mjs` :: hooks no escribe a través de un enlace hacia fuera del proyecto

### Requirement: Only what PEOS seeded is deleted

`sync` and `upgrade` SHALL delete a file only if some published version of PEOS seeded that path and nobody edited it. A file at any other path that the installed state claims as managed SHALL stay as it is, leave the state, and appear in the plan as the project's own. A path outside the project or in `.git` SHALL NOT even be opened, neither by `sync` nor by `doctor`.

#### Scenario: The installed state claims other files (P3)

- **WHEN** `state.json` lists as managed both files that earlier versions seeded and files that PEOS never seeded
- **THEN** only the first ones are deleted, and the next check finds nothing pending
- **PRUEBA** `test/foreign-records.test.mjs` :: sync borra lo que PEOS sembró y retiró, y conserva cualquier otro archivo que diga el registro
- **PRUEBA** `test/foreign-records.test.mjs` :: lo que state.json nombra fuera del proyecto o en .git no se lee ni se toca, y sale del registro

#### Scenario: Historical filenames are data, not current instructions (P3)

- **WHEN** a retired path occurs in the migration inventory
- **THEN** the documentation check accepts the inventory but still rejects an instruction requesting that path, including in the same source file
- **PRUEBA** `test/readiness/propose.test.mjs` :: el inventario histórico no oculta instrucciones vigentes
- **PRUEBA** `test/readiness/propose.test.mjs` :: ningún texto vigente pide los archivos retirados
