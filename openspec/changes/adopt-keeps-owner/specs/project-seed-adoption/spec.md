## ADDED Requirements
### Requirement: The steps after adoption announce what they change
Before listing the remaining steps, `bootstrap --adopt` SHALL name every existing file that those steps rewrite or delete, and SHALL print the Git command that brings them back. It SHALL say which ones Git does not keep. When there are none it SHALL add nothing.

#### Scenario: The project already has OpenSpec commands (P1)
- **WHEN** a project with its own OpenSpec commands, current or old, is adopted and every printed step runs
- **THEN** each file that changed or disappeared was named before, and the printed command restores its bytes
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: los pasos que imprime la adopción no cambian nada tuyo que no haya nombrado, y su orden lo devuelve

#### Scenario: Git does not keep the file (P1)
- **WHEN** one of those files is ignored by Git
- **THEN** the output asks to copy it first and the command leaves it out
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: si Git no guarda uno de esos archivos, pide copiarlo antes

#### Scenario: Nothing of yours is at stake (P2)
- **WHEN** no remaining step changes an existing file
- **THEN** the output says nothing about it
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: sin archivos tuyos en juego no dice nada de más

### Requirement: Repeated instructions are pointed out
When `CLAUDE.md` repeats lines of `AGENTS.md`, `bootstrap --adopt` SHALL say so and what to leave in each one, and SHALL NOT remove them.

#### Scenario: Both files share rules (P2)
- **WHEN** both files hold the same rule
- **THEN** the output says that Claude reads it twice and both keep their text
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: si CLAUDE.md repite AGENTS.md, lo dice y no quita nada
