## ADDED Requirements

### Requirement: Every printed PEOS command works when pasted

Every message that tells someone to run PEOS SHALL print the complete command, usable from the folder where PEOS ran; the seeded launcher always runs it at the project root. It SHALL name the seeded launcher, or `npx --yes create-project-engineering-os@<version>` when that launcher is missing, incomplete or would run another version. A message SHALL NOT print a bare `project-os` command or `npx project-os`, and `--json` SHALL carry the same command as the text. A value only the person knows SHALL appear as `<name>` with a sentence saying what to write. Scripts in `package.json`, `--help` text and the line stored inside a Git hook are not covered.

#### Scenario: Undoing with the printed command (P1)
- **WHEN** a person pastes the command that `sync` or `upgrade --apply` printed for undoing, with tools at the root or in their own folder
- **THEN** every project file returns to its previous bytes
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: lo que sale para deshacer y lo que pide doctor corre pegado, con las herramientas en la raíz y aparte
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: la orden que deshace una actualización la deshace, recién hecha y con las herramientas ya instaladas

#### Scenario: The launcher cannot run this version (P1)
- **WHEN** the launcher or one of its modules is missing or from another release, or PEOS is not installed in the project or has another version
- **THEN** the message prints the `npx` command with the exact version, and that command works
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: si el lanzador falta, quedó a medias o correría otra versión, la orden usa npx y funciona

#### Scenario: The project is in another folder (P1)
- **WHEN** the command was run with `--target`, even with spaces in the path
- **THEN** the printed command works from that same folder
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: la orden corre desde la carpeta donde salió, aunque el proyecto esté en otra y su ruta lleve espacios

#### Scenario: Text and JSON agree (P1)
- **WHEN** a message about a cut, a profile, debt, the gate, OpenSpec or hooks is read as text and with `--json`
- **THEN** both carry the same commands and PEOS accepts each one
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: una operación cortada da la orden que deshace la última, igual en el texto y en --json
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: un perfil sin decidir da las órdenes para aplicarlo y quitarlo, iguales en el texto y en --json
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: deuda, compuerta, OpenSpec y hooks dan órdenes que PEOS acepta, iguales en el texto y en --json

#### Scenario: A bare command comes back (P1)
- **WHEN** a message in `src/`, `bin/` or a seeded script tells someone to run `project-os …`, `npx project-os`, a loose subcommand or one that PEOS does not accept
- **THEN** a test names the file and the line
- **PRUEBA** `test/runnable-commands/sources.test.mjs` :: ningún mensaje manda ejecutar project-os a secas, con npx ni un subcomando suelto
- **PRUEBA** `test/runnable-commands/sources.test.mjs` :: cada orden escrita en el código existe y acepta sus argumentos
