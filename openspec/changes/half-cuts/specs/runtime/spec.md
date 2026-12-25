## ADDED Requirements
### Requirement: A cut rollback is finished before anything else
What is on disk SHALL decide whether a cut rollback is unfinished, not the order of the operations: it is unfinished while the registry is as it was before the undone operation or, if that operation did not change the registry, while any of its files is. Until it finishes, `sync`, `upgrade`, `bootstrap`, `profile` and `rollback` without an id SHALL exit with code 2 before writing, also with `--check` and `--dry-run`, and SHALL print the command that finishes it, and `doctor` SHALL report it.

#### Scenario: The process dies during a rollback (P1)
- **WHEN** any of those commands runs after the cut, also if an earlier `sync` left the registry unchanged
- **THEN** it changes no file and prints the command, and running that command leaves the project as it was before the undone operation
- **PRUEBA** `test/half-cuts.test.mjs` :: si se corta el rollback de la adopción, toda orden se detiene y da el comando que lo termina
- **PRUEBA** `test/half-cuts.test.mjs` :: si se corta el rollback de un sync, toda orden se detiene y da el comando que lo termina
- **PRUEBA** `test/half-cuts.test.mjs` :: profile también da el comando cuando el rollback cortado ya se llevó sus archivos
- **PRUEBA** `test/half-cuts.test.mjs` :: un sync anterior al corte que no cambió el registro no lo esconde

#### Scenario: Git brings back what was undone, or the person edits it (P1)
- **WHEN** the person restores the project or one file with Git after the cut, or edits a file already undone
- **THEN** a fully restored project blocks nothing and passes `doctor`, and running `rollback` again undoes everything, including what Git brought back, and keeps what the person edited in a file already undone
- **PRUEBA** `test/half-cuts.test.mjs` :: si Git devuelve el proyecto tras el corte, nada se detiene y otro rollback lo deshace entero
- **PRUEBA** `test/half-cuts.test.mjs` :: un archivo que Git devuelve a mitad de un rollback cortado también se deshace
- **PRUEBA** `test/half-cuts.test.mjs` :: lo que la persona edita en un archivo ya devuelto se queda, y el rollback cortado termina

### Requirement: A cut rollback never undoes a later operation
When another operation wrote over a cut rollback, commands SHALL keep working and `doctor` SHALL NOT advise finishing it. If the undone operation changed the registry, running its `rollback` SHALL change nothing and SHALL name the later operation to undo first.

#### Scenario: Another operation already wrote over the cut (P1)
- **WHEN** a later `sync` or adoption completed after the cut, also if the person edited `AGENTS.md` since
- **THEN** `doctor` passes and the later operation keeps every file; undoing the later one and then the cut one brings back the original project
- **PRUEBA** `test/half-cuts.test.mjs` :: un rollback a medias al que otra operación ya le escribió encima no bloquea
- **PRUEBA** `test/half-cuts.test.mjs` :: un rollback a medias al que otra operación ya le escribió encima no bloquea aunque ninguna cambie el registro
- **PRUEBA** `test/half-cuts.test.mjs` :: doctor no aconseja deshacer un rollback cortado que otra adopción ya reemplazó, y deshacerlo no la toca
- **PRUEBA** `test/half-cuts.test.mjs` :: tampoco si la adopción reemplazada se había cortado antes de su registro
- **PRUEBA** `test/half-cuts.test.mjs` :: si la operación que escribió encima también se cortó, primero se termina esa
