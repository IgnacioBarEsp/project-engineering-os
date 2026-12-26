## MODIFIED Requirements

### Requirement: Companion dependency risk blocks the Companion only

CI SHALL audit the production dependencies of the Companion on every change and SHALL require that job. A
`high` or `critical` advisory SHALL fail the job when the change touches the application or its release
workflow, and SHALL remain visible as a warning otherwise. The application's own tests, in
`apps/companion/qa`, SHALL NOT count as the application: its installer rejects that folder. The release workflow of the Companion SHALL
run its own blocking audit before it builds. The job SHALL fail when it cannot determine what the change
touches or when the base of the pull request is not `main`, and SHALL NOT report a warning as a clean audit.

#### Scenario: A core change meets an open Companion advisory (P1)

- **WHEN** a change that touches neither the application nor its release workflow is checked
- **THEN** the job succeeds, shows the finding as a warning and does not claim a clean audit
- **PRUEBA** `test/companion-audit.test.mjs` :: un aviso del Companion frena los cambios de la app y solo avisa en los demás

#### Scenario: An application change meets an open Companion advisory (P1)

- **WHEN** a change touches the application or its release workflow while a high advisory is open
- **THEN** the job fails and names files of the change
- **PRUEBA** `test/companion-audit.test.mjs` :: un aviso del Companion frena los cambios de la app y solo avisa en los demás

#### Scenario: A core change edits only the tests of the application (P2)

- **WHEN** a high advisory is open and the change touches nothing of the application but `apps/companion/qa`
- **THEN** the job succeeds and shows the finding as a warning
- **AND** a file moved from the application into that folder still fails the job
- **PRUEBA** `test/companion-audit.test.mjs` :: el alcance sale del diff real y falla cerrado si no se puede calcular

#### Scenario: A stacked pull request hides an application change (P1)

- **WHEN** a pull request targets a branch other than `main` while a high advisory is open
- **THEN** the job fails, so its result cannot be reused after changing the base to `main`
- **PRUEBA** `test/companion-audit.test.mjs` :: un PR apilado no obtiene el aviso en lugar del bloqueo

#### Scenario: The release audit is removed or masked (P1)

- **WHEN** the Companion release workflow loses its audit, moves it after the build or runs another command after it in the same step
- **THEN** the workflow check fails
- **PRUEBA** `test/companion-audit.test.mjs` :: la publicación de la app conserva su auditoría antes de construir

#### Scenario: The change cannot be computed (P1)

- **WHEN** the previous commit is unavailable
- **THEN** the job fails instead of assuming that the application is untouched
- **PRUEBA** `test/companion-audit.test.mjs` :: el alcance sale del diff real y falla cerrado si no se puede calcular
