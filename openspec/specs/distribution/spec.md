# Distribution

## Purpose

Definir una identidad de release verificable y una distribución pública neutral, reproducible y con
privilegios mínimos.
## Requirements
### Requirement: A release has one verifiable identity

The release SHALL bind package version, commit, tag, tested tarball, SHA-256, GitHub Release, npm artifact
and provenance. It SHALL create and test one canonical candidate before GitHub publication. After a delayed
npm approval, it SHALL rebuild only a verification copy from the same protected tag in a workspace that
passes the tag's repository gates, compare all release assets byte for byte, and publish only the canonical
tarball downloaded from the GitHub Release.

#### Scenario: Release candidate is published

- **WHEN** the protected release workflow receives an approved SemVer tag
- **THEN** it packs and tests one canonical tarball
- **AND** the GitHub publication job consumes that exact workflow artifact and checksum

#### Scenario: Delayed npm approval preserves identity

- **WHEN** the npm environment approves a release after the workflow candidate is no longer available
- **THEN** the npm job downloads the tarball, manifest and checksum from the GitHub Release for the protected tag
- **AND** it rebuilds and tests a verification copy from that tag in a repository-compatible output path
- **AND** it publishes only the GitHub Release tarball when both directories have exactly the same files and bytes

#### Scenario: Verification and canonical workspaces remain distinct

- **WHEN** the npm job reconstructs a protected tag and downloads its existing GitHub Release
- **THEN** the reconstructed copy and canonical download occupy distinct directories
- **AND** repository neutrality passes before the canonical download creates its temporary directory
- **AND** the publish argument resolves only to the canonical download

#### Scenario: Release assets are missing or different

- **WHEN** the GitHub Release omits, adds or changes an expected asset
- **THEN** the workflow fails before `npm publish`
- **AND** recovery keeps the tag and version unchanged while the divergence is investigated

#### Scenario: A release retry finds existing immutable assets

- **WHEN** a previous run created the GitHub Release but stopped before npm publication
- **THEN** recovery verifies the existing tarball, manifest and checksum byte for byte
- **AND** publishes only when they match the newly validated candidate for the same immutable tag

#### Scenario: npm receives the local tarball

- **WHEN** the workflow invokes `npm publish`
- **THEN** the canonical GitHub Release tarball argument is an explicitly relative filesystem path
- **AND** CI rejects a package-spec, reconstructed-copy or GitHub-shorthand interpretation

### Requirement: Public exports are neutral

The public tree SHALL be generated from an allowlist and SHALL reject consumer-specific domain rules,
absolute user paths, secrets, duplicate runtimes and incidental files. Text identity SHALL use canonical
LF hashing and the repository SHALL enforce LF checkouts so Windows, macOS and Linux do not report
line-ending-only drift.

#### Scenario: Forbidden content is present

- **WHEN** the neutrality checker finds a forbidden path, term or secret pattern
- **THEN** CI fails before packaging
- **AND** reports the file without printing a secret value

#### Scenario: A checkout changes only text line endings

- **WHEN** an exported text file is checked out with CRLF instead of LF
- **THEN** canonical export identity remains unchanged
- **AND** any non-line-ending content change still fails the comparison

### Requirement: Workflows use minimum privilege

PR CI SHALL run read-only without secrets. Release jobs SHALL use explicit permissions, immutable action
SHAs and OIDC; they SHALL NOT use `pull_request_target` or a persistent npm token fallback.

#### Scenario: A workflow action uses a floating tag

- **WHEN** supply-chain validation finds a non-SHA action reference
- **THEN** the check fails
- **AND** requires a verified commit reference

### Requirement: Release authority is explicit and technically enforced
Contributor guidance SHALL distinguish independent review from execution and review explicitly delegated
by the maintainer. Release evidence SHALL record its actual origin without manufacturing human approval,
and required CI, protected integration and canonical artifact provenance SHALL remain enforced.

#### Scenario: Maintainer delegates a bounded release
- **WHEN** the maintainer explicitly authorizes an agent to complete review, integration and publication
- **THEN** the release SHALL record that delegation and actual automated/manual evidence
- **AND** the agent SHALL NOT present self-review as independent review or bypass required technical checks

