## ADDED Requirements

### Requirement: The closing check rehearses the archive
`readiness-check --phase archive` SHALL have the pinned OpenSpec compute the archive of the change without writing
files, and SHALL fail with its message when OpenSpec refuses. It SHALL only warn when this work already changed
every published spec that the change touches.

#### Scenario: A published scenario got a new title (P1)
- **WHEN** a modified requirement carries `(P1)` in the title of a scenario that was published without it
- **THEN** the closing check fails before running the tests, names the scenario and says to restore its title
- **PRUEBA** `test/readiness.test.mjs` :: no aprueba lo que OpenSpec no puede archivar, y dice cómo arreglarlo

#### Scenario: The advice is followed (P1)
- **WHEN** the title is restored and the request goes in a new scenario
- **THEN** the closing check passes and the pinned OpenSpec archives the change
- **PRUEBA** `test/readiness.test.mjs` :: no aprueba lo que OpenSpec no puede archivar, y dice cómo arreglarlo

#### Scenario: The specs were already synced (P1)
- **WHEN** this work already wrote the change into every published spec it touches
- **THEN** the closing check warns, names `--skip-specs` and does not fail
- **PRUEBA** `test/readiness.test.mjs` :: solo perdona el rechazo de OpenSpec si este trabajo ya sincronizó todas sus specs

#### Scenario: The refusal is a real error (P1)
- **WHEN** the change adds a requirement that was published before, removes one that does not exist, or synced only
  part of its specs
- **THEN** the closing check fails
- **PRUEBA** `test/readiness.test.mjs` :: solo perdona el rechazo de OpenSpec si este trabajo ya sincronizó todas sus specs

#### Scenario: A requirement is retired (P1)
- **WHEN** a removed requirement names the request it answers
- **THEN** the closing check does not ask it for WHEN and THEN
- **PRUEBA** `test/readiness.test.mjs` :: retirar un requisito que nombra el pedido no pide un escenario
