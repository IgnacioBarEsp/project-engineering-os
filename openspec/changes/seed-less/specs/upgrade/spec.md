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
