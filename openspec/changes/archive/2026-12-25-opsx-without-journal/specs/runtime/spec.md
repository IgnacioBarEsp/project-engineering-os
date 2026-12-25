## ADDED Requirements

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
