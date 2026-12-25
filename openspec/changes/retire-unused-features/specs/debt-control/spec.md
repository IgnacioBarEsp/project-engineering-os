## ADDED Requirements

### Requirement: Sending debt does not depend on the board manifest

With `github.mode: auto`, `debt sync` SHALL be `required` in a project with PEOS installed, even if its configuration still names the retired board manifest, and `off` without PEOS. A manifest chosen by the project SHALL still decide.

#### Scenario: The board manifest left (P1)
- **WHEN** a project upgrades and loses the untouched `product-os.json`
- **THEN** `debt sync` keeps sending instead of turning off in silence
- **PRUEBA** `test/debt/github.test.mjs` :: un proyecto con PEOS sigue enviando su deuda sin el manifiesto del tablero (P1)
