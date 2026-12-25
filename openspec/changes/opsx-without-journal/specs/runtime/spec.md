## ADDED Requirements

### Requirement: A cut OPSX adaptation leaves a working next step
`opsx-adapt` and `opsx-check` SHALL ignore and keep a transaction folder without `journal.json`, even with
backups. With an unreadable journal, both SHALL name the folder to move and the command to run.

#### Scenario: The process dies before the journal is saved
- **WHEN** `opsx-adapt` runs again
- **THEN** it completes and `opsx-check` passes
- **AND** an incomplete transaction next to that folder is still recovered

#### Scenario: The journal is unreadable
- **WHEN** `opsx-adapt` runs
- **THEN** it exits with code 2 and writes nothing
- **AND** following its advice leaves `opsx-check` passing
