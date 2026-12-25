## ADDED Requirements

### Requirement: A project receives only what someone reads
Bootstrap SHALL install only files that the person, an agent or a tool reads in normal use, and SHALL install a single GitHub workflow with a single job. Path rules and the `project-os` skill SHALL be written only when the project declares a rule or enables a skill.

#### Scenario: A new project (P1)
- **WHEN** bootstrap runs in an empty repository
- **THEN** it has at most 45 files and 175 KB, and a test fails if the seed grows past that
- **PRUEBA** `test/seed.test.mjs` :: un proyecto nuevo no pasa de 45 archivos ni de 175 KB

#### Scenario: A rule or a skill of the project (P1)
- **WHEN** nobody has declared a rule nor enabled a skill, and later someone does
- **THEN** no agent receives an empty one, and `sync` writes the declared one for each agent
- **PRUEBA** `test/seed.test.mjs` :: las reglas por ruta y las skills solo llegan cuando el proyecto escribe o activa una

#### Scenario: A pull request runs one job (P1)
- **WHEN** a pull request is opened
- **THEN** the seeded workflow fails if a managed file, the OpenSpec blocks or the debt registry are not as they should, and validates the open changes only once it is ready
- **PRUEBA** `test/seed.test.mjs` :: el único workflow sembrado también revisa los archivos de PEOS, y un borrador puede tener un cambio a medias

## MODIFIED Requirements

### Requirement: Capability support describes rendering and never claims runtime consumption
The capability matrix SHALL separate what the constructor renders from what has been proven about
consumption. `support` SHALL describe only that the constructor writes a location the harness's own official
documentation lists for that capability, in the documented format, proven by an offline fixture. Startup,
tool listing and authenticated smoke SHALL be recorded as independent signals that accept only
`not-verified` or a redacted opt-in receipt, and a configuration reference MUST NOT satisfy any of them.
The matrix SHALL live only in this repository, and rendering it SHALL mean reading and checking it in its tests: no
project receives it.

#### Scenario: A cell records its runtime signals
- **WHEN** the matrix is rendered
- **THEN** every capability declares startup, tool listing and smoke separately from its configuration
- **AND** none of the three is verified, because the constructor installs no third-party agent and authenticates nothing

#### Scenario: A configuration reference is used as a smoke signal
- **WHEN** a capability declares its fixture identifier as the value of startup, tool listing or smoke
- **THEN** the rendering fails and names the capability and the signal
- **AND** the matrix is not produced with a configuration counted as runtime proof

### Requirement: The core and generated consumer support only declared maintained Node LTS lines
The upstream core and generated consumer SHALL declare the identical Node engine range `^22.22.0 || ^24.18.0 || ^26.13.0`. Core CI SHALL test the exact Node 22 minimum and every other supported line on Ubuntu, Windows and macOS. The generated consumer workflow SHALL run on the recommended line, on Ubuntu. Runtime checks and active compatibility guidance SHALL identify Node 24 as recommended, explain that Node 20 reached EOL on 2026-04-30, and state the next dated support-policy review. A Node line SHALL NOT be included until it is LTS and a policy review approves it; its minimum SHALL NOT precede its first LTS release.

#### Scenario: Supported minimum and recommended runtimes are reported consistently
- **WHEN** the root package, generated package, doctor, CLI and compatibility guidance are inspected
- **THEN** they agree on `^22.22.0 || ^24.18.0 || ^26.13.0`
- **AND** core CI runs Node 22.22.0, 24 and 26 on all three operating systems, and the generated consumer workflow runs Node 24 on Ubuntu

#### Scenario: An active file declares a different range
- **WHEN** a file outside the historical records, the app and the tests states a range other than the one the runtime check enforces
- **THEN** the test suite fails and names that file

#### Scenario: EOL or unsupported Node versions are rejected
- **WHEN** the CLI or doctor evaluates Node 20, Node 21, Node 23, Node 24 below 24.18.0, Node 25, Node 26 below 26.13.0 or Node 27
- **THEN** it reports the runtime as unsupported
- **AND** the CLI recovery names Node 20's 2026-04-30 EOL date and recommends Node 24

#### Scenario: Supported LTS versions satisfy runtime checks
- **WHEN** the CLI or doctor evaluates Node 22.22.0 or later Node 22 patches, Node 24.18.0 or later Node 24 patches, or Node 26.13.0 or later Node 26 patches
- **THEN** it reports the runtime as supported
- **AND** the generated consumer fixture contains the same engine range as the core package

#### Scenario: The support policy approaches its next review
- **WHEN** a maintainer reads the active compatibility policy
- **THEN** it states that support follows upstream Node LTS status and the minimum advances when a supported line reaches EOL
- **AND** it provides 2027-04-30, the scheduled EOL of Node 22, as the next review checkpoint, explicitly requiring confirmation of the current official schedule before changing the supported range

### Requirement: Preserve canonical path selection
The constructor SHALL render each canonical path rule separately for Claude Code, Cursor and GitHub
Copilot with the documented selector and matching body. It SHALL NOT generate an aggregate or index of
those rules in a file that is always loaded. When the project declares rules, `AGENTS.md` SHALL direct agents
without path selection to the canonical source, without claiming enforced selection.

#### Scenario: A documentation-only rule is installed
- **WHEN** a rule declares documentation globs
- **THEN** each supported surface contains those globs and only that rule's instructions
- **AND** its conditional selector is not overridden by unconditional application

#### Scenario: A rule is removed or changed
- **WHEN** sync compares canonical rules with prior managed state
- **THEN** it retires unchanged owned files, reports conflicts for user modifications and remains idempotent
- **AND** transaction rollback restores the preceding owned outputs

## REMOVED Requirements

### Requirement: A retired capability target resolves to its replacement without rewriting consumer state
**Reason**: P1: ningún proyecto recibe ya la matriz, así que no hay copias viejas que traducir.
**Migration**: `upgrade` borra la copia que nadie editó y deja la editada, que ya no se lee.
