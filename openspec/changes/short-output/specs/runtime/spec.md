## ADDED Requirements

### Requirement: Planning commands name every file and leave the content to --diff
`bootstrap`, `sync` and `upgrade` SHALL print, when checking and when applying, how many files they create, change, delete and keep and the name of each one, grouped by folder, instead of its content. Deleted and conflicting files SHALL show their full path, and no name SHALL be omitted. The output SHALL mention `--diff`, which adds the content of each change. JSON output and exit codes SHALL NOT depend on `--diff`.

#### Scenario: A new project is bootstrapped (P1) (P2)
- **WHEN** `bootstrap` runs in an empty repository, with or without `--dry-run`
- **THEN** it prints less than 4 KB with every created file, and after writing also the transaction, how to undo it and, last, the next steps
- **PRUEBA** `test/short-output.test.mjs` :: bootstrap dice en menos de 4 KB qué creó, cómo deshacerlo y qué falta

#### Scenario: A project from another version is upgraded (P1) (P2)
- **WHEN** `upgrade --check` or `upgrade --apply` creates, changes and deletes files
- **THEN** it prints less than 4 KB that name each of them and each file kept for belonging to the project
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

#### Scenario: The run was interrupted or already opened a pull request (P1)
- **WHEN** a check finds an incomplete transaction, or the upgrade opened a pull request
- **THEN** the output says how to undo the transaction, or which pull request to review instead of asking for a commit
- **PRUEBA** `test/short-output.test.mjs` :: un corte dice cómo deshacerlo, y un PR ya abierto no pide otro commit
