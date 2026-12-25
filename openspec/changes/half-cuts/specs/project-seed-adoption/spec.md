## ADDED Requirements
### Requirement: An adoption cut at its first file can be repeated
A temporary file that the constructor left inside its own transaction folders SHALL NOT count as unsaved work. Any other unsaved file SHALL still stop the adoption.

#### Scenario: The process dies while naming the ignore file of the registry (P1)
- **WHEN** `bootstrap --adopt` runs again
- **THEN** it completes without asking for a commit, and its rollback leaves every file and `git status` as before
- **PRUEBA** `test/half-cuts.test.mjs` :: bootstrap --adopt cortado al nombrar el .gitignore de transactions se repite sin pedir un commit
- **PRUEBA** `test/half-cuts.test.mjs` :: bootstrap --adopt cortado al nombrar el .gitignore de opsx-transactions se repite sin pedir un commit

### Requirement: A linked folder works or stops the command before writing
When a file to write is reached through a linked folder inside the project, the constructor SHALL check, before writing, that the system creates new entries through that link. If it does not, the command SHALL exit with code 2, leave the project unchanged and print a command that replaces the link with a copy without touching the original folder. A link with nothing to write behind it SHALL NOT stop the command.

#### Scenario: The skills folder is a link (P1)
- **WHEN** `.claude/skills` links to another folder of the project and `bootstrap --adopt` runs
- **THEN** where the system allows it, adoption completes and its rollback restores everything; where it does not, nothing is written and the printed command makes the next run complete
- **PRUEBA** `test/half-cuts.test.mjs` :: una carpeta enlazada funciona o se dice antes de escribir: en este sistema
- **PRUEBA** `test/half-cuts.test.mjs` :: con un enlace dentro de otro, el comando que se imprime también basta
- **PRUEBA** `test/half-cuts.test.mjs` :: una carpeta enlazada funciona o se dice antes de escribir: si no se puede crear nada ahí
- **PRUEBA** `test/half-cuts.test.mjs` :: una carpeta enlazada funciona o se dice antes de escribir: si se puede crear ahí

#### Scenario: Nothing to write behind the link (P1)
- **WHEN** the files behind the link are up to date and `sync` writes other files
- **THEN** it completes
- **PRUEBA** `test/half-cuts.test.mjs` :: un enlace donde no hay nada que escribir no detiene la orden
