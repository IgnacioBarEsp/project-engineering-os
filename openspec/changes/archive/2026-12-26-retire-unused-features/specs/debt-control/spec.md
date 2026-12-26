## ADDED Requirements

### Requirement: Sending debt does not depend on the board manifest

With `github.mode: auto`, `debt sync` SHALL be `required` in a project with PEOS installed, even if its configuration still names the retired board manifest, and `off` without PEOS. A manifest chosen by the project SHALL still decide. When the person had deleted the retired manifest, which was how to turn the sending off, it SHALL stay `off` after any upgrade until the person writes a mode, and `debt sync` SHALL say so and how to turn it on.

#### Scenario: The board manifest left (P1)
- **WHEN** a project upgrades and loses the untouched `product-os.json`
- **THEN** `debt sync` keeps sending instead of turning off in silence
- **PRUEBA** `test/debt/github.test.mjs` :: un proyecto con PEOS sigue enviando su deuda sin el manifiesto del tablero (P1)

#### Scenario: The person had turned it off by deleting the manifest (P1)
- **WHEN** that project upgrades, syncs and runs `debt sync`
- **THEN** GitHub is never called and one line says that sending is off and which mode turns it on
- **PRUEBA** `test/retired-features.test.mjs` :: quien apagó el envío de deuda borrando el tablero lo sigue teniendo apagado al actualizar (P1)
- **PRUEBA** `test/debt/github.test.mjs` :: quien borró el manifiesto del tablero no envía su deuda hasta que escriba el modo (P1)
