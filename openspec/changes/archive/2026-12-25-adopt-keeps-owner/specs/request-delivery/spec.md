## ADDED Requirements
### Requirement: A line added at the end of the decisions stays in force
In the seeded `DECISIONES.md` the rules in force SHALL be the last section. `project-os status` and the session hook SHALL read both orders.

#### Scenario: A rule is appended to the file (P3)
- **WHEN** a line is added at the end of the seeded file, or the file still has the former order
- **THEN** the agent receives each line under the section where it is written, and the added one as in force
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: una regla agregada al final de DECISIONES.md llega como vigente
