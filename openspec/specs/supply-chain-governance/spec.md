# supply-chain-governance Specification

## Purpose
Define cómo Project Engineering OS verifica dependencias, limita excepciones temporales, atribuye señales
de scanners y aplica un default local de privacidad a las herramientas que administra.
## Requirements
### Requirement: CI blocks unaccepted high dependency risk

The repository SHALL audit the root lockfile, the root production-only dependency set and the consumer
blueprint lockfile. The required CI result SHALL fail when any scope contains a `high` or `critical`
advisory that is not covered by a valid exact exception, and SHALL NOT convert registry or parser failure
into PASS.

#### Scenario: A high advisory enters a declared dependency

- **WHEN** an audited scope reports a `high` or `critical` advisory without a valid exception
- **THEN** the dependency-audit job exits non-zero
- **AND** the aggregate required check rejects the workflow

#### Scenario: Audit evidence is unavailable

- **WHEN** npm audit cannot return parseable vulnerability metadata for an audited scope
- **THEN** the gate reports the affected scope and exits non-zero
- **AND** it does not claim that dependencies are clean

### Requirement: Audit exceptions are exact and temporary

An audit exception SHALL identify scope, package and advisory exactly. It SHALL record reason, owner,
approver, creation date, expiration date and recovery, SHALL NOT exceed the policy lifetime, and SHALL
stop suppressing a finding when incomplete or expired.

#### Scenario: A current approved exception matches one finding

- **WHEN** scope, package and advisory match an approved unexpired exception within the maximum lifetime
- **THEN** that finding is reported as excepted
- **AND** unrelated findings remain blocking

#### Scenario: An exception is expired or malformed

- **WHEN** an exception lacks required governance metadata, exceeds its maximum lifetime or has expired
- **THEN** policy validation fails before the audit can pass

### Requirement: Project-owned OpenSpec commands use a private default

Generated repositories SHALL run Project Engineering OS-owned OpenSpec scripts with
`OPENSPEC_TELEMETRY=0` when the environment does not declare that variable. The wrapper SHALL preserve an
explicit user value, SHALL run the pinned local OpenSpec binary without a shell and SHALL NOT write global
OpenSpec configuration.

#### Scenario: A generated repository uses the default

- **WHEN** a user invokes an `openspec:*` package script without setting `OPENSPEC_TELEMETRY`
- **THEN** the pinned local OpenSpec process receives `OPENSPEC_TELEMETRY=0`
- **AND** no global preference is changed

#### Scenario: A user explicitly opts in

- **WHEN** the environment already declares `OPENSPEC_TELEMETRY=1`
- **THEN** the wrapper forwards that value unchanged

### Requirement: Third-party signals retain evidence and attribution

The repository SHALL keep a versioned triage for material scanner signals and SHALL distinguish package
runtime dependencies from development dependencies declared inside the generated consumer template.
Documentation SHALL state the governed telemetry path and the direct-invocation limit.

#### Scenario: A reader reviews a scanner alert

- **WHEN** a scanner attributes a blueprint dependency to the published package
- **THEN** the linked triage provides the verified dependency surface, verdict and rationale
- **AND** the cost and license guide links to that record

### Requirement: The upstream SDD CLI is locally reproducible

The upstream repository SHALL declare `@fission-ai/openspec` version `1.6.0` as an exact development
dependency and SHALL resolve the same version in its lockfile. A clean `npm ci` SHALL expose the local
OpenSpec binary without relying on a global installation, a floating version, another checkout or an
absolute workstation path. Any install-script permission SHALL be scoped to that exact package and version.
OpenSpec SHALL NOT become a runtime dependency of the published package, and the packaged artifact SHALL
continue to contain no duplicated OpenSpec source or generated dependency tree.

