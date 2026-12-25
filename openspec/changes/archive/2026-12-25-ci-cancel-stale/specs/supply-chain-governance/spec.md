## ADDED Requirements

### Requirement: Only a newer commit of the same pull request cancels a CI run
CI SHALL cancel the unfinished run of a pull request when a newer run of that pull request starts, and SHALL group those
runs by pull request number. Every run of `main` SHALL have a group of its own, so none is cancelled or left waiting. A
cancelled run SHALL NOT satisfy `CI / required`. The workflow check SHALL reject any other cancellation rule in `ci.yml`.

#### Scenario: A pull request receives a newer commit (P1)
- **WHEN** a commit is pushed while the run of the previous commit of that pull request is unfinished
- **THEN** the previous run is cancelled, and the runs of `main` and of other pull requests are not
- **PRUEBA** `test/ci-cancel-stale.test.mjs` :: check:workflows exige cancelar la corrida reemplazada de un PR, y ninguna otra

#### Scenario: A run is cancelled before its jobs finish (P1)
- **WHEN** any job that `CI / required` depends on ends cancelled
- **THEN** `CI / required` still runs and fails
- **PRUEBA** `test/ci-cancel-stale.test.mjs` :: una corrida cancelada deja CI / required en rojo

#### Scenario: Someone extends the cancellation to main (P1)
- **WHEN** `ci.yml` cancels on every event, groups the runs of `main` together or declares a second rule in a job
- **THEN** `check:workflows` fails and says which runs may be cancelled
- **PRUEBA** `test/ci-cancel-stale.test.mjs` :: check:workflows exige cancelar la corrida reemplazada de un PR, y ninguna otra
