## ADDED Requirements

### Requirement: Seeds that PEOS no longer uses leave only if nobody touched them

`upgrade` SHALL delete a project-owned seed that the blueprint retired when its content is the one a published version left, with either line ending, and PEOS created it. It SHALL keep every edited or adopted one, also in later upgrades, and every file PEOS did not seed. `rollback` SHALL restore the same bytes, also after an interrupted upgrade.

#### Scenario: Nobody edited them (P1)
- **WHEN** a 1.0.0 project upgrades with its catalog, board manifest and issue package as seeded
- **THEN** they are deleted, `onboarding-state.json` and `tracker.json` stay, and `rollback` restores every byte
- **PRUEBA** `test/retired-features.test.mjs` :: al actualizar se va lo que nadie tocó y rollback lo devuelve byte a byte (P1)
- **PRUEBA** `test/retired-features.test.mjs` :: si se corta mientras borra, repetir termina y rollback lo devuelve (P1)

#### Scenario: The person edited or already had them (P2)
- **WHEN** one of those files has any change, or was adopted
- **THEN** it keeps its bytes after every upgrade
- **PRUEBA** `test/retired-features.test.mjs` :: al actualizar se queda lo que la persona editó o ya tenía (P1)
