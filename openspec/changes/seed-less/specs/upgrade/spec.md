## ADDED Requirements

### Requirement: Upgrade takes away what the seed no longer carries, unless someone edited it
`upgrade` and `sync` SHALL delete a retired managed file that is as PEOS wrote it, ignoring line endings. An edited one SHALL stay byte for byte and stop being managed, except the instruction copies that an agent loads by itself, which SHALL remain a conflict. Of the seeds owned by the project, they SHALL delete only the four that nothing reads: the capability matrix, the tool catalog and the two OpenSpec ownership notes. `upgrade` SHALL empty the example path rules when nobody edited them.

#### Scenario: Nobody edited the retired files (P1)
- **WHEN** a project created with 0.2.0, 0.5.0 or 1.0.0 is upgraded, even after an interruption
- **THEN** they are gone, a second check reports no drift and rollback restores every byte
- **PRUEBA** `test/seed.test.mjs` :: upgrade se lleva lo retirado que nadie editó, avisa antes de quitar el workflow y rollback lo devuelve

#### Scenario: The person edited them (P1)
- **WHEN** the same upgrade finds edits in the retired files or in the path rules
- **THEN** it finishes, those files keep their bytes and editing or deleting them later is not drift
- **PRUEBA** `test/seed.test.mjs` :: upgrade deja lo retirado que la persona editó, desde ahora suyo, y no avisa de un workflow que sigue

#### Scenario: The retired workflow may be a required check (P1)
- **WHEN** `project-constructor.yml` is going to be deleted, by `upgrade` or by `sync`
- **THEN** the check says so before writing, and explains which required check to replace so pull requests do not wait forever
- **PRUEBA** `test/seed.test.mjs` :: upgrade se lleva lo retirado que nadie editó, avisa antes de quitar el workflow y rollback lo devuelve
- **PRUEBA** `test/seed.test.mjs` :: sync con una versión nueva avisa igual de que el workflow se va

## MODIFIED Requirements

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
- **WHEN** `upgrade --apply` finds that edit in the workflow of 1.0.0, which the new release no longer carries
- **THEN** the workflow stays byte for byte and becomes the owner's
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6b conserva sus reglas, su perfil, su hook, su workflow y sus dependencias

#### Scenario: The owner edited a copy of the instructions that an agent loads by itself (P1)
- **WHEN** `upgrade --apply` finds that edit
- **THEN** it names the file and writes nothing
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6a si editó una copia de las instrucciones, la nombra y no escribe nada
