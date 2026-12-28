# Runtime

## Purpose

Definir el bootstrap universal, los límites de ownership y el diagnóstico read-only que mantienen el
entorno reproducible sin elegir ni sobrescribir decisiones del producto.
## Requirements
### Requirement: Bootstrap separates universal core from product

Bootstrap SHALL install only universal governance, SDD, harness, documentation, quality and debt-control
assets. It SHALL NOT select product frameworks, databases, cloud or conditional profiles.

#### Scenario: Empty repository is bootstrapped

- **WHEN** a supported exact package version runs bootstrap
- **THEN** the universal core and empty debt state are installed transactionally
- **AND** a second run produces no unexpected drift

### Requirement: Ownership prevents silent overwrite

Every managed target SHALL declare constructor, human-overlay, project or external OpenSpec ownership.
Human or project content SHALL be preserved unless an explicit migration validates the expected hash.
The recorded hash of a file that is not constructor-owned SHALL NOT count as repository drift while the file
exists. A missing seeded file SHALL be drift until a sync accepts it, and an edit to a configuration or
harness source SHALL remain drift when it changes the configuration or the rendered output. Comparing an
installed constructor-owned file with its recorded or desired content SHALL treat CRLF and LF as equal and
SHALL treat every other byte difference as an edit.

#### Scenario: A managed file was edited

- **WHEN** sync detects an unexpected human hash
- **THEN** it reports a conflict before any write
- **AND** provides recovery

#### Scenario: A project-owned file was edited

- **WHEN** a dependency is installed or the README is edited after bootstrap
- **THEN** `sync --check` reports `IN_SYNC` with exit code 0 and doctor passes `harness.parity`
- **AND** an additional edit to `AGENTS.md` is reported as a conflict on that file only

#### Scenario: A seeded project file was removed

- **WHEN** a seeded project file such as `.project-os/debt/config.json` is deleted
- **THEN** `sync --check` reports `DRIFT` with exit code 1 and doctor fails `harness.parity`
- **AND** a mutating sync accepts the removal without restoring the file

#### Scenario: Git checks out the repository with CRLF

- **WHEN** a clone or worktree is created with `core.autocrlf=true`, with or without a project `.gitattributes`
- **THEN** `sync --check` reports no conflicts and exits with code 0, and doctor passes `harness.parity`
- **AND** an edited constructor-owned file is still reported as a conflict

### Requirement: Doctor is read-only and truthful

Doctor SHALL classify every check as PASS, FAIL, WARN or SKIP. Its JSON result SHALL carry each one with cause and recovery; its text SHALL count them all and show cause, evidence and recovery of every FAIL and WARN. It
SHALL NOT install, repair, authenticate, update or reindex.

#### Scenario: A configured tool cannot authenticate

- **WHEN** authenticated smoke is required and fails
- **THEN** doctor does not infer PASS from configuration or process startup
- **AND** reports the profile-appropriate failure status
- **PRUEBA** `test/one-line.test.mjs` :: doctor conserva el fallo autenticado aunque el arranque pase (P4)
- **PRUEBA** `test/one-line.test.mjs` :: un aviso o un fallo sale entero, y lo que está bien solo se cuenta (P4)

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
- **PRUEBA** `test/harness-capabilities.test.mjs` :: ninguna señal de runtime está declarada como verificada

#### Scenario: A configuration reference is used as a smoke signal
- **WHEN** a capability declares its fixture identifier as the value of startup, tool listing or smoke
- **THEN** the rendering fails and names the capability and the signal
- **AND** the matrix is not produced with a configuration counted as runtime proof

### Requirement: A rendered cell cites a dated official source, a fixture and a visible fallback
A `native` or `generated` capability SHALL declare a minimum version, an official https source with an ISO
consultation date, a configuration reference to an existing fixture, at least one consuming surface, a
visible fallback and a written degradation. A `documented` or `unsupported` capability SHALL keep a visible
fallback and MUST NOT claim a fixture as its configuration proof. A missing element SHALL fail the rendering
instead of degrading silently.

#### Scenario: A cell claims support without a dated source
- **WHEN** a capability declares native or generated support with no source or no consultation date
- **THEN** the rendering fails and lists the missing elements
- **AND** the matrix is not produced with an undated claim

#### Scenario: A cell claims support without a fixture
- **WHEN** a capability declares native or generated support while its configuration is not applicable
- **THEN** the rendering fails
- **AND** the capability must be degraded explicitly instead of asserted

#### Scenario: A degraded cell loses its fallback
- **WHEN** a documented or unsupported capability declares no fallback
- **THEN** the rendering fails and names the capability
- **AND** an unsupported surface never loses its visible fallback

### Requirement: A native cell may not hide a surface that cannot consume its target
Each capability SHALL declare which official surfaces of its harness consume the target and which do not. A
`native` capability MUST NOT exclude any official surface of its own harness. When surfaces diverge, the
capability SHALL be `generated`, SHALL name the excluded surfaces, and the generated matrix SHALL publish
that divergence.

#### Scenario: A harness surface has no versioned repository file
- **WHEN** one surface of a harness reads the repository target and another is configured only outside the repository
- **THEN** the capability is generated, names the excluded surfaces and keeps its fallback
- **AND** a single generic row cannot present the harness as uniformly supported

#### Scenario: A native cell excludes an official surface
- **WHEN** a capability declares native support while listing unsupported surfaces
- **THEN** the rendering fails and lists the excluded surfaces
- **AND** the capability must drop to generated to keep the divergence visible

### Requirement: A candidate harness stays unsupported until it meets the same contract
A harness outside the supported set SHALL be evaluated in an isolated candidate fixture and SHALL remain
unsupported until it declares, for each capability, a renderer target, a dated official source, a minimum
version, an existing fixture, a visible fallback and a written degradation. Resemblance to an already
supported surface MUST NOT promote a capability, and a candidate MUST NOT appear in the supported matrix.

#### Scenario: A candidate reads an instruction file the constructor already writes
- **WHEN** a candidate harness consumes a surface that a supported harness also consumes
- **THEN** the candidate stays unsupported and the shared surface does not promote any of its capabilities
- **AND** the candidate does not appear among the supported harnesses

#### Scenario: A candidate meets every promotion requirement
- **WHEN** a candidate declares renderer, dated source, minimum version, fixture, fallback and degradation for every capability
- **THEN** the promotion contract reports it as promotable with no blockers
- **AND** the contract is reachable rather than impossible by construction

### Requirement: The OPSX check refuses a published capability without a redacted Purpose
The read-only OPSX check SHALL inspect every published capability under `openspec/specs/*/spec.md` and SHALL report `FAIL` when a capability declares no `## Purpose` section, declares it empty, or keeps the text that `openspec archive` seeds there.
Capabilities that already lacked it when the project adopted the constructor, according to its Git history, SHALL be a single `WARN` line instead; without that history they SHALL fail.
When the specs tree exists and cannot be read, it SHALL fail closed instead of reporting zero capabilities. When the repository has published no capability yet, it SHALL report `SKIP` and MUST NOT infer a passing verdict. It SHALL NOT inspect the deltas under `openspec/changes/**`, which legitimately declare no Purpose.
Every failure recovery SHALL name the offending spec file and what to write in it. The upstream documentation gate and the OPSX check SHALL derive this verdict from a single published module, so a consumer never receives a divergent copy.

#### Scenario: An archived capability keeps the seeded text
- **WHEN** a bootstrapped repository archives a change and runs the read-only OPSX check
- **THEN** the check fails and names that capability's spec file
- **AND** the recovery states that the seeded text under `## Purpose` must be replaced by the capability's own contract

#### Scenario: A published capability declares no Purpose
- **WHEN** a capability spec has no `## Purpose` section or leaves it empty
- **THEN** the check fails for that capability alone
- **AND** every other published capability keeps its own verdict

#### Scenario: The specs tree exists and cannot be read
- **WHEN** the specs root or an individual capability spec cannot be read
- **THEN** the check fails closed and names the unreadable path
- **AND** it does not report a passing verdict inferred from zero capabilities

