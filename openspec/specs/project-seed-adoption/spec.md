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

