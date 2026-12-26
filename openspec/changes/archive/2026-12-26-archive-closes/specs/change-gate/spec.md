## ADDED Requirements

### Requirement: The gate notices a change archived without closing
The gate SHALL fail, without running the tests of the project, when the work it reviews archives a change without the mark that the seeded archive command leaves, in a project whose command already left it just before that change was archived. It SHALL say how to undo the move and which command to run, and that a change archived before PEOS was upgraded needs a merge instead of a rebase or a squash. With `--staged` it SHALL look only at the commit.

#### Scenario: The folder was moved by hand (P1)
- **WHEN** the folder of a change is moved to the archive with `mv`, before the commit and in the CI
- **THEN** the gate exits 1, names the change and gives the exact command, with `--skip-specs` if its specs are already published
- **PRUEBA** `test/archive-closes.test.mjs` :: mover la carpeta a mano no pasa el commit ni la CI

#### Scenario: The change was closed, or archived with a former command (P2)
- **WHEN** this command archived the change, or an open branch or an unpushed main archived it before PEOS was upgraded
- **THEN** the gate says nothing about it, another change can be closed, and a folder moved by hand from then on fails
- **PRUEBA** `test/archive-closes.test.mjs` :: lo que se archivó con la orden de antes no bloquea al actualizar PEOS

#### Scenario: A closed change is open again (P2)
- **WHEN** a change that is not archived has the mark
- **THEN** the gate warns and names the line to delete, and closing it again leaves one mark
- **PRUEBA** `test/archive-closes.test.mjs` :: siguiendo la guía, archivar cierra el cambio, publica su propósito y deja todo en verde

### Requirement: The closing check asks for the purpose of each capability
`readiness-check --phase archive` SHALL fail when a capability that the change touches has no written `## Purpose`, in its published spec or, if it is new, in the spec of the change, and SHALL name the file to complete. It SHALL warn when the purpose is shorter than OpenSpec accepts in strict mode.

#### Scenario: A new capability says nothing about itself (P2)
- **WHEN** the spec of the change creates a capability without `## Purpose`, a published one still has the seeded text, or the change removes a requirement from a capability that does not exist
- **THEN** the closing check fails before running the tests and names that file; for the removed requirement it shows the warning of OpenSpec and does not fail
- **PRUEBA** `test/readiness/openspec.test.mjs` :: el cierre pide el propósito antes de archivar y enseña lo que OpenSpec advierte