#### Scenario: The repository has published no capability yet
- **WHEN** the repository has no specs root, or a specs root with no capability inside
- **THEN** the check reports `SKIP` and states that nothing has been published
- **AND** the read-only command reports no failure it cannot substantiate

#### Scenario: Change deltas stay outside the gate
- **WHEN** an active change declares delta specs under `openspec/changes/**` without a Purpose
- **THEN** the check ignores those deltas
- **AND** only published capabilities are inspected

#### Scenario: The capabilities are older than the adoption (P1)
- **WHEN** an adopted project already had capabilities without a Purpose and later publishes another one
- **THEN** the old ones are one warning line that does not fail the check, and the new one fails, as does an old one that loses its Purpose later
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: las specs de antes de PEOS sin Purpose son un solo aviso; las nuevas siguen fallando
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: en un proyecto que nació con PEOS ninguna spec cuenta como vieja
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: el workflow sembrado no nace en rojo por specs de antes y sigue revisando los cambios

### Requirement: Official workflow generation is independent of host preferences
The local wrapper SHALL isolate global OpenSpec configuration and global Codex prompt output during init and update, with core/both defaults. It SHALL preserve the user's global settings and remove only its own temporary directory. Other commands SHALL remain free of this generation-only mutation.

#### Scenario: Commands-only host
- **WHEN** the host config selects commands-only delivery
- **THEN** the official generator invoked by the wrapper SHALL still emit required repository skills and commands without writing host prompts

### Requirement: OPSX checks preserve official ownership
The CLI SHALL check official generated workflow ownership, hashes and published spec Purpose against an explicit target without generating or modifying workflows. Missing ownership, drift, unreadable specs or unresolved Purpose SHALL fail with recovery. An empty capability tree SHALL remain SKIP for Purpose.

#### Scenario: Upstream invocation
- **WHEN** a contributor needs to check consumer OPSX artifacts
- **THEN** documentation SHALL require an explicit consumer target and the upstream SHALL NOT expose a default script that targets its own incompatible layout

### Requirement: Doctor distinguishes obligations from consumer shape
Every doctor result SHALL expose category and applicability. An explicitly declared upstream with the package identity SHALL skip consumer-shape checks and retain the original observation; it SHALL continue checking its published obligations. Consumers SHALL retain applicable layout checks.

#### Scenario: Upstream missing readiness manifest
- **WHEN** upstream lacks its Product OS manifest
- **THEN** github.project SHALL fail while consumer-only layout checks remain SKIP

#### Scenario: Consumer missing layout
- **WHEN** a consumer lacks managed state or a constructor workflow
- **THEN** its applicable checks SHALL fail

### Requirement: Structural verification has an opt-in evidence path
Doctor SHALL accept independent GitNexus and CodeGraph receipts only when codeIndexable is explicitly enabled and a receipt is opted in, successful, recent and bound to the configuration hash. It SHALL never install, start or index a tool.

#### Scenario: Valid and missing receipts
- **WHEN** one tool has valid evidence and the other has none
- **THEN** the first SHALL pass and the other SHALL fail without borrowing its evidence

#### Scenario: Disabled policy
- **WHEN** indexing is not enabled
- **THEN** the checks SHALL skip with a policy explanation that does not assert absence of source code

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

#### Scenario: A rule contains an unsafe identifier or unrepresentable selector
- **WHEN** the constructor plans rendering
- **THEN** it rejects the input before writing any file instead of broadening the scope

### Requirement: The core and generated consumer support only declared maintained Node LTS lines
The upstream core and generated consumer SHALL declare the identical Node engine range `^22.22.0 || ^24.18.0 || ^26.13.0`. Core CI SHALL test the exact Node 22 minimum and every other supported line on Ubuntu and Windows in each pull request, and also on macOS for each commit of `main`. The release workflow SHALL stop before packing unless that run passed for the commit of the tag. The generated consumer workflow SHALL run on the recommended line, on Ubuntu. Runtime checks and active compatibility guidance SHALL identify Node 24 as recommended, explain that Node 20 reached EOL on 2026-04-30, and state the next dated support-policy review. A Node line SHALL NOT be included until it is LTS and a policy review approves it; its minimum SHALL NOT precede its first LTS release.

#### Scenario: Supported minimum and recommended runtimes are reported consistently
- **WHEN** the root package, generated package, doctor, CLI and compatibility guidance are inspected
- **THEN** they agree on `^22.22.0 || ^24.18.0 || ^26.13.0`
- **AND** core CI runs Node 22.22.0, 24 and 26 on Ubuntu and Windows in a pull request and on all three operating systems on `main`, and the generated consumer workflow runs Node 24 on Ubuntu
- **PRUEBA** `test/runtime-support.test.mjs` :: manifests, lockfiles and seeded metadata declare the enforced range
- **PRUEBA** `test/runtime-support.test.mjs` :: core CI runs every line on three systems and the seeded workflow runs the recommended one

#### Scenario: A pull request does not wait for macOS (P1)
- **WHEN** core CI runs for a pull request
- **THEN** the suite runs on Ubuntu and Windows with every supported Node line and on no macOS machine
- **PRUEBA** `test/runtime-support.test.mjs` :: core CI runs every line on three systems and the seeded workflow runs the recommended one

#### Scenario: macOS stops running on main
- **WHEN** the core CI matrix no longer includes macOS for a commit of `main`, CI no longer runs for each of them, or the matrix misses a Node line or a half of the Windows suite
- **THEN** `check:workflows` fails and says which systems every Node line must run on
- **PRUEBA** `test/supply-chain.test.mjs` :: en Windows la CI corre las dos mitades de la suite con cada Node

#### Scenario: A commit that never ran on macOS cannot be released
- **WHEN** the release workflow receives a tag whose commit has no successful CI run from `main`, or it cannot ask GitHub
- **THEN** it stops before packing and says what to wait for
- **AND** `check:workflows` fails if that step is removed, moved after packing or accepts the run of a pull request
- **PRUEBA** `test/supply-chain.test.mjs` :: publicar exige la corrida de main de ese commit, la única con macOS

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

### Requirement: Read-only sync distinguishes package provenance from repository drift

`sync --check` SHALL report `PROVENANCE_MISMATCH` instead of `DRIFT` when the only difference in tracked state metadata is `packageHash`, and the saved and observed package version, blueprint hash, configuration hash, active profiles and state format match. This result SHALL exit with code 0, identify the saved and observed `packageHash`, and SHALL NOT propose operations or mutate the consumer. File, configuration or any other tracked state difference SHALL remain `DRIFT` with exit code 1. The plan SHALL expose changed metadata fields and saved/observed values in both human-readable and JSON output.

#### Scenario: Only package provenance differs

- **WHEN** a consumer has no file or configuration drift and `sync --check` observes only a different `packageHash` from a CLI with the same version, blueprint, configuration, active profiles and state format
- **THEN** the result is `PROVENANCE_MISMATCH` with exit code 0
- **AND** the plan reports `packageHash` with its saved and observed values
- **AND** it contains no proposed operations and does not change the target

#### Scenario: A managed file has drifted alongside a provenance difference

- **WHEN** a consumer file differs from its managed state and `sync --check` also observes a different `packageHash`
- **THEN** the result remains `DRIFT` with exit code 1
- **AND** the plan identifies the file operation and the `packageHash` state difference

#### Scenario: Active profiles differ

- **WHEN** `sync --check` observes a different active-profile list from the value saved in consumer state
- **THEN** the result is `DRIFT` with exit code 1
- **AND** human and JSON output name `activeProfiles` and include both values

#### Scenario: A state-only field differs

- **WHEN** `sync --check` observes a difference in `blueprintHash`, `configurationHash` or `stateFormatVersion`
- **THEN** human and JSON output name each changed field and include its saved and observed values
- **AND** the check does not describe the difference only as `state=update`

#### Scenario: The project-level check runs against provenance mismatch

