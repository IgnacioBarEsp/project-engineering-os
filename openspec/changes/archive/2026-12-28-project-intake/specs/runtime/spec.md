## ADDED Requirements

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
