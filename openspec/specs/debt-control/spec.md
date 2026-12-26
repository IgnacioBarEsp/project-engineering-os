# Debt Control

## Purpose

Definir cómo se verifica, presupuesta y conserva la deuda residual para impedir que un cierre SDD o una
operación del constructor oculte riesgos pendientes.
## Requirements
### Requirement: Residual findings are classified, not narrated

An SDD close that found something SHALL capture it in an immutable assessment. A close with no findings
SHALL NOT need one, and an absent assessment SHALL NOT hide open Blockers or Majors recorded by that flow.
Warnings and scanner output SHALL remain candidates until evidence classifies, refutes, resolves or exceptions them.

#### Scenario: A candidate cannot be verified

- **WHEN** current evidence does not establish impact
- **THEN** it is not charged as technical debt
- **AND** the assessment records the classification and evidence

#### Scenario: A close found nothing (P1)

- **WHEN** debt is configured and the change has no assessment and no open Blocker or Major in the registry
- **THEN** the pre-archive gate passes and states that no finding was recorded
- **PRUEBA** `test/debt/gates.test.mjs` :: pre-archive: sin hallazgos no hace falta assessment

#### Scenario: The assessment of a serious finding disappears (P2)

- **WHEN** the registry keeps an open Blocker or Major from a change whose assessment is missing
- **THEN** the pre-archive gate fails and names the finding
- **PRUEBA** `test/debt/gates.test.mjs` :: pre-archive: borrar el assessment no esconde un Major abierto

### Requirement: Budget pauses the owning plan

Verified Blockers/Majors, expired exceptions, recurrence, five residual flows or budget threshold SHALL
trigger one idempotent remediation issue. Only cross-cutting critical debt SHALL pause all plans.

#### Scenario: A plan reaches its budget

- **WHEN** the registry evaluation reaches the configured threshold
- **THEN** pre-propose blocks ordinary product work for that plan
- **AND** permits remediation, security, incident or rollback work

### Requirement: Debt data survives runtime operations

Policy, registry and assessments SHALL remain project-owned and SHALL NOT be deleted by constructor
upgrade or rollback unless they were explicit operations with verified backups.

#### Scenario: Constructor upgrade is rolled back

- **WHEN** a package upgrade transaction is reverted
- **THEN** debt data outside the operation remains byte-identical
- **AND** pause state is still derived from the registry

### Requirement: Upstream closes work through captured debt evidence

The upstream SHALL maintain configured policy, registry and captured assessments independently of consumer seeds. Historical imports SHALL preserve source evidence and document ownership normalization. Its validation SHALL fail if debt configuration disappears, and readiness archive SHALL report the debt recorded for each change. Historical reconciliation SHALL identify the intended existing registry ID explicitly, preserve prior immutable assessments and unrelated items, and distinguish historical evidence from current verification. A partial reconciliation SHALL NOT imply completion of its remaining remediation backlog.

#### Scenario: Previously resolved historical debt

- **WHEN** an imported finding has already been corrected by integrated changes
- **THEN** a remediation assessment SHALL resolve it with current evidence instead of deleting historical assessments

#### Scenario: Missing upstream configuration

- **WHEN** upstream debt configuration is absent
- **THEN** the upstream validation SHALL fail rather than accepting an unconfigured SKIP as health

#### Scenario: Changed candidate title leaves an original ID open

- **WHEN** a historical remediation resolved an equivalent finding under a different fingerprint and the intended original item remains open
- **THEN** the new approved remediation SHALL resolve the original by its exact ID using the existing capture operation
- **AND** it SHALL leave the equivalent resolved item, matching algorithm and historical assessments unchanged

#### Scenario: One-item reconciliation in a larger backlog

- **WHEN** the approved reconciliation targets one of 37 open items in a 50-item registry
- **THEN** verification SHALL require all 50 IDs to remain, precisely the intended item to change to resolved, and the other 49 objects to remain identical
- **AND** all other fields of the intended item, other than status, resolution and updatedAt, SHALL remain identical
- **AND** the remaining 36 items SHALL remain open and the umbrella issue SHALL NOT be closed by this phase

#### Scenario: Capture is repeated or interrupted

- **WHEN** the same approved input is captured again after a completed capture
- **THEN** the assessment and registry SHALL remain byte-identical and the operation SHALL report no-op
- **WHEN** the assessment was recorded but the registry update was interrupted
- **THEN** recapturing the same input SHALL converge without deletion or rewriting of evidence

#### Scenario: A valid ID is outside the approved scope

- **WHEN** the phase input resolves another existing ID or includes any additional resolution
- **THEN** the phase-specific preflight SHALL reject that input before capture
- **AND** a post-capture verifier SHALL reject a mutated result affecting any unrelated item
- **AND** this SHALL NOT be represented as a new rejection rule of the generic debt CLI

#### Scenario: Identity or historical evidence is invalid

- **WHEN** the capture input refers to an absent ID or changes input for a previously captured flow
- **THEN** the capture SHALL fail without overwriting prior evidence or registry bytes
- **WHEN** a phase result changes an old assessment, configuration, budget, occurrence or item classification
- **THEN** the phase verification SHALL fail rather than accept a partial match as success

#### Scenario: Installed evidence is historical

- **WHEN** current static inspection confirms retained guard mechanisms but the installed journey evidence comes from an older recorded commit
- **THEN** the reconciliation SHALL identify both provenances and the guard's declared exclusions
- **AND** it SHALL NOT claim a fresh installer run, complete package-byte coverage, human acceptance or binary identity with the current installation

#### Scenario: Candidate recovery before integration

- **WHEN** the phase capture fails its invariants before integration
- **THEN** recovery SHALL preserve the rejected candidate and its assessments separately while selecting a verified baseline copy for resumed work
- **AND** the rehearsal SHALL demonstrate baseline hashes and read-only debt health without deleting historical evidence
- **AND** it SHALL NOT claim a supported post-merge reopen command or restore only the registry while leaving contradictory resolution evidence active

#### Scenario: Protected integration is externally blocked

- **WHEN** local reconciliation checks pass but required CI fails on an unresolved upstream dependency audit
- **THEN** the phase SHALL retain its evidence and explicit integration blocker
- **AND** it SHALL NOT weaken protections, merge red, mark the umbrella completed or declare its owning handoff finished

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

### Requirement: Sending debt does not depend on the board manifest

With `github.mode: auto`, `debt sync` SHALL be `required` in a project with PEOS installed, even if its configuration still names the retired board manifest, and `off` without PEOS. A manifest chosen by the project SHALL still decide. When the person had deleted the retired manifest, which was how to turn the sending off, it SHALL stay `off` after any upgrade until the person writes a mode, and `debt sync` SHALL say so and how to turn it on.

#### Scenario: The board manifest left (P1)
- **WHEN** a project upgrades and loses the untouched `product-os.json`
- **THEN** `debt sync` keeps sending instead of turning off in silence
- **PRUEBA** `test/debt/github.test.mjs` :: un proyecto con PEOS sigue enviando su deuda sin el manifiesto del tablero (P1)

#### Scenario: The person had turned it off by deleting the manifest (P1)
- **WHEN** that project upgrades, syncs and runs `debt sync`
- **THEN** GitHub is never called and one line says that sending is off and which mode turns it on
- **PRUEBA** `test/retired-features.test.mjs` :: quien apagó el envío de deuda borrando el tablero lo sigue teniendo apagado al actualizar (P1)
- **PRUEBA** `test/debt/github.test.mjs` :: quien borró el manifiesto del tablero no envía su deuda hasta que escriba el modo (P1)

