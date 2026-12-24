## MODIFIED Requirements

### Requirement: Ownership prevents silent overwrite

Every managed target SHALL declare constructor, human-overlay, project or external OpenSpec ownership.
Human or project content SHALL be preserved unless an explicit migration validates the expected hash.
Only constructor-owned files and managed overlay blocks SHALL count as repository drift when their content
changes; a changed or removed project-owned file SHALL NOT be a tracked state difference. Comparing an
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

#### Scenario: Git checks out the repository with CRLF

- **WHEN** a clone or worktree is created with `core.autocrlf=true`, with or without a project `.gitattributes`
- **THEN** `sync --check` reports no conflicts and exits with code 0, and doctor passes `harness.parity`
- **AND** an edited constructor-owned file is still reported as a conflict