- **WHEN** `npm run project-os:check` encounters only a package provenance mismatch
- **THEN** the sync check exits successfully and the remaining read-only checks continue
- **AND** an actual repository drift still makes the project-level check fail

### Requirement: Read-only consumer checks skip the identified upstream

The constructor SHALL return an explicit `SKIP` result with exit code 0, no plan, and no mutation when
`sync --check` or `upgrade --check` targets a repository whose `.project-os/repository-governance.json`
declares `repositoryKind: upstream` and whose `package.json` name exactly matches the constructor package.
The result SHALL state that the upstream does not consume the generated consumer layout and direct validation
to a consumer fixture. This applicability result SHALL NOT change any active profile data.

#### Scenario: Both upstream identity signals match

- **WHEN** `sync --check` or `upgrade --check` runs against the declared upstream repository
- **THEN** the result has `status: SKIP`, exit code 0, `mutationPerformed: false`, and no plan
- **AND** the output explains that the upstream does not consume the generated layout

#### Scenario: Only one upstream identity signal matches

- **WHEN** the repository-kind marker is absent or the package identity does not match
- **THEN** the command follows normal consumer validation
- **AND** a divergent profile selection returns `PROJECT_OS_PROFILE_SELECTION_DRIFT` with the configured and canonical profile IDs

#### Scenario: A read-only command checks a consumer with equal profiles

- **WHEN** a consumer's configured and canonical active-profile lists agree
- **THEN** the existing check builds its normal read-only plan and reports its established status

#### Scenario: A mutating command targets the upstream

- **WHEN** `sync --dry-run`, `sync` apply, or `upgrade --apply` targets the declared upstream repository
- **THEN** the command does not use the read-only applicability skip
- **AND** any profile-selection mismatch fails before writes

#### Scenario: The upstream's active profile choices remain unchanged

- **WHEN** the read-only checks return `SKIP`
- **THEN** the upstream profile catalog and blueprint consumer defaults remain byte-for-byte unchanged

### Requirement: Upstream doctor failures have an issue-backed exact baseline

The upstream repository SHALL keep a versioned baseline of accepted doctor failures. The baseline checker
SHALL run the read-only doctor against the current repository and SHALL compare the complete set of live
`FAIL` check IDs and profiles with the baseline. Every baseline entry SHALL identify a positive tracking
issue. `npm run check` SHALL fail when a live failure is absent from the baseline, a baseline entry still
fails after being removed, a baseline row no longer corresponds to a live failure, or the GitHub Project
receipt is missing, expired, altered or foreign. The check SHALL NOT query GitHub or mutate the baseline.

#### Scenario: The live doctor matches the accepted baseline

- **WHEN** the upstream doctor returns exactly the issue-backed failures in the baseline
- **THEN** the baseline gate passes
- **AND** it reports that the observation was read-only and offline

#### Scenario: A new doctor failure appears

- **WHEN** the doctor adds a `FAIL` whose check ID/profile pair is absent from the baseline
- **THEN** `npm run check` fails and names the new check and its cause
- **AND** the baseline is not automatically extended

#### Scenario: An unresolved failure is removed from the baseline

- **WHEN** a baseline entry is removed while the doctor still reports that failure
- **THEN** the exact-set comparison fails
- **AND** it explains that the doctor result must be fixed before retiring the baseline entry

#### Scenario: A baseline entry is stale or ambiguous

- **WHEN** an entry duplicates another ID, omits its issue reference, or no longer appears as a live failure
- **THEN** validation fails closed and identifies the invalid or obsolete entry

#### Scenario: The GitHub Project receipt stops being valid (P1)

- **WHEN** the receipt is missing, expired, altered or belongs to another Project
- **THEN** `npm run check` fails and says why
- **PRUEBA** `test/upstream-doctor-baseline.test.mjs` :: un recibo de GitHub Project ausente, vencido, alterado o ajeno sigue fallando sin el comando freshness (P1)

### Requirement: The upstream GitHub Project receipt declares a bounded fixed renewal procedure

The upstream `github.project` receipt SHALL contain a config-bound PASS, canonical `issuedAt` and
`expiresAt`, and the exact read-only GitHub Project view command used to regenerate it. The validity window
SHALL be positive and at most 180 days. `doctor` SHALL validate those fields, the size and the location of
the receipt, but SHALL NOT run the command or claim it proves access after `expiresAt`.

#### Scenario: The current manual smoke matches the declared Project

- **WHEN** a person runs the fixed read-only Project view and verifies the configured owner and title
- **THEN** they may record a minimal receipt with the observed timestamp and the bounded expiry
- **AND** the receipt contains no token or issue/item content

#### Scenario: The receipt has a wrong, missing or overlong renewal command

- **WHEN** `doctor` validates an upstream GitHub Project receipt whose renewal command is not the fixed
  read-only command
- **THEN** `github.project` remains `FAIL` with an actionable cause
- **AND** neither doctor nor CI attempts to execute it
- **PRUEBA** `test/doctor.test.mjs` :: el recibo de GitHub Project del upstream rechaza forma, fechas, secreto, comando y enlace fuera de lo fijo

#### Scenario: Doctor validates an expired or current receipt

- **WHEN** doctor inspects a structurally valid receipt with current or expired `expiresAt`
- **THEN** it reports only the validity result for the configured Project
- **AND** the receipt and target files remain byte-for-byte unchanged

### Requirement: One command activates or deactivates a technical profile

`project-os profile enable <id>` and `profile disable <id>` SHALL update every file that declares the active profiles and synchronize the project. It SHALL keep their indentation and line endings, and SHALL list what it created and updated. When synchronization cannot be applied, the command SHALL fail and leave those files byte-for-byte as they were. A profile declared in only one file SHALL count as active, and the messages for that mismatch and for a rollback that leaves one SHALL name the command that resolves it. It SHALL NOT edit `package.json` or install dependencies, and SHALL reject unknown and core profiles.

#### Scenario: The web profile is enabled in a new project

- **WHEN** a bootstrapped project with its tools installed runs `profile enable ui`
- **THEN** the command, `sync --check` and `doctor` exit 0, and repeating the command changes nothing

#### Scenario: Synchronization finds a conflict

- **WHEN** a managed file was edited by hand and the user runs `profile enable ui`
- **THEN** the command fails naming that file and the profile remains inactive

#### Scenario: The profile is disabled

- **WHEN** the user runs `profile disable ui` after enabling it
- **THEN** both files declare the same content as before activation and project-owned files are preserved

### Requirement: Doctor reports the project's own commands for an active profile

For an active technical profile whose catalog entry lists `projectScripts`, `doctor` SHALL return `PASS` when the root `package.json` declares all of them and `WARN` otherwise, naming the missing scripts and the fix. It SHALL prefer the project's list over the packaged one and SHALL state that it did not run them. An active profile without that list SHALL be `SKIP` and named under the verdict. Activating a profile SHALL NOT by itself produce `FAIL`; a profile catalog that exists and cannot be read SHALL.

#### Scenario: The project has no test script

- **WHEN** `ui` is active and `package.json` has no `test` script, or only the placeholder written by `npm init`
- **THEN** `profile.ui` is `WARN`, names `test` and explains how to add it

#### Scenario: Doctor cannot check the profile

- **WHEN** `auth-security` is active
- **THEN** `profile.auth-security` is `SKIP` and states that its requirements were not verified

### Requirement: The web profile seeds an optional browser check

Activating `ui` SHALL seed the project-owned `.project-os/web-check.mjs`; a bootstrap without that profile SHALL NOT. It SHALL require the site's address, open that address's path or else every route the project declares, at 360 and 1280 px, and print the final URL and title of each page. It SHALL exit 1 on horizontal overflow, console errors, uncaught exceptions, or serious or critical axe violations, and SHALL print without failing the content that may be clipped and what axe left undecided. It SHALL exit 2, never 0, when it could not check, including an empty page or one that does not respond in time, and SHALL leave no browser running. It SHALL state what it does not test. It SHALL save a screenshot per route and width in a folder that Git ignores and print its path. Playwright and axe SHALL remain dependencies of the project.

