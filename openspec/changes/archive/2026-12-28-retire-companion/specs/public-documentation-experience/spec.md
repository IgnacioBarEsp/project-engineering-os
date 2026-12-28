## ADDED Requirements

### Requirement: Independent CLI distribution
The maintained source tree and required checks SHALL support the CLI independently of the retired desktop application.

#### Scenario: Maintainer checks the CLI after retirement (P1)

- **WHEN** the maintainer checks the active product surface
- **THEN** the desktop application and release workflow are absent and the required checks operate on core jobs
- **PRUEBA** `test/retirement.test.mjs` :: CLI distribution is independent of the retired desktop application
