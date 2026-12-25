## MODIFIED Requirements

### Requirement: One command adopts an existing project
`bootstrap --adopt` SHALL plan, show and apply adoption in one transaction. It SHALL add to `package.json`
only the missing seed scripts, development dependencies and forced versions, keeping every other byte, and
SHALL name each existing file it changes with its number of added and removed lines, and show its diff with
`--diff`. It SHALL stop without writing
when the repository has unsaved changes, `package.json` is invalid, or a target is linked (also as recorded by
Git), read-only, below a file or named with other case. On an installed PEOS it SHALL only complete `package.json`. It SHALL NOT install dependencies.

#### Scenario: Web with its own manifest and lock (P1)
- **WHEN** a clean repository with `package.json` and `package-lock.json` runs `bootstrap --adopt`
- **THEN** the manifest gains the missing entries with its indentation, order and line endings intact
- **AND** the lock keeps its bytes and the output names the install command to run next
- **PRUEBA** `test/adopt-existing-web.test.mjs` :: una web de Vite con lock adopta PEOS en un paso y vuelve byte a byte

#### Scenario: Script with the same name (P1)
- **WHEN** the project already defines a seed script, dependency or forced version with another value
- **THEN** the project's value stays and the output names it
- **PRUEBA** `test/adopt-existing-web.test.mjs` :: la CLI muestra plan, avisos y siguiente paso, y limita --adopt a bootstrap

#### Scenario: Unsafe project (P1)
- **WHEN** Git has unsaved changes, `package.json` does not parse, or a target is a link
- **THEN** the command exits with code 2 and writes nothing
- **PRUEBA** `test/adopt-existing-web.test.mjs` :: los casos inseguros se detienen sin escribir nada

#### Scenario: Immediate rollback (P1)
- **WHEN** the adoption transaction is rolled back before other edits
- **THEN** every file and folder, including empty ones, matches the original and `git status` is empty
- **AND** that also holds after an interruption, a Git line-ending conversion or an original already restored
  by Git, while a real edit stops the rollback
- **PRUEBA** `test/adopt-existing-web.test.mjs` :: rollback termina aunque el original ya haya vuelto o la operación se haya cortado

#### Scenario: Existing files that change (P1) (P2)
- **WHEN** adoption changes `package.json` or adds its block to `AGENTS.md`
- **THEN** the output names them with their line counts in less than 4 KB, and `--diff` shows the lines
- **PRUEBA** `test/short-output.test.mjs` :: bootstrap --adopt cuenta las líneas de lo tuyo que cambia y deja el contenido para --diff

#### Scenario: A file cannot be adopted (P1)
- **WHEN** `bootstrap --adopt --dry-run` finds a conflict
- **THEN** the output names the file and the reason and does not offer to apply the plan
- **PRUEBA** `test/short-output.test.mjs` :: si algo choca al adoptar, lo nombra con su motivo y no ofrece aplicarlo