#### Scenario: A page overflows on a phone

- **WHEN** a declared route is wider than 360 px, even if the page hides its horizontal scrollbar
- **THEN** the check exits 1 and names the route, the width and the overflowing element

#### Scenario: The page cannot be judged

- **WHEN** the address is missing, the page shows no text or images, or its script never yields
- **THEN** the check exits 2, says why and closes the browser

#### Scenario: Playwright or axe is missing

- **WHEN** the project has not installed one of them
- **THEN** the check prints the exact install command, installs nothing and exits 2

### Requirement: Seeded instructions stay short and reach each agent once

The seeded `AGENTS.md` SHALL be at most 5120 bytes and SHALL contain working instructions, not the
harness capability matrix. A spec written as it says SHALL pass strict validation. Seeded text SHALL remain true after the project has code: it SHALL NOT declare
a bootstrap stage nor forbid product decisions, except in guides named for the first day. `CLAUDE.md`
SHALL contain only the `@AGENTS.md` import. An agent whose official documentation declares that it reads
`AGENTS.md` SHALL NOT receive another copy. A surface that does not read it SHALL receive a pointer. The
capability matrix SHALL remain available as JSON.

#### Scenario: A new project is bootstrapped
- **WHEN** bootstrap runs on an empty repository
- **THEN** `AGENTS.md` is at most 5120 bytes and `CLAUDE.md` equals `@AGENTS.md`
- **AND** no instruction line appears in two files that the same agent always loads
- **AND** every link resolves and every npm script it names exists in the seeded manifest
- **AND** no file that an agent always loads contains the capability matrix, which stays complete in JSON
- **AND** the harness contract fails if a section or a prohibition of the guide is missing

#### Scenario: The project denies an action the guide only asks about
- **WHEN** `.project-os/permissions.json` denies a command that the seed does not deny
- **THEN** `AGENTS.md` names that command as forbidden and states that the file prevails over its lists

#### Scenario: The project already has code
- **WHEN** an agent reads the seeded instructions, rules, skills and engineering documents
- **THEN** no sentence states that discovery, a framework or an application is still missing
- **AND** a configuration validates with the `stage` that 1.0.0 wrote or without it

### Requirement: A run cut before its journal does not block the next command
A transaction folder with neither `journal.json` nor `backups` SHALL be ignored and kept. A folder with
backups but no journal, or with an unreadable journal, SHALL stop the command and name the folder and the
recovery. `doctor` and `rollback` SHALL apply the same rule.

#### Scenario: The process dies while saving the first journal
- **WHEN** the next `sync`, `upgrade` or `profile enable` runs
- **THEN** it works and `doctor` reports no broken transaction
- **AND** an incomplete transaction next to that folder is still reported

#### Scenario: Backups without a journal or a half-written journal
- **WHEN** any of those commands runs
- **THEN** it writes nothing and exits with code 2
- **AND** following its advice unblocks the command

### Requirement: A cut OPSX adaptation leaves a working next step
`opsx-adapt` and `opsx-check` SHALL ignore and keep a transaction folder without `journal.json`, even with
backups. When a run cannot be reverted, `opsx-adapt` SHALL change nothing and name the folder to move.

#### Scenario: The process dies before the journal is saved
- **WHEN** `opsx-adapt` runs again
- **THEN** it completes, leaves no temporary files in project folders and `opsx-check` passes
- **AND** an incomplete transaction next to that folder is still recovered

#### Scenario: The journal is unreadable, a backup is damaged or a file was edited
- **WHEN** `opsx-adapt` runs
- **THEN** it exits with code 2 and writes nothing
- **AND** following its advice leaves `opsx-check` passing and keeps the edit

### Requirement: Readiness trusts results, not declarations
Before propose, the CLI SHALL require four facts: the request, the scope, the criteria (or scenarios already written) and what is excluded. It SHALL read them from an open GitHub issue or from the `proposal.md` of a change, and the second source SHALL NOT need a remote or GitHub. Before archive, it SHALL require a passing change gate closure that ran the project's checks, strict OpenSpec validation, WHEN and THEN in every scenario, no unmarked or unreadable task when `tasks.md` has text, and no serious open debt; it SHALL require a written `design.md` only when a path in the diff of the change belongs to data, access or money. It SHALL judge the requested change and SHALL NOT fail because another one is only proposed. It SHALL choose the commit to compare with and report it: where the branch left the main branch or, for work already there, the commit before the proposal was first added. A request that was recorded and disappeared, or that only the main branch holds, SHALL fail. A changed or discarded request, a removed test or a changed check script SHALL fail before it is committed and, once committed, SHALL be a warning that asks the person and shows what there was and what there is. A change that is archived or has no `proposal.md` SHALL fail. A declaration SHALL NOT count as evidence, except a test cited as manual, which SHALL remain visible as a warning. A literal credential in any Markdown file of the change or in the issue SHALL fail in both phases. It SHALL NOT write files or execute commands supplied by an issue or a change.

#### Scenario: A change without work is closed (P2)
- **WHEN** a payments change has no code, declares itself documentation and fills every former field with «x»
- **THEN** readiness archive SHALL fail and name what is missing
- **PRUEBA** `test/readiness/close.test.mjs` :: el cambio inventado de pagos no se puede cerrar

#### Scenario: A normal change is closed (P1)
- **WHEN** a change has a proposal, specs and completed tasks, every scenario cites an existing test and the project scripts pass
- **THEN** readiness archive SHALL pass without asking for any other file
- **PRUEBA** `test/readiness/close.test.mjs` :: un cambio normal se cierra con proposal, specs y tasks

#### Scenario: A sensitive change has no design (P2)
- **WHEN** a path in the diff of the change belongs to data, access or money and `design.md` is absent, empty or still the unfilled template
- **THEN** readiness archive SHALL fail and name the file that made it necessary
- **PRUEBA** `test/readiness/design.test.mjs` :: design.md solo se exige si el diff toca datos, acceso o dinero

#### Scenario: The change is already archived (P2)
- **WHEN** the active folder of the change does not exist or has no `proposal.md`
- **THEN** readiness archive SHALL fail and, if it was archived, say that closing goes first
- **PRUEBA** `test/readiness/close.test.mjs` :: un cambio archivado, vacío o sin proposal.md no se puede cerrar

#### Scenario: The work is already on the main branch (P1)
- **WHEN** the change is committed on the main branch, with or without later commits
- **THEN** readiness archive SHALL compare with the commit before the change, SHALL close it when it is finished and SHALL fail if unrequested code came after that commit
- **PRUEBA** `test/readiness/compared-with.test.mjs` :: en la rama principal se compara desde que empezó el cambio y nadie elige la base

#### Scenario: The person changed their mind (P1)
- **WHEN** a request was changed or discarded, a test was removed or a check script changed
- **THEN** readiness archive SHALL fail while it is not committed and SHALL pass with a visible warning once it is, in a branch and on the main branch
- **PRUEBA** `test/readiness/person.test.mjs` :: lo que cambia un pedido, un límite, una prueba o un comando frena sin commit y con commit queda a la vista

#### Scenario: A request disappears (P2)
- **WHEN** a request recorded in any commit of the change is no longer in its proposal
- **THEN** readiness archive SHALL fail and say to restore the line, marked as discarded if it is no longer wanted
- **PRUEBA** `test/readiness/person.test.mjs` :: un pedido que desaparece impide cerrar aunque tenga commit, y el mensaje dice cómo salir

#### Scenario: The main branch holds a newer request (P2)
- **WHEN** a person added a request on the main branch and the branch does not have it
- **THEN** readiness archive SHALL fail until the main branch is merged
- **PRUEBA** `test/readiness/person.test.mjs` :: un pedido que la persona agregó en la rama principal impide cerrar hasta traerlo

