## ADDED Requirements

### Requirement: Planning commands name every file and leave the content to --diff
`bootstrap`, `sync` and `upgrade` SHALL print, when checking and when applying, how many files they create, change, delete and keep and the name of each one, grouped by folder, instead of its content. Deleted and conflicting files SHALL show their full path, and no name SHALL be omitted or able to imitate another line. The output SHALL stay under 4 KB in a clean project and under 5 KB in any other. Before writing it SHALL mention `--diff`, which adds the content of the changes. JSON output and exit codes SHALL NOT depend on `--diff`.

#### Scenario: A new project is bootstrapped (P1) (P2)
- **WHEN** `bootstrap` runs in an empty repository, with or without `--dry-run`
- **THEN** it prints less than 4 KB with every created file, and after writing also the transaction, a command that undoes it from the same folder and, last, the next steps
- **PRUEBA** `test/short-output.test.mjs` :: bootstrap dice en menos de 4 KB qué creó, cómo deshacerlo y qué falta

#### Scenario: A project from another version is upgraded (P1) (P2)
- **WHEN** `upgrade --check` or `upgrade --apply` creates, changes and deletes files
- **THEN** it prints less than 4 KB that name each of them and each file kept for belonging to the project
- **AND** the check announces, by their patterns, the OpenSpec command files that applying also rewrites, and if they could not be rewritten that step comes right after installing dependencies
- **PRUEBA** `test/short-output.test.mjs` :: upgrade nombra todo lo que crea, cambia, borra y conserva en menos de 4 KB

#### Scenario: Someone wants the content (P1)
- **WHEN** the command runs with `--diff`
- **THEN** it adds the diff of every change to the same output, and other commands reject the option
- **PRUEBA** `test/short-output.test.mjs` :: --diff suma el contenido de cada cambio y no quita nada de la salida corta

#### Scenario: Someone edited a governed file (P1)
- **WHEN** `sync --check` finds the edit
- **THEN** it exits with code 1 and names the file, the reason and a recovery that restores it when followed
- **AND** the closing review still lists that file
- **PRUEBA** `test/short-output.test.mjs` :: un archivo gobernado que alguien editó sale con su nombre y con una forma de recuperarlo que funciona

#### Scenario: Someone edited a file that the new version retires (P1)
- **WHEN** `upgrade --check` finds the edit
- **THEN** the printed recovery lets the upgrade finish
- **PRUEBA** `test/short-output.test.mjs` :: si actualizar choca con un archivo retirado, seguir lo que dice la salida lo resuelve

#### Scenario: The run was interrupted and files were edited afterwards (P1)
- **WHEN** a check finds an incomplete transaction, with or without `--adopt`
- **THEN** the output names the interrupted command and how to finish it or, if files were edited, how to recover them and undo the transaction
- **AND** following that recovery leaves the project as it was before the interrupted command
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar upgrade y editar archivos, seguir lo que dice la salida deja todo como estaba
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar bootstrap y editar archivos, seguir lo que dice la salida deja todo como estaba
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar adopt y editar archivos, seguir lo que dice la salida deja todo como estaba

#### Scenario: An interrupted run is resumed (P1)
- **WHEN** the command is repeated and finishes the transaction
- **THEN** the output also names every file written or deleted before the interruption
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar upgrade también dice lo que ya estaba hecho
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar bootstrap también dice lo que ya estaba hecho
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar adopt también dice lo que ya estaba hecho

#### Scenario: A recorded name contains line breaks (P1)
- **WHEN** `state.json` records a path with line breaks or terminal codes
- **THEN** the output shows it in one line without them
- **PRUEBA** `test/short-output.test.mjs` :: un nombre con saltos de línea o colores no finge otra línea

#### Scenario: The upgrade already opened a pull request (P1)
- **WHEN** `upgrade --apply --open-pr` finishes
- **THEN** the output says which pull request to review instead of asking for a commit
- **PRUEBA** `test/short-output.test.mjs` :: un PR ya abierto no pide otro commit
