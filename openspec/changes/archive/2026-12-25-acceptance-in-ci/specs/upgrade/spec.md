## ADDED Requirements

### Requirement: A customized 1.0.0 project can be upgraded and restored
`upgrade` SHALL bring a project created with the published 1.0.0 to the packed release and keep the rules, profiles,
hooks, workflows, scripts and dependencies of its owner. `rollback` SHALL restore every previous byte.

#### Scenario: The owner customized the project (P2)
- **WHEN** the owner added rules, a profile, a hook, a workflow, a script and a dependency, and runs `upgrade --apply`
- **THEN** the project declares the higher version, all of them remain, every file that PEOS maintains is the one that a
  new project with the same settings gets, `doctor` reports no failure, both checks report no drift, a commit with
  unrequested code is rejected and rollback restores every file
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6b conserva sus reglas, su perfil, su hook, su workflow y sus dependencias
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6c con npm ci queda en orden, doctor no falla y el commit se revisa
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6d rollback devuelve lo anterior byte a byte

#### Scenario: The owner edited a workflow that PEOS maintains (P2)
- **WHEN** `upgrade --apply` finds that edit
- **THEN** it names the file and writes nothing
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6a si editó un workflow de PEOS, lo nombra y no escribe nada
