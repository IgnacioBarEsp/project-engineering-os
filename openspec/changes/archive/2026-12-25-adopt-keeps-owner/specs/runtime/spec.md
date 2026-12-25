## MODIFIED Requirements
### Requirement: The OPSX check refuses a published capability without a redacted Purpose
The read-only OPSX check SHALL inspect every published capability under `openspec/specs/*/spec.md` and SHALL report `FAIL` when a capability declares no `## Purpose` section, declares it empty, or keeps the text that `openspec archive` seeds there.
Capabilities that already lacked it when the project adopted the constructor, according to its Git history, SHALL be a single `WARN` line instead; without that history they SHALL fail.
When the specs tree exists and cannot be read, it SHALL fail closed instead of reporting zero capabilities. When the repository has published no capability yet, it SHALL report `SKIP` and MUST NOT infer a passing verdict. It SHALL NOT inspect the deltas under `openspec/changes/**`, which legitimately declare no Purpose.
Every failure recovery SHALL name the offending spec file and what to write in it. The upstream documentation gate and the OPSX check SHALL derive this verdict from a single published module, so a consumer never receives a divergent copy.

#### Scenario: An archived capability keeps the seeded text
- **WHEN** a bootstrapped repository archives a change and runs the read-only OPSX check
- **THEN** the check fails and names that capability's spec file
- **AND** the recovery states that the seeded text under `## Purpose` must be replaced by the capability's own contract

#### Scenario: A published capability declares no Purpose
- **WHEN** a capability spec has no `## Purpose` section or leaves it empty
- **THEN** the check fails for that capability alone
- **AND** every other published capability keeps its own verdict

#### Scenario: The specs tree exists and cannot be read
- **WHEN** the specs root or an individual capability spec cannot be read
- **THEN** the check fails closed and names the unreadable path
- **AND** it does not report a passing verdict inferred from zero capabilities

#### Scenario: The repository has published no capability yet
- **WHEN** the repository has no specs root, or a specs root with no capability inside
- **THEN** the check reports `SKIP` and states that nothing has been published
- **AND** the read-only command reports no failure it cannot substantiate

#### Scenario: Change deltas stay outside the gate
- **WHEN** an active change declares delta specs under `openspec/changes/**` without a Purpose
- **THEN** the check ignores those deltas
- **AND** only published capabilities are inspected

#### Scenario: The capabilities are older than the adoption (P1)
- **WHEN** an adopted project already had capabilities without a Purpose and later publishes another one
- **THEN** the old ones are one warning line that does not fail the check, and the new one fails, as does an old one that loses its Purpose later
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: las specs de antes de PEOS sin Purpose son un solo aviso; las nuevas siguen fallando
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: en un proyecto que nació con PEOS ninguna spec cuenta como vieja
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: el workflow sembrado no nace en rojo por specs de antes y sigue revisando los cambios

## ADDED Requirements
### Requirement: The seeded archive command ends on its own
The seeded instructions SHALL teach an archive command that ends without an interactive terminal, and SHALL say when to write a missing Purpose: before archiving over an older capability, and after publishing a new one.

#### Scenario: Archiving without a terminal (P1)
- **WHEN** the seeded command archives a change with a new capability and standard input is closed
- **THEN** it exits 0 and moves the change, and the next lines name the file whose Purpose is missing
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: la orden sembrada para archivar termina sin terminal y anuncia el Purpose
