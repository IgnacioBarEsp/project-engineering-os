## ADDED Requirements
### Requirement: An adoption cut at its first file can be repeated
A temporary file that the constructor left inside its own transaction folders SHALL NOT count as unsaved work. Any other unsaved file SHALL still stop the adoption.

#### Scenario: The process dies while naming the ignore file of the registry (P1)
- **WHEN** `bootstrap --adopt` runs again
- **THEN** it completes without asking for a commit, and its rollback leaves every file and `git status` as before
- **PRUEBA** `test/half-cuts.test.mjs` :: bootstrap --adopt cortado al nombrar el .gitignore de transactions se repite sin pedir un commit
- **PRUEBA** `test/half-cuts.test.mjs` :: bootstrap --adopt cortado al nombrar el .gitignore de opsx-transactions se repite sin pedir un commit

### Requirement: A linked folder works or stops the command before writing
When a command, `rollback` included, has to create or replace a file through a linked folder, the constructor SHALL check first that the system creates new entries through that link. If it does not, the command SHALL exit with code 2, leave the project unchanged and print a command that copies the folder and only then replaces the link, without touching the original. Deleting through a link, or having nothing to write behind it, SHALL NOT stop the command. The check SHALL leave nothing behind once the command is repeated.

#### Scenario: The skills folder is a link (P1)
- **WHEN** `.claude/skills` links to another folder of the project and `bootstrap --adopt` runs
- **THEN** where the system allows it, adoption completes and its rollback restores everything; where it does not, nothing is written and the printed command makes the next run complete
- **PRUEBA** `test/half-cuts.test.mjs` :: una carpeta enlazada funciona o se dice antes de escribir: en este sistema
- **PRUEBA** `test/half-cuts.test.mjs` :: con un enlace dentro de otro, el comando que se imprime también basta
- **PRUEBA** `test/half-cuts.test.mjs` :: una carpeta enlazada funciona o se dice antes de escribir: si no se puede crear nada ahí
- **PRUEBA** `test/half-cuts.test.mjs` :: una carpeta enlazada funciona o se dice antes de escribir: si se puede crear ahí
- **PRUEBA** `test/half-cuts.test.mjs` :: un corte mientras se prueba el enlace no deja nada en la carpeta de la persona

#### Scenario: A folder became a link before the rollback (P1)
- **WHEN** `rollback` has to bring back a file through a link where nothing can be created
- **THEN** it stops before undoing anything, and the printed command makes the next run complete
- **PRUEBA** `test/half-cuts.test.mjs` :: rollback se niega antes de escribir si tiene que devolver un archivo por un enlace donde no se puede crear

#### Scenario: Nothing to create behind the link (P1)
- **WHEN** the files behind the link are up to date, or only have to be deleted
- **THEN** the command completes
- **PRUEBA** `test/half-cuts.test.mjs` :: un enlace donde no hay nada que escribir no detiene la orden
- **PRUEBA** `test/half-cuts.test.mjs` :: borrar a través de un enlace no necesita crear nada y no detiene la orden

#### Scenario: Something behind the link cannot be copied (P1)
- **WHEN** the printed command fails while copying
- **THEN** the link is still there and no partial copy remains
- **PRUEBA** `test/half-cuts.test.mjs` :: el comando que cambia el enlace por una copia no lo quita si algo no se puede copiar

#### Scenario: The project is reached through a link, or a link is broken (P1)
- **WHEN** nothing can be created that way
- **THEN** the command exits with code 2, names the problem and what to do, and writes nothing
- **PRUEBA** `test/half-cuts.test.mjs` :: un proyecto al que se llega por un enlace, o con un enlace roto, lo dice antes de escribir
