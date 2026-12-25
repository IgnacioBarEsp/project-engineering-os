## ADDED Requirements

### Requirement: The gate notices a change archived without closing
The gate SHALL fail, without running the tests of the project, when the work it reviews archives a change without the mark that the seeded archive command leaves, in a project whose command leaves it. It SHALL say how to undo the move and which command to run. With `--staged` it SHALL look only at the commit.

#### Scenario: The folder was moved by hand (P1)
- **WHEN** the folder of a change is moved to the archive with `mv`, before the commit and in the CI
- **THEN** the gate exits 1, names the change and gives the exact command
- **PRUEBA** `test/archive-closes.test.mjs` :: mover la carpeta a mano no pasa el commit ni la CI

#### Scenario: The change was closed (P2)
- **WHEN** the seeded command archived the change, the change was archived before this work, or the project has no command that leaves the mark
- **THEN** the gate says nothing about it
- **PRUEBA** `test/archive-closes.test.mjs` :: mover la carpeta a mano no pasa el commit ni la CI

### Requirement: The closing check asks for the purpose of each capability
`readiness-check --phase archive` SHALL fail when a capability that the change touches has no written `## Purpose`, in its published spec or, if it is new, in the spec of the change, and SHALL name the file to complete.

#### Scenario: A new capability says nothing about itself (P2)
- **WHEN** the spec of the change creates a capability without `## Purpose`, or a published one still has the seeded text
- **THEN** the closing check fails before running the tests and names that file
- **PRUEBA** `test/readiness/openspec.test.mjs` :: el cierre pide el propósito antes de archivar y enseña lo que OpenSpec advierte