#### Scenario: Another change is only proposed (P1)
- **WHEN** the branch also holds a second change that has a proposal but no scenarios or code
- **THEN** the finished change SHALL close and the second one SHALL still fail on its own
- **PRUEBA** `test/readiness/compared-with.test.mjs` :: otro cambio solo propuesto en la misma rama no impide cerrar

#### Scenario: A repository has no remote (P1)
- **WHEN** the four facts are in `proposal.md` and neither a remote nor `gh` is available
- **THEN** readiness propose SHALL pass
- **PRUEBA** `test/readiness/propose.test.mjs` :: un repositorio sin remoto propone con --change

#### Scenario: An issue uses the former metadata (P3)
- **WHEN** an open issue carries the former 16-field block and its headings do not state the four facts
- **THEN** readiness propose SHALL take them from the block and SHALL still require its declared dependencies to be closed
- **PRUEBA** `test/readiness/propose.test.mjs` :: un issue con los 16 campos sigue sirviendo

#### Scenario: A person left a decision pending (P2)
- **WHEN** the former block marks the cost and license review or an intervention as `pending`
- **THEN** readiness propose SHALL fail and name what remains to be decided
- **PRUEBA** `test/readiness/propose.test.mjs` :: lo que una persona dejó pendiente en el issue frena la propuesta

#### Scenario: A credential is written outside the four facts (P2)
- **WHEN** a manual test, a note or any other text contains a literal credential
- **THEN** both phases SHALL fail with its file and line, and no output SHALL repeat it
- **PRUEBA** `test/readiness/propose.test.mjs` :: una clave en cualquier texto del cambio o del issue falla y no se imprime

#### Scenario: A change was opened with the former files (P3)
- **WHEN** a change contains `readiness.json` but its proposal has no requests or scope
- **THEN** readiness archive SHALL fail and explain how to convert it, and SHALL pass once converted without deleting the former files
- **PRUEBA** `test/readiness/close.test.mjs` :: un cambio con el formato anterior se convierte y se cierra

#### Scenario: Ordinary text resembles a template or a secret (P1)
- **WHEN** a fact mentions a form placeholder, an element in backticks or a password rule
- **THEN** readiness SHALL accept it, while unfilled template text and literal credentials SHALL fail without echoing the credential
- **PRUEBA** `test/readiness/propose.test.mjs` :: distingue texto normal de plantillas sin rellenar y claves pegadas

### Requirement: Planning commands name every file and leave the content to --diff
`bootstrap`, `sync` and `upgrade` SHALL print, when checking and when applying, how many files they create, change, delete and keep and the name of each one, grouped by folder, instead of its content; for a skill, the name of its folder. Conflicting files SHALL show their full path, and no name SHALL be omitted or able to imitate another line. The output SHALL stay under 4 KB in a clean project and under 5 KB in any other. Before writing it SHALL mention `--diff`, which adds the content of the changes. JSON output and exit codes SHALL NOT depend on `--diff`.

#### Scenario: A new project is bootstrapped (P1) (P2)
- **WHEN** `bootstrap` runs in an empty repository, with or without `--dry-run`
- **THEN** it prints less than 4 KB with every created file, and after writing also the transaction, a command that undoes it from the same folder and, last, the next steps
- **PRUEBA** `test/short-output.test.mjs` :: bootstrap dice en menos de 4 KB qué creó, cómo deshacerlo y qué falta

#### Scenario: A project from another version is upgraded (P1) (P2)
- **WHEN** `upgrade --check` or `upgrade --apply` creates, changes and deletes files
- **THEN** it names each of them and each file kept for belonging to the project in less than 4 KB, or 5 KB when applying also rewrote the OpenSpec command files
- **AND** the check announces, by their patterns, the OpenSpec command files that applying also rewrites, and if they could not be rewritten that step comes right after installing dependencies
- **PRUEBA** `test/short-output.test.mjs` :: upgrade nombra todo lo que crea, cambia, borra y conserva en menos de 4 KB

#### Scenario: Someone wants the content (P1)
- **WHEN** the command runs with `--diff`
- **THEN** it adds the diff of every change to the same output, and other commands reject the option
- **PRUEBA** `test/short-output.test.mjs` :: --diff suma el contenido de cada cambio y no quita nada de la salida corta

#### Scenario: Someone edited a governed file (P1)
- **WHEN** `sync --check` finds the edit
- **THEN** it exits with code 1 and names the file, the reason and a recovery that restores it when followed
- **AND** the closing review still lists that file
- **PRUEBA** `test/short-output.test.mjs` :: un archivo gobernado que alguien editó sale con su nombre y con una forma de recuperarlo que funciona

#### Scenario: Someone edited a file that the new version retires (P1)
- **WHEN** `upgrade --check` finds the edit
- **THEN** the printed recovery lets the upgrade finish
- **PRUEBA** `test/short-output.test.mjs` :: si actualizar choca con un archivo retirado, seguir lo que dice la salida lo resuelve

#### Scenario: The run was interrupted and files were edited afterwards (P1)
- **WHEN** a check finds an incomplete transaction, with or without `--adopt`
- **THEN** the output names the interrupted command and how to finish it or, if files were edited, how to recover them and undo the transaction
- **AND** following that recovery leaves the project as it was before the interrupted command
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar upgrade y editar archivos, seguir lo que dice la salida deja todo como estaba
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar bootstrap y editar archivos, seguir lo que dice la salida deja todo como estaba
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar adopt y editar archivos, seguir lo que dice la salida deja todo como estaba

#### Scenario: An interrupted run is resumed (P1)
- **WHEN** the command is repeated and finishes the transaction
- **THEN** the output also names every file written or deleted before the interruption
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar upgrade también dice lo que ya estaba hecho
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar bootstrap también dice lo que ya estaba hecho
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar adopt también dice lo que ya estaba hecho

#### Scenario: A recorded name contains line breaks (P1)
- **WHEN** `state.json` records a path with line breaks or terminal codes
- **THEN** the output shows it in one line without them
- **PRUEBA** `test/short-output.test.mjs` :: un nombre con saltos de línea o colores no finge otra línea

#### Scenario: The upgrade already opened a pull request (P1)
- **WHEN** `upgrade --apply --open-pr` finishes
- **THEN** the output says which pull request to review instead of asking for a commit
- **PRUEBA** `test/short-output.test.mjs` :: un PR ya abierto no pide otro commit

### Requirement: The seeded archive command ends on its own
The seeded instructions SHALL teach one command to archive a change, `openspec.mjs archive <id>`, that ends without an interactive terminal. It SHALL run the closing check first, once, and SHALL archive only if it passes. When the closing check fails, or the change was already archived that day under the same name, it SHALL exit with an error, say what to correct and leave every file as it was.
OpenSpec SHALL work on a copy that can always be written, and the project SHALL change at the end, with the permissions that each file had. The command SHALL NOT delete the folder of the change before it checks that all its content is in the archive, nor mix it with a folder that already exists. If a step fails, it SHALL undo only what it did, without overwriting an edit made meanwhile, and SHALL delete the copy; when it cannot undo, it SHALL keep the copy and say what to bring back from it and what to delete.
It SHALL publish each new capability with the `## Purpose` written in the change, and SHALL mark the archived change as closed. It SHALL NOT print the warning about a `## Why` section that the guide never asks for.

#### Scenario: Archiving without a terminal (P1)
- **WHEN** the seeded command archives a change with a new capability and standard input is closed
- **THEN** it exits 0, moves the change, publishes the capability with its purpose, and `opsx-check` passes with no other step
- **PRUEBA** `test/archive-closes/finish.test.mjs` :: siguiendo la guía, archivar cierra el cambio, publica su propósito y deja todo en verde

#### Scenario: The work is not finished (P1)
- **WHEN** a test fails, the tests do not end in time, a task is not marked or a new capability has no purpose
- **THEN** the command exits with an error, names what to do, tells a run that did not end from a broken test, and no file changes
- **PRUEBA** `test/archive-closes/finish.test.mjs` :: con algo sin terminar no archiva, no cambia ningún archivo y dice qué corregir

