## ADDED Requirements

### Requirement: Upgrade changes only its own version in the npm files of the project
In `package.json` and `package-lock.json`, `upgrade` SHALL change only the version of PEOS and its lock entry. It SHALL
keep the key order, indentation and line endings, and SHALL plan no change when both already declare that version.

#### Scenario: npm install ran (P3)
- **WHEN** a person installs a dependency with npm
- **THEN** `sync --check` and `upgrade --check` report no drift
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 3a instalar una dependencia y editar el README no da falsa alarma
- **PRUEBA** `test/constructor.integration.test.mjs` :: npm install no es deriva para upgrade, que en package.json y el lock solo cambia su versión

### Requirement: A customized 1.0.0 project can be upgraded and restored
`upgrade` SHALL bring a project created with the published 1.0.0 to the packed release without changing the files that
its owner wrote, and `rollback` SHALL restore every previous byte.

#### Scenario: The owner customized the project (P2)
- **WHEN** the owner added rules, a profile, a hook, a workflow and a dependency, and runs `upgrade --apply`
- **THEN** all of them remain, `doctor` reports no failure, both checks report no drift and rollback restores every file
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6b conserva sus reglas, su perfil, su hook, su workflow y sus dependencias
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6c con npm ci queda en orden y doctor no falla
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6d rollback devuelve lo anterior byte a byte

#### Scenario: The owner edited a workflow that PEOS maintains (P2)
- **WHEN** `upgrade --apply` finds that edit
- **THEN** it names the file and writes nothing
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6a si editó un workflow de PEOS, lo nombra y no escribe nada