Within the declared OpenSpec dependency range, both the upstream and consumer-blueprint lockfiles SHALL
resolve an official Zod version at least `4.6.6`, outside the affected range of GHSA-mrhx-c7xc-m3w5.
An isolated installation SHALL verify the reviewed artifact integrity and the pinned OpenSpec behavior;
a compatible declared range alone SHALL NOT count as functional evidence. Refreshing this transitive
dependency SHALL NOT silently upgrade OpenSpec, change unrelated locked dependencies or weaken audit policy.

#### Scenario: A clean clone installs the SDD CLI

- **WHEN** a contributor or agent runs `npm ci` in a clean clone or worktree
- **THEN** `node_modules/.bin/openspec` exists and reports version `1.6.0`
- **AND** the workflow does not resolve a global or floating fallback

#### Scenario: The public package remains runtime-neutral

- **WHEN** the upstream package is packed and its manifest is inspected
- **THEN** OpenSpec appears only in the development graph
- **AND** the public tarball contains neither OpenSpec source nor an embedded dependency tree

#### Scenario: The development graph is audited

- **WHEN** the supply-chain gate evaluates the clean locked installation
- **THEN** every high or critical advisory is either absent or governed by an exact unexpired exception
- **AND** missing audit metadata cannot be interpreted as PASS

#### Scenario: Both locked development graphs refresh Zod

- **WHEN** the approved official Zod update is applied to the upstream and consumer-blueprint lockfiles
- **THEN** both resolve the reviewed version at least 4.6.6 with its official integrity
- **AND** the other locked dependencies, exact OpenSpec1.6.0 pin and audit policy remain unchanged
- **AND** clean installation, OpenSpec behavior and all three audit scopes pass before adoption

#### Scenario: The candidate introduces drift or a regression

- **WHEN** candidate validation discovers an unexpected graph change, integrity mismatch, audit blocker or functional failure
- **THEN** adoption stops and the original evidence and baseline remain available
- **AND** no version substitution, policy relaxation or successful-integration claim is made without a reviewed change

### Requirement: A tooling change justified by supply-chain risk is measured before it is adopted

A decision to change the package manager, registry client or install toolchain SHALL be recorded as a
versioned decision record before any surface migrates. The record SHALL compare at least three candidates
across install-script defaults, release-age quarantine, exotic-source blocking, lockfile determinism,
publishing provenance, runner availability and compatibility with the declared engine range, citing an
official source and a consultation date per datum. It SHALL enumerate the attack vectors that no candidate
mitigates, so the decision cannot rest on a gain that does not exist. It SHALL give each affected surface a
separate recommendation and rollback, and SHALL record a final state of adopt, reject or defer with a dated
review condition. A control that already exists in the incumbent tool MUST NOT be counted as a reason to
migrate.

#### Scenario: A candidate offers a control the incumbent already has

- **WHEN** the comparison finds that the incumbent exposes the same control with a different default
- **THEN** the record classifies the difference as configuration rather than capability
- **AND** the missing configuration becomes its own work item instead of a reason to migrate

#### Scenario: A candidate is incompatible with the declared engine range

- **WHEN** a candidate does not support a version inside the published `engines` range
- **THEN** the record treats that as disqualifying for the affected surface before any security comparison
- **AND** names the surface and the excluded versions

#### Scenario: One surface migrates and another does not

- **WHEN** the surfaces reach different conclusions
- **THEN** each recommendation stands alone with its own rollback
- **AND** the record counts maintaining more than one toolchain as a cost rather than omitting it

#### Scenario: The decision rejects the change

- **WHEN** the final state is reject or defer
- **THEN** the record still states the review condition and its date
- **AND** the hardening it identifies for the incumbent is recorded as separate work

### Requirement: Pinned upstream package client
The upstream SHALL use one exact compatible npm version for CI installation, release construction and trusted publication, preserve canonical tarball comparison and OIDC provenance, and document its review cadence.

#### Scenario: A client pin is refreshed
- **WHEN** the selected npm version changes
- **THEN** upstream checks and exact-tarball fixtures run with that version before protected integration
- **AND** the publication workflow retains its identity token and has no persistent token fallback

