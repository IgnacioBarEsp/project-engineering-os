## ADDED Requirements

### Requirement: Upgrade refreshes untouched seeds that ask for retired work
When `openspec/config.yaml` or `.project-os/openspec-ownership.json` is identical to its 1.0.0 seed, ignoring line endings, `upgrade --apply` SHALL replace it inside the upgrade transaction, keep it project-owned and let the neutral adapter refresh the managed OpenSpec blocks. It SHALL NOT modify an edited file; it SHALL finish by naming the lines that still ask for a retired file.

#### Scenario: Neither file was edited (P3)
- **WHEN** a project created with 1.0.0 is upgraded
- **THEN** no seed or managed block asks for a retired file, `sync --check` and `opsx-check` pass, and rollback restores the previous texts
- **PRUEBA** `test/constructor.integration.test.mjs` :: upgrade renueva las semillas intactas de 1.0.0 que piden lo retirado y rollback las devuelve

#### Scenario: The upgrade was interrupted (P3)
- **WHEN** the upgrade stops after replacing the files and is run again
- **THEN** it SHALL resume and also refresh the managed OpenSpec blocks
- **PRUEBA** `test/constructor.integration.test.mjs` :: upgrade reanudado también pone al día los comandos de OpenSpec

#### Scenario: A file was edited (P3)
- **WHEN** the project changed one of them and it still asks for a retired file
- **THEN** upgrade SHALL leave its bytes unchanged and end with the file, the line and what to remove
- **PRUEBA** `test/constructor.integration.test.mjs` :: upgrade no toca una semilla editada y dice al final qué quitarle