#### Scenario: Something is open or someone edits a spec meanwhile (P1)
- **WHEN** a terminal is inside the folder of the change, a program has one of its files open, a published spec changes, something it has to write is read-only, the copy fails, another run archives the same change, or the process dies halfway
- **THEN** it exits with an error, undoes what it wrote, keeps what others wrote, and following what it says, or what it says when repeated, archives the change once and loses nothing; for a read-only path it names it and the command that gives permission, and leaves no copy
- **PRUEBA** `test/archive-closes/interrupted.test.mjs` :: si algo tiene abierta la carpeta o una spec, no cambia nada y dice qué cerrar
- **PRUEBA** `test/archive-closes/unwritable.test.mjs` :: si una spec no se puede escribir o alguien la cambia mientras tanto, no se pierde nada
- **PRUEBA** `test/archive-closes/interrupted.test.mjs` :: si la copia falla o no se puede deshacer, no se pierde nada y seguir lo que dice lo termina
- **PRUEBA** `test/archive-closes/interrupted.test.mjs` :: si el proceso muere a mitad del cierre, repetir dice cómo terminarlo y no archiva dos veces
- **PRUEBA** `test/archive-closes/interrupted.test.mjs` :: si otra orden archiva mientras tanto, no se mezcla con lo suyo ni lo deshace
- **PRUEBA** `test/archive-closes/unwritable.test.mjs` :: si el proyecto no deja escribir, dice dónde y cómo darle permiso, y respeta los permisos de cada archivo

#### Scenario: The specs would be lost or the name was already used today (P1)
- **WHEN** `--skip-specs` would leave a spec or a new requirement unpublished, or a change with the same name was archived on the same day
- **THEN** the command fails, says how to go on, and no file changes; a change named like a published capability is archived
- **PRUEBA** `test/archive-closes/finish.test.mjs` :: si OpenSpec no va a poder archivar, no publica nada a medias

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

### Requirement: The generated archive instructions never move the folder by hand
`opsx-adapt` SHALL replace, in every skill and command that OpenSpec generates to archive, the steps that go on with pending work, sync the specs and move the folder with the seeded archive command. It SHALL keep what a person wrote around those steps and SHALL NOT touch the steps if a person edited them. `opsx-check` SHALL fail while a file keeps the official steps, and both SHALL name any other instruction that moves the folder.

#### Scenario: The agent uses the skill (P1)
- **WHEN** the pinned OpenSpec generates the nine files that archive, a person writes notes in them, and `opsx-adapt` runs
- **THEN** none of them moves the folder, all teach the seeded command and every note stays; a file edited inside those steps is left as it was and named in a warning
- **PRUEBA** `test/archive-closes/finish.test.mjs` :: ninguna skill ni comando de OpenSpec enseña a mover la carpeta a mano

### Requirement: Rollback brings back the OpenSpec files
When `rollback` undoes an operation that renewed the OpenSpec ownership contract, it SHALL give every generated file the bytes it had before the first adaptation that followed, from the copies of that adaptation. It SHALL keep and name a file that changed since, except for its line endings, SHALL NOT undo any other adaptation, and SHALL finish when a cut rollback is repeated. Without the copies it SHALL adapt the files to the contract that came back and name those it could not bring back.

#### Scenario: An upgrade is undone (P2)
- **WHEN** the files have LF or CRLF and were adapted by the upgrade, by hand later, halfway or never, or the upgrade or the rollback is cut and repeated
- **THEN** every file has its previous bytes, no transaction is left open, and `doctor`, `opsx-check` and `sync --check` say the same as before the upgrade
- **PRUEBA** `test/archive-closes/rollback.test.mjs` :: rollback devuelve byte a byte los archivos de OpenSpec, con LF y con CRLF
- **PRUEBA** `test/archive-closes/rollback.test.mjs` :: rollback devuelve los archivos de OpenSpec aunque se adaptaran después, a medias o nunca
- **PRUEBA** `test/archive-closes/rollback.test.mjs` :: un rollback cortado mientras devuelve los archivos de OpenSpec se termina repitiéndolo
- **PRUEBA** `test/archive-closes/rollback.test.mjs` :: con el contrato editado, una actualización cortada y repetida se deshace igual que sin el corte

#### Scenario: A file changed or its copy is gone (P2)
- **WHEN** a person edits, deletes or adds a file after the upgrade, or deletes the copies
- **THEN** the rollback finishes, brings back the rest, changes none of what the person wrote, and names each file it could not bring back and the command to run
- **PRUEBA** `test/archive-closes/rollback.test.mjs` :: rollback conserva y nombra lo que alguien cambió después, y no toca lo que no es de esa orden
- **PRUEBA** `test/archive-closes/rollback.test.mjs` :: sin las copias, rollback termina, deja en orden los archivos de OpenSpec y nombra los que no pudo devolver

### Requirement: Every printed PEOS command works when pasted

Every message that tells someone to run PEOS SHALL print the complete command, usable from the folder where PEOS ran. It SHALL name the seeded launcher only when the project is that folder. From another folder, or when that launcher is missing, incomplete or would run another version, it SHALL be `npx --yes create-project-engineering-os@<version> … --target <folder>`, which needs network access unless npm already has that version. Steps that only work inside the project SHALL say so when it is another folder. A message SHALL NOT print a bare `project-os` command or `npx project-os`, and `--json` SHALL carry the same command as the text. A value only the person knows SHALL appear as `<name>` with a sentence saying what to write. A value that comes from the project, a branch or a path SHALL enter a printed command only if it is made of characters that bash, PowerShell and cmd read the same way; otherwise the command SHALL show `<name>` in its place. Scripts in `package.json`, `--help` text and the line stored inside a Git hook are not covered.

#### Scenario: Undoing with the printed command (P1)
- **WHEN** a person pastes the command that `sync` or `upgrade --apply` printed for undoing, with tools at the root or in their own folder
- **THEN** every project file returns to its previous bytes
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: lo que sale para deshacer y lo que pide doctor corre pegado, con las herramientas en la raíz y aparte
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: la orden que deshace una actualización la deshace, recién hecha y con las herramientas ya instaladas

#### Scenario: The launcher cannot run this version (P1)
- **WHEN** the launcher or one of its modules is missing or from another release, or PEOS is not installed in the project or has another version
- **THEN** the message prints the `npx` command with the exact version, and that command works
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: si el lanzador falta, quedó a medias o correría otra versión, la orden usa npx y funciona

#### Scenario: The project is in another folder (P1)
- **WHEN** the command was run with `--target`, even with spaces in the path
- **THEN** the printed command uses `npx` with that `--target` and works from the same folder, with network access
- **AND** following one printed command after another never changes a project in the current folder
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: la orden corre desde la carpeta donde salió, aunque el proyecto esté en otra y su ruta lleve espacios
- **PRUEBA** `test/runnable-commands/projects.test.mjs` :: parado en un proyecto y trabajando sobre otro, una orden tras otra no cambia el primero

#### Scenario: Text and JSON agree (P1)
- **WHEN** a message about a cut, a profile, debt, the gate, OpenSpec or hooks is read as text and with `--json`
- **THEN** both carry the same commands and PEOS accepts each one
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: una operación cortada da la orden que deshace la última, igual en el texto y en --json
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: un perfil sin decidir da las órdenes para aplicarlo y quitarlo, iguales en el texto y en --json
- **PRUEBA** `test/runnable-commands/messages.test.mjs` :: deuda, compuerta, OpenSpec y hooks dan órdenes que PEOS acepta, iguales en el texto y en --json

#### Scenario: A value from the project is not valid (P1)
- **WHEN** an identifier, a branch, a script name or a path that would go into a printed command has any other character
- **THEN** the command shows `<name>`, as text and with `--json`, no name next to it can pass for another command, and a test names any message that skips this check
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: un valor del proyecto que no es válido no entra en ninguna orden, ni en el texto ni en --json
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: una rama o un comando con un nombre que no es válido tampoco entra en una orden
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: en la compuerta, un nombre de carpeta no finge otra orden, y <id> dice qué poner
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: la orden dice qué falta en vez del valor, y pegarla no ejecuta nada más en ninguna terminal
- **PRUEBA** `test/runnable-commands/sources.test.mjs` :: ningún mensaje mete en una orden un valor sin validar