### Requirement: Explicit upstream resolution quarantine
The upstream SHALL declare a seven-day minimum release age for new package resolution, document measured locked-install behavior and provide a package-specific command-scoped urgent exception without changing consumer or global configuration.

#### Scenario: A newly published version is requested
- **WHEN** a version within the quarantine window is resolved without an exclusion
- **THEN** resolution rejects it
- **AND** a documented exact-version operation with an exclusion for that package permits the urgent case while other packages remain subject to the quarantine

### Requirement: Dated package-manager guidance
Public documentation SHALL identify install-script, release-age and origin controls with their version-dependent defaults, primary sources and consultation date, without choosing a manager for consumers or presenting these controls as complete protection.

#### Scenario: A consumer evaluates installation policy
- **WHEN** the consumer reads the documentation index
- **THEN** the hardening guide is reachable within two links and distinguishes configuration from guarantees

### Requirement: Every redistributable package has a verified license notice

The `check:package` gate SHALL fail closed when a production package redistributed by the core npm package is missing license metadata or a notice matching its identity, version and license.

#### Scenario: A core production package is added without a notice

- **WHEN** a production package appears in the core package lock but its name, version or license is absent or stale in `THIRD_PARTY_NOTICES.md`
- **THEN** `check:package` fails and identifies the uncovered package

#### Scenario: The production inventory is declared

- **WHEN** production package records have license metadata and their committed notices match the current inventories
- **THEN** `check:package` passes the third-party notice checks

### Requirement: Security overrides are exact and match their lockfile

When a pinned upstream dependency resolves a transitive package with a high or critical advisory and a
corrected release exists, the root and consumer-blueprint manifests SHALL replace that transitive version
through an exact `overrides` entry whenever their lockfile resolves it. The package gate SHALL reject, for
those two manifests, an override that is not an exact version, that no locked package uses, or that any
locked copy of the package does not satisfy. An override SHALL NOT change the version of the pinned
upstream dependency or add an audit exception.

#### Scenario: A consumer installs the seeded lockfile

- **WHEN** a new project runs `npm ci` with the seeded manifest and lockfile
- **THEN** the installation succeeds with `cross-spawn` outside the ranges of GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f
- **AND** the local OpenSpec still reports version `1.6.0`

#### Scenario: A lockfile keeps the replaced version

- **WHEN** any copy of an overridden package in a lockfile differs from the override
- **THEN** the package gate fails and names the location, the locked version and the expected version

#### Scenario: An override is floating or unused

- **WHEN** an override declares a range or names a package absent from the lockfile
- **THEN** the package gate fails and names the override

### Requirement: Only a newer commit of the same pull request cancels a CI run
CI SHALL cancel the unfinished run of a pull request when a newer run of that pull request starts, and SHALL group those
runs by pull request number. Every run of `main` SHALL have a group of its own, so none is cancelled or left waiting. A
cancelled run SHALL NOT satisfy `CI / required`. The workflow check SHALL reject any other cancellation rule in `ci.yml`.

#### Scenario: A pull request receives a newer commit (P1)
- **WHEN** a commit is pushed while the run of the previous commit of that pull request is unfinished
- **THEN** the previous run is cancelled, and the runs of `main` and of other pull requests are not
- **PRUEBA** `test/ci-cancel-stale.test.mjs` :: check:workflows exige cancelar la corrida reemplazada de un PR, y ninguna otra

#### Scenario: A run is cancelled before its jobs finish (P1)
- **WHEN** any job that `CI / required` depends on ends cancelled
- **THEN** `CI / required` still runs and fails
- **PRUEBA** `test/ci-cancel-stale.test.mjs` :: una corrida cancelada deja CI / required en rojo

#### Scenario: Someone extends the cancellation to main (P1)
- **WHEN** `ci.yml` cancels on every event, groups the runs of `main` together or declares a second rule in a job
- **THEN** `check:workflows` fails and says which runs may be cancelled
- **PRUEBA** `test/ci-cancel-stale.test.mjs` :: check:workflows exige cancelar la corrida reemplazada de un PR, y ninguna otra
