## ADDED Requirements

### Requirement: A reappearing finding reopens its item

When a newly captured assessment confirms a finding, or declares it a duplicate of an item, and that item is
closed, the capture SHALL reopen the item. It SHALL also reopen an open or excepted item confirmed with a
higher severity. A confirmed finding SHALL give the reopened item its own classification and evidence. A
candidate already resolved SHALL NOT reopen an item, and the order of the candidates SHALL NOT change the
result. Capturing again an assessment that is already reflected SHALL NOT reopen anything.

#### Scenario: A resolved blocker comes back

- **WHEN** one flow resolves a blocker and a later flow confirms the same finding
- **THEN** the item is open and counts both appearances
- **AND** the pre-archive gate of the later flow and `debt check` fail

#### Scenario: A minor finding comes back as a blocker

- **WHEN** a minor item that is open, excepted or resolved is confirmed as a blocker
- **THEN** the reopened item is a blocker and pauses its plan

### Requirement: Later decisions do not invalidate captured history

`debt check` SHALL report an interrupted capture only when an assessment was recorded without its registry
update. When a capture leaves an earlier assessment no longer reflected, it SHALL record that flow as
superseded in the registry, without editing the assessment. The findings of a superseded assessment SHALL
still be required in the registry.

#### Scenario: An accepted exception is later resolved or renewed

- **WHEN** one flow excepts an item and a later flow resolves it or renews the exception
- **THEN** `debt check` does not report the first flow as interrupted
- **AND** capturing the first flow again changes nothing

#### Scenario: A capture was really interrupted

- **WHEN** an assessment that finds, closes or reopens an item exists without its registry update
- **THEN** `debt check` fails for that flow
- **AND** capturing the same input again converges

### Requirement: The debt CLI rejects input it does not understand

Every `project-os debt` command SHALL accept `--target` as an equivalent of `--root`. An unknown option, a
missing or empty value, an unexpected argument or a target that does not exist SHALL end with the usage exit code before reading or writing
any debt state. An empty `--labels` SHALL mean an issue without labels.

#### Scenario: Another project is checked by its path

- **WHEN** `debt check --target` names a project with an open blocker from a healthy directory
- **THEN** the result is the failure of the named project

#### Scenario: An option is misspelled

- **WHEN** a command receives an option that does not exist
- **THEN** it names the option, prints the usage and exits with 2
