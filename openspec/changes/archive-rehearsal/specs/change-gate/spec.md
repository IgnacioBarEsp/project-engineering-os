## ADDED Requirements

### Requirement: The closing check rehearses the archive
`readiness-check --phase archive` SHALL have the pinned OpenSpec compute the archive of the change without writing
files, and SHALL fail with its message when OpenSpec refuses. It SHALL NOT fail for a refusal that also happens
when the specs were already synced.

#### Scenario: A published scenario got a new title (P1)
- **WHEN** a modified requirement carries `(P1)` in the title of a scenario that was published without it
- **THEN** the closing check fails before running the tests, names the scenario and says to restore its title
- **PRUEBA** `test/readiness.test.mjs` :: no aprueba lo que OpenSpec no puede archivar, y dice cómo arreglarlo

#### Scenario: The advice is followed (P1)
- **WHEN** the title is restored and the request goes in a new scenario
- **THEN** the closing check passes and the pinned OpenSpec archives the change
- **PRUEBA** `test/readiness.test.mjs` :: no aprueba lo que OpenSpec no puede archivar, y dice cómo arreglarlo

#### Scenario: The specs were already synced (P1)
- **WHEN** the change adds a requirement that the published spec already has
- **THEN** the closing check warns with the two ways out and does not fail
- **PRUEBA** `test/readiness.test.mjs` :: unas specs ya sincronizadas dan un aviso y no impiden cerrar
