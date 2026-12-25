## ADDED Requirements

### Requirement: The packed release passes an acceptance test
CI SHALL pack the release, install it the way a project does and check fourteen facts that a user can observe, on
Windows and Linux. `CI / required` SHALL fail when that test fails, is skipped or is missing.

#### Scenario: A project uses the packed release (P1)
- **WHEN** an existing web adds the packed release with one command, installs it with npm and works with it
- **THEN** its own files stay as they were, normal work passes, and a proven change closes
- **AND** unrequested code, sensitive code, a forbidden path and an unproven request are rejected
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 1a añadir PEOS es un solo comando
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 1b npm install y npm ci funcionan y el lock es del proyecto
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 4a 200 líneas que nadie pidió, el acceso o lo que no se toca: el commit se rechaza
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 4c con un pedido olvidado y una prueba que no existe no se puede cerrar
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 4e con cada pedido probado y en verde se cierra sin escribir JSON

#### Scenario: Normal npm work raises no alarm (P3)
- **WHEN** a person installs a dependency with npm and edits the README
- **THEN** `sync --check` and `upgrade --check` report no drift
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 3a instalar una dependencia y editar el README no da falsa alarma

#### Scenario: It runs from a Git hook (P1)
- **WHEN** Git exports `GIT_DIR` and the environment that the acceptance test uses starts a repository
- **THEN** it is created in its own folder and the other one does not change. This proof runs that `git init`, not the whole
  acceptance test
- **PRUEBA** `test/supply-chain.test.mjs` :: la prueba de aceptación no toca el repositorio de quien la corre desde un hook

#### Scenario: The job stops being required (P1)
- **WHEN** the CI workflow drops a system or the Node that can run 1.0.0, tolerates a failure or no longer reads the result of the job
- **THEN** `npm run check:workflows` fails
- **PRUEBA** `test/supply-chain.test.mjs` :: CI / required exige la prueba de aceptación en Windows y Linux
