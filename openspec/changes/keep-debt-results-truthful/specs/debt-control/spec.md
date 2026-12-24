## ADDED Requirements

### Requirement: A reappearing finding reopens its item

When a newly captured assessment confirms a finding, or declares it a duplicate of an item, and that item is
closed, the capture SHALL reopen the item. A confirmed finding SHALL give the reopened item its own
classification and evidence. Capturing again an assessment that is already reflected SHALL NOT reopen anything.

#### Scenario: A resolved blocker comes back

- **WHEN** one flow resolves a blocker and a later flow confirms the same finding
- **THEN** the item is open and counts both appearances
- **AND** the pre-archive gate of the later flow and `debt check` fail

#### Scenario: A minor finding comes back as a blocker

- **WHEN** a resolved minor item is confirmed again as a blocker
- **THEN** the reopened item is a blocker and pauses its plan

### Requirement: Later decisions do not invalidate captured history

`debt check` SHALL report an interrupted capture only when an assessment was recorded without its registry
update. A capture that changes what earlier assessments closed or excepted SHALL record their flows as
superseded in the registry, without editing those assessments. The findings of a superseded assessment SHALL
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
missing or empty value, or an unexpected argument SHALL end with the usage exit code before reading or writing
any debt state.

#### Scenario: Another project is checked by its path

- **WHEN** `debt check --target` names a project with an open blocker from a healthy directory
- **THEN** the result is the failure of the named project

#### Scenario: An option is misspelled

- **WHEN** a command receives an option that does not exist
- **THEN** it names the option, prints the usage and exits with 2