#### Scenario: Additive minor release
- **WHEN** a new release is published
- **THEN** root metadata, seeded exact dependency, lockfile, changelog and current install examples SHALL agree
- **AND** published artifacts SHALL retain their immutable identity and provenance

### Requirement: Release EOL preflight preserves files without line terminators

The release preflight SHALL reject tracked files explicitly governed by `eol=lf` when index and worktree line-ending states diverge or either state is CRLF, mixed, or unknown. It SHALL accept `none` only when both index and worktree contain no line terminator, without rewriting that file. When an immutable tag predates a compatible release-tool fix, the build and npm packaging jobs SHALL load the EOL helper, release validator and tag-source resolver from the exact protected `main` workflow commit; the GitHub Release job SHALL load the source validator, tag resolver and candidate verifier from that same commit. The workflow SHALL preserve the tag and package identity.

The current core release workflow SHALL reject prerelease package versions during build preflight, before creating a GitHub Release, until a channel-specific npm distribution-tag policy is supported.

#### Scenario: Empty or single-line files have no line ending in index or worktree

- **WHEN** a protected tag contains an empty file or a file without CR/LF and Git reports `i/none w/none`
- **THEN** the release EOL preflight accepts the file without changing its bytes
- **AND** the canonical package is still built from the protected tag

#### Scenario: A checkout contains CRLF or mixed endings

- **WHEN** a tracked file governed by `eol=lf` is checked out with CRLF or mixed line endings
- **THEN** the release preflight rejects the checkout before producing a candidate

#### Scenario: The index and worktree disagree on line-ending state

- **WHEN** a tracked file governed by `eol=lf` reports different index and worktree EOL states
- **THEN** the release preflight rejects it before producing a candidate

#### Scenario: An old protected tag uses release tooling from a newer workflow commit

- **WHEN** the release workflow constructs or verifies a candidate for an immutable tag
- **THEN** build and npm load the release helper, source validator and tag resolver from the exact workflow commit on `main`
- **AND** GitHub Release loads those validators and the candidate verifier from that same commit
- **AND** it does not rewrite the tag, historical files, or public package contents

#### Scenario: A release dispatch selects only its remote tag source

- **WHEN** the release workflow checks out and validates its requested tag
- **THEN** checkout explicitly resolves `refs/tags/<tag>` rather than an ambiguous ref
- **AND** shell commands receive the tag as quoted data rather than source text
- **AND** preflight rejects a checked-out commit that differs from the exact remote tag commit
- **AND** GitHub Release and npm deployment jobs are available only from `main`
- **AND** the candidate's manifest commit matches the checked-out tag commit
- **AND** the immutable tag ruleset blocks later updates and deletions without bypass

#### Scenario: A prerelease is requested before channel publishing is supported

- **WHEN** a release tag identifies a prerelease package version
- **THEN** build preflight fails before producing a candidate or creating a GitHub Release
- **AND** it reports that stable releases are the only supported release channel

### Requirement: Published verification distinguishes workflow and tag identities

The read-only published-release verifier SHALL cryptographically verify the npm signature and SLSA provenance for the exact published package and canonical GitHub Release tarball. It SHALL require the signed provenance subject digest to match the canonical tarball, its publisher workflow repository and path to be the reviewed release workflow on `main`, and its workflow commit to match the exact successful GitHub Actions `workflow_dispatch` run and attempt named by the attestation. The verifier SHALL require release jobs to complete in build, GitHub Release, then npm publication order, and require their source-validation, canonical-asset-comparison, publication, and registry-provenance steps to succeed in order, with canonical comparison preceding publication. Separately, it SHALL require the release manifest source commit to match the immutable remote tag commit. It SHALL NOT equate the publisher workflow commit with the protected source-tag commit.

#### Scenario: A manually dispatched release has distinct workflow and tag commits