#### Scenario: An ordinary folder name (P1)
- **WHEN** the project folder has spaces, accents, `ñ`, parentheses or an apostrophe
- **THEN** the printed command carries the whole path in bash, PowerShell and cmd
- **PRUEBA** `test/runnable-commands/foreign-values.test.mjs` :: una carpeta con espacios, tildes, eñe, paréntesis o apóstrofo llega entera en las tres terminales

#### Scenario: A bare command comes back (P1)
- **WHEN** a message in `src/`, `bin/` or a seeded script tells someone to run `project-os …`, `npx project-os`, a loose subcommand or one that PEOS does not accept
- **THEN** a test names the file and the line
- **PRUEBA** `test/runnable-commands/sources.test.mjs` :: ningún mensaje manda ejecutar project-os a secas, con npx ni un subcomando suelto
- **PRUEBA** `test/runnable-commands/sources.test.mjs` :: cada orden escrita en el código existe y acepta sus argumentos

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
- **AND** an expired evidence receipt or a variable that only one machine has does not stop it
- **PRUEBA** `test/seed.test.mjs` :: el único workflow sembrado también revisa los archivos de PEOS, y un borrador puede tener un cambio a medias

### Requirement: A credential in the MCP configuration never reaches the files of the agents
`sync` SHALL stop before writing, also when checking, if any text of `.project-os/mcp.json` carries a literal credential: one with a known prefix, or one assigned to a name such as `token`, `api_key`, `password`, `secret` or `credential`. It SHALL name the file and the server, never the value. It SHALL accept a reference to a variable in the form of any supported agent, and a number of up to seven digits.

#### Scenario: Someone pastes a token (P1)
- **WHEN** `.project-os/mcp.json` carries it in an argument, in the address or in any other field, and `sync` runs, with or without `--check`
- **THEN** it fails without writing or printing the value, names the file and says how to replace it
- **PRUEBA** `test/seed.test.mjs` :: una clave escrita en mcp.json detiene sync antes de copiarla a otros archivos, y una variable no

#### Scenario: Someone writes a variable or a limit instead (P1)
- **WHEN** the value is `${VARIABLE}`, `${env:VARIABLE}`, `{env:VARIABLE}`, `{file:path}` or a short number such as `--max-token=4000`
- **THEN** `sync` does not stop, while a credential next to it, in the following argument or as a long default still stops it
- **PRUEBA** `test/literal-secret.test.mjs` :: una variable en la forma de cualquier agente, o un número corto, no es una clave

### Requirement: A copy without the files that Git ignores is not broken
When `.gitignore` excludes files that PEOS wrote, whoever owns them, `sync --check`, `opsx-check` and `doctor` SHALL NOT fail because they are missing, and SHALL say so. `sync` SHALL write the missing ones and SHALL NOT change the installed state. Any other missing or edited file SHALL still fail, and a file that the person had already removed SHALL NOT come back. If the missing file is a setting of `.project-os/` that the person changed, `sync` SHALL stop and ask for it instead of removing those changes from the files of the agents.

#### Scenario: Someone clones a project that ignores the folders of its agents (P1)
- **WHEN** `.gitignore` excludes `.claude/` and `.cursor/` and the seeded workflow runs in a clone
- **THEN** its PEOS step passes and one line names those folders and how to create the files, and `sync` creates them
- **PRUEBA** `test/seed.test.mjs` :: en un clon sin lo que .gitignore excluye, revisar lo dice en una línea y no falla, y sync lo crea

#### Scenario: Any seeded folder is ignored (P1)
- **WHEN** `.gitignore` excludes any folder that PEOS seeds, except its own `.project-constructor/`, and a copy does not have it
- **THEN** the three checks do not fail, `sync` creates its files and `state.json` stays byte for byte the same
- **AND** without that rule in `.gitignore` the same missing files fail
- **PRUEBA** `test/seed.test.mjs` :: sea cual sea la carpeta sembrada que excluye .gitignore, una copia sin ella pasa y sync no cambia su registro

#### Scenario: The person had removed the file (P1)
- **WHEN** a project removed a seeded file, ran `sync` and later ignores its folder
- **THEN** `sync` does not bring it back
- **PRUEBA** `test/seed.test.mjs` :: un archivo que la persona ya había retirado no vuelve porque .gitignore lo excluya

#### Scenario: The ignored setting had changes (P1)
- **WHEN** `.project-os/mcp.json` had a server, `.gitignore` excludes `.project-os/` and `sync` runs in a copy without it
- **THEN** it stops, names the file and says how to recover it, and the files of the agents keep that server
- **PRUEBA** `test/seed.test.mjs` :: si .gitignore excluye un ajuste de .project-os que cambiaste, sync se detiene en vez de quitárselo a los agentes

### Requirement: A retired command says what to use instead

`freshness`, `github-plan`, `onboarding-plan`, `tool-catalog` and `tracker` SHALL exit 2 with `CLI_COMMAND_RETIRED`, whatever options they carry, naming the version that retired them and what to use instead, also with `--json`. Help and the public API SHALL NOT offer them.

#### Scenario: An old script calls a retired command (P1)
- **WHEN** a person or a script runs one of them with its former options
- **THEN** the message says that it no longer exists, since which version and what to do
- **PRUEBA** `test/retired-features.test.mjs` :: cada comando retirado dice que ya no existe, desde qué versión y qué usar (P1)
- **PRUEBA** `test/retired-features.test.mjs` :: de lo retirado no quedan código, ayuda, exports ni archivos sembrados (P1)

### Requirement: A consumer needs no GitHub board

`bootstrap` SHALL NOT seed board columns or labels, and `doctor` SHALL report `github.project` as `SKIP` in a consumer without `.project-os/github/product-os.json`. The upstream SHALL still fail without it.

#### Scenario: Project without a board (P1)
- **WHEN** `doctor` inspects a consumer that has no board manifest
- **THEN** it reports `SKIP` and asks for nothing
- **PRUEBA** `test/doctor.test.mjs` :: doctor no pide el tablero de GitHub a un proyecto que no lo tiene (P1)

### Requirement: Programs come from the system, never from the project

Every program that PEOS or a script it leaves in a project launches by name, such as `git`, `gh`, `npm` or `node`, SHALL be looked up only in absolute `PATH` folders that are not a `node_modules/.bin`, and never in the current folder. Whatever that program launches SHALL inherit the same rule. The rest of the environment SHALL stay as the person has it.

#### Scenario: The project contains programs with those names (P1)

- **WHEN** a command runs in a project that has its own `git`, `gh`, `npm` or `node`, also if `PATH` includes `.` or its `node_modules/.bin`
- **THEN** it answers the same as without them and none of them runs
- **PRUEBA** `test/trusted-programs.test.mjs` :: ninguna orden corre un git, gh, npm o node que esté en el proyecto
- **PRUEBA** `test/trusted-programs.test.mjs` :: del PATH solo se quita lo que depende de la carpeta o del proyecto

#### Scenario: Programs launched through a console or left running (P1)

- **WHEN** PEOS uses the system console, runs the project's own checks or closes a command that took too long
- **THEN** each program it needs still comes from the system
- **PRUEBA** `test/trusted-programs.test.mjs` :: lo que PEOS lanza con cmd o en segundo plano, y lo que eso lanza, tampoco sale del proyecto

#### Scenario: The seeded scripts and hooks (P1)

- **WHEN** the project runs its OpenSpec launcher, also to archive, its PEOS launcher, the commit hook or the session hook, this last one from PowerShell, `sh`, or `cmd` with the setting that the install guide explains
- **THEN** none of them runs a program from the project folder
- **PRUEBA** `test/trusted-programs.test.mjs` :: los scripts y los hooks que PEOS deja en el proyecto tampoco corren programas de su carpeta

