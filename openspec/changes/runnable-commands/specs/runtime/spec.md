## ADDED Requirements

### Requirement: Every printed PEOS command works when pasted

Every message that tells someone to run PEOS SHALL print the complete command, usable from the folder where PEOS ran. It SHALL name the seeded launcher only when the project is that folder. From another folder, or when that launcher is missing, incomplete or would run another version, it SHALL be `npx --yes create-project-engineering-os@<version> … --target <folder>`, which needs network access unless npm already has that version. Steps that only work inside the project SHALL say so when it is another folder. A message SHALL NOT print a bare `project-os` command or `npx project-os`, and `--json` SHALL carry the same command as the text. A value only the person knows SHALL appear as `<name>` with a sentence saying what to write. A value that comes from the project, a branch or a path SHALL enter a printed command only if it is made of characters that bash, PowerShell and cmd read the same way; otherwise the command SHALL show `<name>` in its place. Scripts in `package.json`, `--help` text and the line stored inside a Git hook are not covered.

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
- **THEN** the printed command uses `npx` with that `--target` and works from the same folder, with network access
- **AND** following one printed command after another never changes a project in the current folder
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: la orden corre desde la carpeta donde salió, aunque el proyecto esté en otra y su ruta lleve espacios
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: parado en un proyecto y trabajando sobre otro, una orden tras otra no cambia el primero

#### Scenario: Text and JSON agree (P1)
- **WHEN** a message about a cut, a profile, debt, the gate, OpenSpec or hooks is read as text and with `--json`
- **THEN** both carry the same commands and PEOS accepts each one
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: una operación cortada da la orden que deshace la última, igual en el texto y en --json
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: un perfil sin decidir da las órdenes para aplicarlo y quitarlo, iguales en el texto y en --json
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: deuda, compuerta, OpenSpec y hooks dan órdenes que PEOS acepta, iguales en el texto y en --json

#### Scenario: A value from the project is not valid (P1)
- **WHEN** an identifier, a branch, a script name or a path that would go into a printed command has any other character
- **THEN** the command shows `<name>`, as text and with `--json`, no name next to it can pass for another command, and a test names any message that skips this check
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: un valor del proyecto que no es válido no entra en ninguna orden, ni en el texto ni en --json
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: una rama o un comando con un nombre que no es válido tampoco entra en una orden
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: en la compuerta, un nombre de carpeta no finge otra orden, y <id> dice qué poner
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: la orden dice qué falta en vez del valor, y pegarla no ejecuta nada más en ninguna terminal
- **PRUEBA** `test/runnable-commands/sources.test.mjs` :: ningún mensaje mete en una orden un valor sin validar

#### Scenario: An ordinary folder name (P1)
- **WHEN** the project folder has spaces, accents, `ñ`, parentheses or an apostrophe
- **THEN** the printed command carries the whole path in bash, PowerShell and cmd
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: una carpeta con espacios, tildes, eñe, paréntesis o apóstrofo llega entera en las tres terminales

#### Scenario: A bare command comes back (P1)
- **WHEN** a message in `src/`, `bin/` or a seeded script tells someone to run `project-os …`, `npx project-os`, a loose subcommand or one that PEOS does not accept
- **THEN** a test names the file and the line
- **PRUEBA** `test/runnable-commands/sources.test.mjs` :: ningún mensaje manda ejecutar project-os a secas, con npx ni un subcomando suelto
- **PRUEBA** `test/runnable-commands/sources.test.mjs` :: cada orden escrita en el código existe y acepta sus argumentos
