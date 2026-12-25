## ADDED Requirements
### Requirement: A cut rollback is finished before anything else
When the last operation that wrote is a rollback that did not finish, `sync`, `upgrade`, `bootstrap`, `profile` and `rollback` without an id SHALL exit with code 2 before writing, also with `--check` and `--dry-run`, and SHALL print the command that finishes it. An unfinished rollback that a later operation already wrote over SHALL NOT block.

#### Scenario: The process dies during a rollback (P1)
- **WHEN** any of those commands runs after the cut
- **THEN** it changes no file and prints the command, and running that command leaves the project as it was before the undone operation
- **PRUEBA** `test/half-cuts.test.mjs` :: si se corta el rollback de la adopción, toda orden se detiene y da el comando que lo termina
- **PRUEBA** `test/half-cuts.test.mjs` :: si se corta el rollback de un sync, toda orden se detiene y da el comando que lo termina

#### Scenario: A former version already wrote over the cut (P1)
- **WHEN** a later operation completed after the unfinished rollback
- **THEN** commands keep working, and they stop again only if that later operation is undone
- **PRUEBA** `test/half-cuts.test.mjs` :: un rollback a medias al que otra operación ya le escribió encima no bloquea
