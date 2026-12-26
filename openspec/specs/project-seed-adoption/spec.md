# project-seed-adoption Specification

## Purpose
Adopt existing project-owned seed files through explicit target and hash consent while preserving their
bytes. Keep ownership, transaction recovery and runtime activation distinct and verifiable.
## Requirements
### Requirement: Explicit bounded adoption consent
The constructor SHALL report eligible project-owned seed candidates in read-only plans and SHALL adopt
them only through `bootstrap --adopt` or an explicit bounded list of exact target and SHA-256 pairs. A list
SHALL be rejected when it has malformed, duplicate, stale, missing, linked, unknown or non-project targets,
without changing project content.

#### Scenario: Existing software or Unity project without consent
- **WHEN** a folder contains an unregistered project-owned seed, even with the blueprint's bytes
- **THEN** dry-run reports its target and hash as a candidate, keeps a collision and writes nothing

#### Scenario: Reviewed consent matches existing bytes
- **WHEN** the user provides exact target/hash pairs for eligible regular single-link files
- **THEN** the plan shows non-material adoption and registers project ownership with seeded false
- **AND** it preserves every original byte, including package scripts and product-specific files

#### Scenario: Unsafe or unrelated consent
- **WHEN** consent is malformed, refers to a missing path, mismatched hash, link, constructor, overlay or external entry
- **THEN** the operation fails before applying content and provides a recoverable diagnostic

### Requirement: Adoption remains consumer ownership
The constructor SHALL preserve adoption identity across subsequent sync and SHALL NOT interpret adoption
as installation or activation of the dependencies, scripts or workflows described by a seed.

#### Scenario: Repeated operation and consumer edit
- **WHEN** adoption completes and the consumer edits an adopted file before a normal sync
- **THEN** sync preserves the edited bytes and records continued adopted project ownership
- **AND** an unchanged second operation is idempotent

### Requirement: Checked recovery preserves adopted originals
The constructor SHALL retain exact adoption guards in its journal, validate them before new or resumed
material work and before committing state, and reject changed consent or inputs. Rollback SHALL act only
on constructor transaction writes and state, leaving adopted originals untouched.

#### Scenario: Interrupted operation resumes only its reviewed adoption
- **WHEN** a write is interrupted and the same adoption inputs and hashes remain valid
- **THEN** the constructor resumes its material operations with the original adoption guards
- **AND** omitted or altered consent, changed originals or newly introduced links prevent resume

#### Scenario: Rollback after consumer modification
- **WHEN** the consumer requests rollback after adoption or an interrupted installation
- **THEN** existing adopted originals, including later consumer edits, remain untouched
- **AND** installed constructor content and state are recovered under their existing hash contract

### Requirement: One command adopts an existing project
`bootstrap --adopt` SHALL plan, show and apply adoption in one transaction. It SHALL add to `package.json`
only the missing seed scripts, development dependencies and forced versions, keeping every other byte, and
SHALL name each existing file it changes with its number of added and removed lines, and show its diff with
`--diff`. It SHALL stop without writing
when the repository has unsaved changes, `package.json` is invalid, or a target is linked (also as recorded by
Git), read-only, below a file or named with other case. On an installed PEOS it SHALL only complete `package.json`. It SHALL NOT install dependencies.

#### Scenario: Web with its own manifest and lock
- **WHEN** a clean repository with `package.json` and `package-lock.json` runs `bootstrap --adopt`
- **THEN** the manifest gains the missing entries with its indentation, order and line endings intact
- **AND** the lock keeps its bytes and the output names the install command to run next

#### Scenario: Script with the same name
- **WHEN** the project already defines a seed script, dependency or forced version with another value
- **THEN** the project's value stays and the output names it

#### Scenario: Unsafe project
- **WHEN** Git has unsaved changes, `package.json` does not parse, or a target is a link
- **THEN** the command exits with code 2 and writes nothing

#### Scenario: Immediate rollback
- **WHEN** the adoption transaction is rolled back before other edits
- **THEN** every file and folder, including empty ones, matches the original and `git status` is empty
- **AND** that also holds after an interruption, a Git line-ending conversion or an original already restored
  by Git, while a real edit stops the rollback

#### Scenario: Existing files that change (P1) (P2)
- **WHEN** adoption changes `package.json` or adds its block to `AGENTS.md`
- **THEN** the output names them with their line counts in less than 4 KB, and `--diff` shows the lines
- **PRUEBA** `test/short-output.test.mjs` :: bootstrap --adopt cuenta las líneas de lo tuyo que cambia y deja el contenido para --diff

#### Scenario: A file cannot be adopted (P1)
- **WHEN** `bootstrap --adopt --dry-run` finds a conflict
- **THEN** the output names the file and the reason and does not offer to apply the plan
- **PRUEBA** `test/short-output.test.mjs` :: si algo choca al adoptar, lo nombra con su motivo y no ofrece aplicarlo

### Requirement: A foreign lock is never seeded
The constructor SHALL NOT create `package-lock.json`, nor record it as missing, during `bootstrap --adopt` or
when an existing `package.json` is adopted through a list. With pnpm, yarn or bun, `bootstrap --adopt` SHALL
place the tools and their npm lock in `.project-os/toolchain`, add only scripts to the root manifest and omit
the seeded workflow.

#### Scenario: Project without a lock
- **WHEN** a project without `package-lock.json` is adopted and later synced
- **THEN** no lock is created and `sync --check` reports `IN_SYNC`, also after the project creates its own

### Requirement: Human text survives in shared Markdown
When an adopted project already has a Markdown file at a constructor path, the constructor SHALL own only a
delimited block inside it and SHALL keep every byte outside the block. Any other existing constructor path
SHALL remain project-owned and unmanaged, and the output SHALL name it.

#### Scenario: Project with its own AGENTS.md
- **WHEN** adoption or a later sync writes the block
- **THEN** the text outside the block keeps its bytes, and editing it is not drift
- **AND** an edit inside the block is a conflict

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

### Requirement: Installing checks the folders that OpenSpec fills next
When it installs PEOS, the constructor SHALL also check the `skills` folders of each agent that `openspec:init` writes to, with the same rules as a linked folder it writes to itself.

#### Scenario: A linked skills folder and no active skill (P1)
- **WHEN** `.claude/skills` is a link where nothing can be created and `bootstrap --adopt` has nothing of its own to write there
- **THEN** it stops before writing and prints the command that replaces the link; where the system allows it, it completes, and a later `sync` does not stop
- **PRUEBA** `test/half-cuts.test.mjs` :: al instalar también se miran las carpetas que OpenSpec llena después, y luego ya no