- **WHEN** npm returns a cryptographically verified provenance statement for a package whose workflow dispatch ran from protected `main`
- **AND** the statement subject matches the canonical release tarball and the referenced run and required steps succeeded
- **AND** the canonical manifest commit matches the requested immutable tag
- **THEN** published verification succeeds even when the workflow commit differs from the tag commit

#### Scenario: The signed workflow run does not match the provenance

- **WHEN** the attestation invocation identifies a missing, unsuccessful, non-dispatch, non-`main`, or different workflow run or attempt
- **OR** the signed workflow commit differs from the run's head commit
- **THEN** published verification fails closed

#### Scenario: The published artifact or source tag differs

- **WHEN** the signed subject digest differs from the canonical release tarball
- **OR** the release manifest source commit differs from the remote tag commit
- **OR** a required source-validation, canonical-comparison, publication, or provenance step did not succeed
- **THEN** published verification fails closed without modifying the tag, release, or registry

### Requirement: The npm tarball is constrained to declared package contents

The npm package SHALL declare a curated `files` allowlist for its universal runtime and consumer guidance. Package validation SHALL inspect the actual tarball, reject every path outside that allowlist, and reject relative Markdown links that do not resolve inside the extracted tarball. Repository-only Companion, Stitch, upstream status/release documents and non-core images SHALL NOT be included.

#### Scenario: A tarball contains a path outside the package allowlist

- **WHEN** a path appears in the actual npm tarball but does not match an exact allowed path or allowed directory in `package.json#files`
- **THEN** package validation fails and names the unexpected path

#### Scenario: A retained document links to a file absent from the tarball

- **WHEN** a packaged Markdown document contains a relative inline or reference link whose decoded path is not present in the extracted tarball
- **THEN** package validation fails and names the document and unresolved link

#### Scenario: Companion and prototype documentation remain in the repository

- **WHEN** npm packages the core CLI
- **THEN** no path under `docs/companion/`, `docs/stitch uxui/`, or `docs/assets/` is present in the tarball
- **AND** repository validation continues to retain those source documents unchanged

### Requirement: New release manifests record package inventory metrics

The release packer SHALL record the npm file count and unpacked tarball bytes in every newly generated release manifest, in addition to its existing compressed byte count and digest. Candidate verification SHALL require finite positive inventory metrics; published verification SHALL accept historical manifests only when both fields are absent and SHALL reject partial or invalid metric pairs.

#### Scenario: A new candidate records its package inventory

- **WHEN** the pinned npm client produces a tested package tarball
- **THEN** `release-manifest.json` records its entry count as `fileCount`
- **AND** it records its unpacked size as `unpackedBytes`
- **AND** candidate verification accepts those values only when they are positive bounded integers

#### Scenario: A historical published manifest predates inventory metrics

- **WHEN** read-only published verification checks a canonical release manifest with neither `fileCount` nor `unpackedBytes`
- **THEN** the historical manifest remains verifiable under the existing identity and checksum rules
- **BUT** a manifest with only one metric or malformed metrics fails closed

### Requirement: Every pull request rehearses the release package
CI SHALL pack and smoke-test the release without publishing it, in one job that `CI / required` depends on. Every
versioned binary SHALL be declared in `.gitattributes`.

#### Scenario: A pull request would break packing (P1)
- **WHEN** a pull request leaves the repository in a state the release packer rejects
- **THEN** a job required by `CI / required` fails before any tag exists
- **PRUEBA** `test/release-ready.test.mjs` :: la CI empaca la release en cada PR, en un solo trabajo exigido

#### Scenario: A binary is added without declaring it (P1)
- **WHEN** a versioned binary is governed by `eol=lf`
- **THEN** the test suite names the file, and the packer says to save it as UTF-8 if it is text, or which line
  `.gitattributes` needs if it is not
- **PRUEBA** `test/release-ready.test.mjs` :: todo binario versionado está declarado en .gitattributes
- **PRUEBA** `test/release-ready.test.mjs` :: empacar dice cómo declarar un binario y no pide una copia nueva
- **PRUEBA** `test/release-ready.test.mjs` :: un texto en UTF-16 se guarda en UTF-8, y con un CRLF a la vez salen los dos consejos una sola vez

