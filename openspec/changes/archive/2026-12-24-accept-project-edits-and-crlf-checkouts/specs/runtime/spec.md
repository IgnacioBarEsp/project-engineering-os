## MODIFIED Requirements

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
