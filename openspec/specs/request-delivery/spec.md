# request-delivery Specification

## Purpose
Hacer que el agente reciba lo que la persona pidió, lo que falta y lo que ya se decidió, y que cada commit y cada PR pasen por la compuerta sin quitarle a nadie los hooks que ya usa.
## Requirements
### Requirement: The agent can always read what was asked

`project-os status` SHALL print in at most 2048 bytes the open change, its `## Pedido` and `## Alcance`, and `DECISIONES.md`, as they are written. It SHALL say what the gate finds missing, what only the person can check and which tasks are unmarked. It SHALL shorten requests before dropping any, SHALL drop whole blocks only, and SHALL say when text is missing and which file to read. It SHALL exit 0, and end with a `/goal` line that stops when the gate exits 0 or 3.

#### Scenario: A change is open (P1)
- **WHEN** a change has two requests and one has no scenario
- **THEN** both requests, the scope with its limits and the missing scenario are printed, and the last line is the goal
- **PRUEBA** `test/status.test.mjs` :: con un cambio abierto dice pedido, alcance, qué falta y termina en /goal
- **PRUEBA** `test/status.test.mjs` :: el pedido y el alcance llegan con sus límites, sus notas y su código

#### Scenario: Work is committed on the main branch (P1)
- **WHEN** the only open change has a partial commit on the main branch
- **THEN** its requests, scope and missing scenario are still printed, and the goal exits 0 once the finished work is committed
- **PRUEBA** `test/status.test.mjs` :: en main sin remoto, un commit a medias no borra el pedido y /goal puede terminar

#### Scenario: Only the person can decide (P1)
- **WHEN** a request changes halfway, or a scenario can only be checked by hand
- **THEN** it says so instead of saying nothing is missing, and the goal stops and shows the before and after
- **PRUEBA** `test/status.test.mjs` :: /goal termina con 3 si la persona cambió de idea, y muestra el antes y el después
- **PRUEBA** `test/status.test.mjs` :: /goal termina con 0, y entonces nombra qué mirar y qué tareas quedan

#### Scenario: A rule outlives its request (P1)
- **WHEN** `DECISIONES.md` has nested rules, with or without an open change, and requests that do not fit
- **THEN** the rules are printed as written, and requests are cut first
- **PRUEBA** `test/status.test.mjs` :: las decisiones llegan tal como están escritas
- **PRUEBA** `test/status.test.mjs` :: las reglas de la persona salen siempre y son lo último que se recorta
- **PRUEBA** `test/status.test.mjs` :: lo que no cabe se quita por bloques enteros, con su título, y se dice

#### Scenario: Something is broken (P3)
- **WHEN** there is no repository, no open change or an unreadable proposal
- **THEN** it exits 0 and says what to do
- **PRUEBA** `test/status.test.mjs` :: sin repositorio, sin cambio o con archivos rotos lo dice y sale con 0

### Requirement: The seeded session hook informs and never blocks

The blueprint SHALL seed a session start hook for each agent whose documentation supports one, SHALL answer in that agent's format, and SHALL exit 0 within its time limit. When the package is absent, broken or slow it SHALL print the same text without what is missing, and the reason. Outside a project with PEOS it SHALL print nothing.

#### Scenario: The conversation was compacted (P1)
- **WHEN** the seeded Claude Code command runs from a subfolder after compaction
- **THEN** it prints the text of `status` without what only the person can do
- **PRUEBA** `test/hooks.test.mjs` :: el hook de Claude Code entrega el pedido desde una subcarpeta

#### Scenario: PEOS is not installed or hangs (P3)
- **WHEN** the package is missing, fails or does not finish
- **THEN** the hook exits 0 with the request and the reason
- **PRUEBA** `test/hooks.test.mjs` :: con PEOS ausente, roto o colgado el hook sale con 0 y copia el pedido

### Requirement: Commit and CI run the gate without taking over the project

`project-os hooks` SHALL activate the seeded pre-commit only when no other hook would stop running, and otherwise SHALL name the line to add and its file. It SHALL add the session hook to an existing settings file without losing its content. The seeded workflow SHALL run the gate on every pull request and on pushes to the main branch, with `--cierre` only on a pull request that is not a draft, and SHALL NOT interpolate GitHub data in a command. When the gate cannot evaluate a commit, the pre-commit SHALL warn, say what to fix and let it through. `upgrade` SHALL keep a file the project already has where a new seed goes.

#### Scenario: Nobody asked for that code (P2)
- **WHEN** the hook is active and 200 undeclared lines are committed
- **THEN** the commit is rejected
- **PRUEBA** `test/hooks.test.mjs` :: con el pre-commit activo, 200 líneas que nadie pidió no entran

#### Scenario: The project already uses hooks (P3)
- **WHEN** husky, lefthook, simple-git-hooks, another `core.hooksPath` or a hook in `.git/hooks` exists
- **THEN** `core.hooksPath` does not change and the line to add is printed
- **PRUEBA** `test/hooks.test.mjs` :: si ya hay husky, lefthook u otros hooks no los toca y dice qué línea agregar
- **PRUEBA** `test/hooks.test.mjs` :: upgrade conserva los hooks propios del proyecto y dice cómo sumarles lo que falta

#### Scenario: The commit cannot be evaluated (P3)
- **WHEN** a commit runs without Node or the package, with an older version or without a known main branch
- **THEN** it goes through with a one-line warning, and CI does check it
- **PRUEBA** `test/hooks.test.mjs` :: un commit que la compuerta no puede evaluar pasa y dice qué arreglar
- **PRUEBA** `test/hooks.test.mjs` :: sin node o sin PEOS instalado el commit pasa con un aviso, y la CI no

#### Scenario: A pull request only touches src (P2)
- **WHEN** a pull request changes only product code
- **THEN** the seeded workflow runs the gate against its base
- **PRUEBA** `test/hooks.test.mjs` :: el workflow sembrado corre en todo PR y solo pide cierre a un PR listo

### Requirement: A line added at the end of the decisions stays in force
In the seeded `DECISIONES.md` the rules in force SHALL be the last section. `project-os status` and the session hook SHALL read both orders.

#### Scenario: A rule is appended to the file (P3)
- **WHEN** a line is added at the end of the seeded file, or the file still has the former order
- **THEN** the agent receives each line under the section where it is written, and the added one as in force
- **PRUEBA** `test/adopt-keeps-owner.test.mjs` :: una regla agregada al final de DECISIONES.md llega como vigente

