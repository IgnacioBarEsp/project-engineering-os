## ADDED Requirements

### Requirement: A run cut before its journal does not block the next command
A transaction folder with neither `journal.json` nor `backups` SHALL be ignored and kept. A folder with
backups but no journal, or with an unreadable journal, SHALL stop the command and name the folder and the
recovery. `doctor` SHALL apply the same rule.

#### Scenario: The process dies while saving the first journal
- **WHEN** the next `sync`, `upgrade` or `profile enable` runs
- **THEN** it works as if the cut run had not started and `doctor` reports no broken transaction

#### Scenario: Backups without a journal or a half-written journal
- **WHEN** any of those commands runs
- **THEN** it writes nothing, exits with code 2 and names the folder to review and move