### Requirement: An operation record only acts inside the project

PEOS SHALL resume or revert an operation record only if every path it names stays inside the project and outside any `.git` folder, following links and counting every name the system accepts for `.git`; the check and the write SHALL resolve each path the same way. Otherwise nothing SHALL change, no command SHALL advise reverting it, and the message SHALL say which folder to move. A finished record SHALL be checked only when `rollback` asks for it, and SHALL NOT stop any other command. If the folder that keeps the records leads outside the project, the command SHALL stop before writing.

#### Scenario: A record names something that is not the project's (P2)

- **WHEN** an unfinished record names a file, a backup or a folder inside `.git`, outside the project or behind a link that leads to either
- **THEN** the command and the `rollback` of that record stop without changing anything, and neither advises a `rollback`
- **PRUEBA** `test/foreign-records.test.mjs` :: un registro que nombra algo de fuera del proyecto o de .git no se usa ni se aconseja
- **PRUEBA** `test/foreign-records.test.mjs` :: ni opsx-adapt ni rollback usan un registro de OpenSpec que nombra algo de .git
- **PRUEBA** `test/foreign-records.test.mjs` :: se reconoce .git con cualquiera de los nombres que admite el sistema, y nada más

#### Scenario: A finished record goes through a link that the person added later (P2)

- **WHEN** an upgrade finished and then the person links `.claude/skills` to a folder of their own
- **THEN** `sync --check`, `upgrade --check` and `profile` work as before, and the `rollback` of that upgrade stops without touching the linked folder
- **PRUEBA** `test/foreign-records.test.mjs` :: un registro terminado no detiene nada aunque hoy pase por un enlace hacia fuera, y no se deshace a través de él

#### Scenario: The records folder is a link to another place (P2)

- **WHEN** the folder where PEOS keeps its records is a link that leaves the project
- **THEN** the command stops and nothing is written through the link
- **PRUEBA** `test/foreign-records.test.mjs` :: si la carpeta de registros es un enlace hacia fuera, ninguna orden escribe a través de él

#### Scenario: A real interrupted operation (P2)

- **WHEN** an operation of the person was cut, also in a project with links to its own folders
- **THEN** the same command as before recovers it
- **PRUEBA** `test/foreign-records.test.mjs` :: un registro que solo nombra archivos del proyecto se revierte, también a través de un enlace interno

#### Scenario: A hook file is behind a link to another place (P2)

- **WHEN** `hooks` finds `.claude` or `.githooks` linked to a folder outside the project
- **THEN** it writes nothing there; for the session file it prints what to add
- **PRUEBA** `test/hooks.test.mjs` :: hooks no escribe a través de un enlace hacia fuera del proyecto

### Requirement: Only what PEOS seeded is deleted

`sync` and `upgrade` SHALL delete a file only if some published version of PEOS seeded that path and nobody edited it. A file at any other path that the installed state claims as managed SHALL stay as it is, leave the state, and appear in the plan as the project's own. A path outside the project or in `.git` SHALL NOT even be opened, neither by `sync` nor by `doctor`.

#### Scenario: The installed state claims other files (P3)

- **WHEN** `state.json` lists as managed both files that earlier versions seeded and files that PEOS never seeded
- **THEN** only the first ones are deleted, and the next check finds nothing pending
- **PRUEBA** `test/foreign-records.test.mjs` :: sync borra lo que PEOS sembró y retiró, y conserva cualquier otro archivo que diga el registro
- **PRUEBA** `test/foreign-records.test.mjs` :: lo que state.json nombra fuera del proyecto o en .git no se lee ni se toca, y sale del registro

#### Scenario: Historical filenames are data, not current instructions (P3)

- **WHEN** a retired path occurs in the migration inventory
- **THEN** the documentation check accepts the inventory but still rejects an instruction requesting that path, including in the same source file
- **PRUEBA** `test/readiness/propose.test.mjs` :: el inventario histórico no oculta instrucciones vigentes
- **PRUEBA** `test/readiness/propose.test.mjs` :: ningún texto vigente pide los archivos retirados

### Requirement: Every agent is told to be brief, and clear when it matters

The seeded `AGENTS.md` SHALL open with a section of at most 450 bytes that asks for brief work: no greetings, no narration, no repetition, reading only what is missing. It SHALL ask for full plain sentences in questions, permissions, risks, what cannot be undone and the final message. It SHALL tell the agent to pass the rule on to its subagents, because some start without the guide. Only the person SHALL lift it; when they ask for that to be permanent it SHALL be written in `.project-os/instructions.md`, which prevails over the guide.

#### Scenario: A new project, with any supported agent (P1)
- **WHEN** a project is created
- **THEN** what each supported agent always loads carries the rule once, before any other section, with nothing to install or activate
- **PRUEBA** `test/instructions.test.mjs` :: cada agente recibe la regla de hablar breve antes que el resto de la guía, en 450 bytes o menos (P1)

#### Scenario: A subagent that does not receive the guide (P2)
- **WHEN** an agent starts a subagent
- **THEN** the rule it loaded tells it to pass the rule on
- **PRUEBA** `test/instructions.test.mjs` :: cada agente recibe la regla de hablar breve antes que el resto de la guía, en 450 bytes o menos (P1)

#### Scenario: The person always wants the detail (P3)
- **WHEN** «explícame siempre» is written in `.project-os/instructions.md` and `sync` runs
- **THEN** it reaches the end of `AGENTS.md`, whose first lines say that those rules prevail
- **PRUEBA** `test/instructions.test.mjs` :: pedir que explique siempre queda escrito, llega al final y manda sobre la guía (P3)

### Requirement: A control with nothing to report says one line

`sync`, `upgrade --check`, `opsx-check`, `debt check`, `readiness-check`, `gate` and `hooks` SHALL print one line when nothing needs attention. A check that passes or does not apply SHALL only be counted; its detail and its commands SHALL stay in `--json`. A warning or a failure SHALL be printed whole, with what to do. Neither `--json` nor any exit code SHALL depend on this. `status` is not a control.

#### Scenario: Everything is fine (P4)
- **WHEN** each control runs on a finished change with nothing pending
- **THEN** each one exits with 0 and prints one line
- **PRUEBA** `test/one-line.test.mjs` :: con todo en verde, cada control dice una línea (P4)

#### Scenario: Something needs attention (P4)
- **WHEN** a control finds a warning or a failure
- **THEN** it prints every one with its cause and what to do, and only counts the rest
- **PRUEBA** `test/one-line.test.mjs` :: un aviso o un fallo sale entero, y lo que está bien solo se cuenta (P4)

### Requirement: Consumer intake is visible before proposing software

Projects opting into the versioned intake checklist SHALL expose the next pending step and require a resolved scope before a proposal can pass.

#### Scenario: The consumer opts in (P1)

- **WHEN** the current scope is pending, assumed or changed
- **THEN** status identifies the step and the proposal check requires a decision
- **PRUEBA** `test/intake.test.mjs` :: require a current agreement before proposing

#### Scenario: No applicable scope decision remains (P1)

- **WHEN** the protocol is absent, unrelated, complete or explicitly skipped
- **THEN** unrelated files stay untouched and a permitted proposal passes
- **PRUEBA** `test/intake.test.mjs` :: keep existing projects and dated skips usable

### Requirement: Carry evidence from exploration to proposal
The system SHALL remind agents to consult local memory first and report missing references in change proposals without rejecting an otherwise complete request.

#### Scenario: A proposal lacks evidence (P1)
- **WHEN** a local proposal has no visible reference section
- **THEN** the report advises how to record it, and stops warning after the section is filled
- **PRUEBA** `test/references.test.mjs` :: warn only for missing proposal evidence

#### Scenario: Agents enter through different guides (P1)
- **WHEN** an agent reads either common instructions or proposal adaptation
- **THEN** the same memory-first rule appears with details outside startup
- **PRUEBA** `test/references.test.mjs` :: same exploration order across agents

