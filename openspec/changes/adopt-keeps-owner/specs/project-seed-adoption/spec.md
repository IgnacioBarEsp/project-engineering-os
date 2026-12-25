## ADDED Requirements
### Requirement: The steps after adoption announce what they change
Before listing the remaining steps, `bootstrap --adopt` SHALL name every existing file that those steps rewrite or delete, also through a link, and only those. It SHALL print one Git command for the OpenSpec files and another for the hooks, saying when to use them and what they discard, and SHALL leave the lockfile out of both. It SHALL say which files Git cannot bring back. When there are none it SHALL add nothing.

#### Scenario: The project already has OpenSpec commands (P1)
- **WHEN** a project with its own OpenSpec commands, current or old, is adopted and every printed step runs
- **THEN** each file that changed or disappeared was named before, and the printed commands restore its bytes without touching any other file
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: los pasos que imprime la adopción no cambian nada tuyo que no haya nombrado, y su orden lo devuelve

#### Scenario: Git does not keep the file (P1)
- **WHEN** one of those files is ignored by Git or reached through a link
- **THEN** the output asks to copy it first and the commands leave it out
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: si Git no guarda uno de esos archivos, pide copiarlo antes
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: una carpeta enlazada se nombra y no estropea la orden que devuelve tus archivos

#### Scenario: The commands come from another OpenSpec version (P1)
- **WHEN** the project has other workflows, or lacks some that the constructor completes
- **THEN** the printed steps end, create the missing ones and keep the extra ones
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: con comandos de otra OpenSpec los pasos terminan y conservan los que sobran

#### Scenario: Undoing after the steps (P1)
- **WHEN** `openspec:init` removed the block of an old OpenSpec from a shared file and the person follows the guide to undo
- **THEN** the rollback ends and the file has its original bytes
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: deshacer después de los pasos funciona como dice la guía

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
