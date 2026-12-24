## ADDED Requirements

### Requirement: Companion dependency risk blocks the Companion only

CI SHALL audit the production dependencies of the Companion on every change and SHALL require that job. A
`high` or `critical` advisory SHALL fail the job when the change touches the application or its release
workflow, and SHALL remain visible as a warning otherwise. The release workflow of the Companion SHALL
keep its own blocking audit. The job SHALL fail when it cannot determine what the change touches, and
SHALL NOT report a warning as a clean audit.

#### Scenario: A core change meets an open Companion advisory (P1)

- **WHEN** a change that touches neither the application nor its release workflow is checked
- **THEN** the job succeeds, shows the finding as a warning and does not claim a clean audit
- **PRUEBA** `test/companion-audit.test.mjs` :: un aviso del Companion frena los cambios de la app y solo avisa en los demás

#### Scenario: An application change meets an open Companion advisory (P1)

- **WHEN** a change touches the application or its release workflow while a high advisory is open
- **THEN** the job fails and names files of the change
- **PRUEBA** `test/companion-audit.test.mjs` :: un aviso del Companion frena los cambios de la app y solo avisa en los demás

#### Scenario: The change cannot be computed (P1)

- **WHEN** the previous commit is unavailable
- **THEN** the job fails instead of assuming that the application is untouched
- **PRUEBA** `test/companion-audit.test.mjs` :: el alcance sale del diff real y falla cerrado si no se puede calcular
