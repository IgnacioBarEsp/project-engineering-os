## ADDED Requirements

### Requirement: The agent can always read what was asked

`project-os status` SHALL print in at most 2048 bytes the open change, its requests in the person's words, its scope, what the gate says is missing and the decisions in `DECISIONES.md`, and SHALL end with a `/goal` line whose only completion signal is the gate. It SHALL exit 0 and say what is missing or broken. It SHALL say when it left something out.

#### Scenario: A change is open (P1)
- **WHEN** a change has two requests and one has no scenario
- **THEN** both requests, the scope and the missing scenario are printed, and the last line is the goal
- **PRUEBA** `test/status.test.mjs` :: con un cambio abierto dice pedido, alcance, qué falta y termina en /goal

#### Scenario: Something is broken (P3)
- **WHEN** there is no repository, no open change or an unreadable proposal
- **THEN** it exits 0 and says what to do
- **PRUEBA** `test/status.test.mjs` :: sin repositorio, sin cambio o con archivos rotos lo dice y sale con 0

### Requirement: The seeded session hook informs and never blocks

The blueprint SHALL seed a session start hook for each agent whose documentation supports one, SHALL answer in that agent's format, and SHALL exit 0 within its time limit. When the package is absent, broken or slow it SHALL print the request as written and the reason.

#### Scenario: The conversation was compacted (P1)
- **WHEN** the seeded Claude Code command runs from a subfolder after compaction
- **THEN** it prints the same text as `status`
- **PRUEBA** `test/hooks.test.mjs` :: el hook de Claude Code entrega el pedido desde una subcarpeta

#### Scenario: PEOS is not installed or hangs (P3)
- **WHEN** the package is missing, fails or does not finish
- **THEN** the hook exits 0 with the request and the reason
- **PRUEBA** `test/hooks.test.mjs` :: con PEOS ausente, roto o colgado el hook sale con 0 y copia el pedido

### Requirement: Commit and CI run the gate without taking over the project

`project-os hooks` SHALL activate the seeded pre-commit only when no other hook would stop running, and otherwise SHALL name the line to add and its file. It SHALL add the session hook to an existing settings file without losing its content. The seeded workflow SHALL run the gate on every pull request and on pushes to the main branch, with `--cierre` except on drafts, and SHALL NOT interpolate GitHub data in a command.

#### Scenario: Nobody asked for that code (P2)
- **WHEN** the hook is active and 200 undeclared lines are committed
- **THEN** the commit is rejected
- **PRUEBA** `test/hooks.test.mjs` :: con el pre-commit activo, 200 líneas que nadie pidió no entran

#### Scenario: The project already uses hooks (P3)
- **WHEN** husky, lefthook, another `core.hooksPath` or a hook in `.git/hooks` exists
- **THEN** nothing changes and the line to add is printed
- **PRUEBA** `test/hooks.test.mjs` :: si ya hay husky, lefthook u otros hooks no los toca y dice qué línea agregar

#### Scenario: A pull request only touches src (P2)
- **WHEN** a pull request changes only product code
- **THEN** the seeded workflow runs the gate against its base
- **PRUEBA** `test/hooks.test.mjs` :: el workflow sembrado corre en todo PR y pide cierre salvo en borradores