### Requirement: A forgotten version fails before the tag
Repository checks SHALL compare with `package.json` every manifest, lock and documented command that repeats the package
version, and the version that heads the changelog, and SHALL name the file and the expected value. Two places are
excluded: versions written in prose, and the dated evidence in `docs/companion`. The changelog decides which commands
are valid: with entries under «Unreleased», a document other than the README may name a later version; without them,
every command SHALL name the current one. A command that only views or deprecates a version does not count.

#### Scenario: A lock or the blueprint keeps the old version (P1)
- **WHEN** `package.json` changes its version and a lock or a blueprint file does not
- **THEN** `check:package` fails with the file, the value found and the expected value
- **PRUEBA** `test/supply-chain.test.mjs` :: olvidar la versión en un lock o en el blueprint falla con el archivo y el valor esperado

#### Scenario: A document or the changelog keeps another version when releasing (P1)
- **WHEN** «Unreleased» is empty and a documented command names another version, or another version heads the
  changelog
- **THEN** `check:docs` fails with the file and the expected value
- **PRUEBA** `test/release-ready.test.mjs` :: al publicar, cada comando de los documentos nombra la versión que sale
- **PRUEBA** `test/release-ready.test.mjs` :: la versión de package.json encabeza el registro; no basta con que aparezca más abajo
- **PRUEBA** `test/release-ready.test.mjs` :: check:docs falla si se sube la versión y se olvida un documento o el registro
- **PRUEBA** `test/release-ready.test.mjs` :: check:docs mira todos los documentos salvo la evidencia fechada de Companion

#### Scenario: A document describes a feature that is not published yet (P1)
- **WHEN** «Unreleased» has entries and a guide names a later version
- **THEN** `check:docs` passes, and it still fails for an older version
- **PRUEBA** `test/release-ready.test.mjs` :: entre publicaciones un documento puede nombrar la versión que viene, no una vieja

#### Scenario: A document views or deprecates an old version (P1)
- **WHEN** a document tells the reader to run `npm view` or `npm deprecate` on an old version
- **THEN** `check:docs` accepts it, and it still rejects a command that installs that version
- **PRUEBA** `test/release-ready.test.mjs` :: consultar o retirar una versión vieja no es instalarla

### Requirement: The packed release passes an acceptance test
CI SHALL pack the release, install it the way a project does and check fourteen facts that a user can observe, on
Windows and Linux. `CI / required` SHALL fail when that test fails, is skipped or is missing.

#### Scenario: A project uses the packed release (P1)
- **WHEN** an existing web adds the packed release with one command, installs it with npm and works with it
- **THEN** its own files stay as they were, normal work passes, and a proven change closes
- **AND** unrequested code, sensitive code, a forbidden path and an unproven request are rejected
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 1a añadir PEOS es un solo comando
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 1b npm install y npm ci funcionan y el lock es del proyecto
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 4a 200 líneas que nadie pidió, el acceso o lo que no se toca: el commit se rechaza
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 4c con un pedido olvidado y una prueba que no existe no se puede cerrar
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 4e con cada pedido probado y en verde se cierra sin escribir JSON

#### Scenario: Normal npm work raises no alarm (P3)
- **WHEN** a person installs a dependency with npm and edits the README
- **THEN** `sync --check` and `upgrade --check` report no drift
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 3a instalar una dependencia y editar el README no da falsa alarma

#### Scenario: It runs from a Git hook (P1)
- **WHEN** Git exports `GIT_DIR` and the environment that the acceptance test uses starts a repository
- **THEN** it is created in its own folder and the other one does not change. This proof runs that `git init`, not the whole
  acceptance test
- **PRUEBA** `test/supply-chain.test.mjs` :: la prueba de aceptación no toca el repositorio de quien la corre desde un hook

#### Scenario: The job stops being required (P1)
- **WHEN** the CI workflow drops a system or the Node that can run 1.0.0, tolerates a failure or no longer reads the result of the job
- **THEN** `npm run check:workflows` fails
- **PRUEBA** `test/supply-chain.test.mjs` :: CI / required exige la prueba de aceptación en Windows y Linux

