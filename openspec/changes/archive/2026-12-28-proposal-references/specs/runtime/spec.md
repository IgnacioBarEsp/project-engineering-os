## ADDED Requirements

### Requirement: Carry evidence from exploration to proposal
The system SHALL remind agents to consult local memory first and report missing references in change proposals without rejecting an otherwise complete request.

#### Scenario: A proposal lacks evidence (P1)
- **WHEN** a local proposal has no visible reference section
- **THEN** the report advises how to record it, and stops warning after the section is filled
- **PRUEBA** `test/references.test.mjs` :: warn only for missing proposal evidence

#### Scenario: Agents enter through different guides (P1)
- **WHEN** an agent reads either common instructions or proposal adaptation
- **THEN** the same memory-first rule appears with details outside startup
- **PRUEBA** `test/references.test.mjs` :: same exploration order across agents
