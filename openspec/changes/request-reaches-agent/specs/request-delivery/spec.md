## ADDED Requirements

### Requirement: The agent can always read what was asked

`project-os status` SHALL print in at most 2048 bytes the open change, its requests in the person's words, its scope, what the gate says is missing and the decisions in `DECISIONES.md`, and SHALL end with a `/goal` line whose only completion signal is the gate. It SHALL exit 0 and say what is missing or broken. It SHALL shorten requests before dropping any, and SHALL say when text is missing and which file to read.

#### Scenario: A change is open (P1)
- **WHEN** a change has two requests and one has no scenario
- **THEN** both requests, the scope and the missing scenario are printed, and the last line is the goal
- **PRUEBA** `test/status.test.mjs` :: con un cambio abierto dice pedido, alcance, qué falta y termina en /goal

#### Scenario: Work is committed on the main branch (P1)
- **WHEN** the only open change has a partial commit on the main branch
- **THEN** its requests, scope and missing scenario are still printed, and the goal exits 0 once the finished work is committed
- **PRUEBA** `test/status.test.mjs` :: en main sin remoto, un commit a medias no borra el pedido y /goal puede terminar

#### Scenario: The requests do not fit (P1)
- **WHEN** twelve long requests exceed the limit
- **THEN** all twelve keep their beginning and end, and the file to read is named
- **PRUEBA** `test/status.test.mjs` :: acorta antes de quitar, dice cuánto falta y manda a leer el archivo

#### Scenario: A rule outlives its request (P1)
- **WHEN** `DECISIONES.md` has rules, with no open change, with idle changes or with requests that do not fit
- **THEN** every rule is printed, and requests are cut first
- **PRUEBA** `test/status.test.mjs` :: las reglas de la persona salen siempre y son lo último que se recorta

#### Scenario: Something is broken (P3)
- **WHEN** there is no repository, no open change or an unreadable proposal
- **THEN** it exits 0 and says what to do
- **PRUEBA** `test/status.test.mjs` :: sin repositorio, sin cambio o con archivos rotos lo dice y sale con 0

### Requirement: The seeded session hook informs and never blocks

The blueprint SHALL seed a session start hook for each agent whose documentation supports one, SHALL answer in that agent's format, and SHALL exit 0 within its time limit. When the package is absent, broken or slow it SHALL print the request as written and the reason.

#### Scenario: The conversation was compacted (P1)
- **WHEN** the seeded Claude Code command runs from a subfolder after compaction
- **THEN** it prints the text of `status` without what only the person can do
- **PRUEBA** `test/hooks.test.mjs` :: el hook de Claude Code entrega el pedido desde una subcarpeta

#### Scenario: PEOS is not installed or hangs (P3)
- **WHEN** the package is missing, fails or does not finish
- **THEN** the hook exits 0 with the request and the reason
- **PRUEBA** `test/hooks.test.mjs` :: con PEOS ausente, roto o colgado el hook sale con 0 y copia el pedido

### Requirement: Commit and CI run the gate without taking over the project

`project-os hooks` SHALL activate the seeded pre-commit only when no other hook would stop running, and otherwise SHALL name the line to add and its file. It SHALL add the session hook to an existing settings file without losing its content. The seeded workflow SHALL run the gate on every pull request and on pushes to the main branch, with `--cierre` only on a pull request that is not a draft, and SHALL NOT interpolate GitHub data in a command. Without Node or the package, the pre-commit SHALL warn and let the commit through, and CI SHALL fail.

#### Scenario: Nobody asked for that code (P2)
- **WHEN** the hook is active and 200 undeclared lines are committed
- **THEN** the commit is rejected
- **PRUEBA** `test/hooks.test.mjs` :: con el pre-commit activo, 200 líneas que nadie pidió no entran

#### Scenario: The project already uses hooks (P3)
- **WHEN** husky, lefthook, simple-git-hooks, another `core.hooksPath` or a hook in `.git/hooks` exists
- **THEN** `core.hooksPath` does not change and the line to add is printed
- **PRUEBA** `test/hooks.test.mjs` :: si ya hay husky, lefthook u otros hooks no los toca y dice qué línea agregar

#### Scenario: PEOS is not installed in this copy (P3)
- **WHEN** a commit runs without Node or without the package
- **THEN** it goes through with a one-line warning
- **PRUEBA** `test/hooks.test.mjs` :: sin node o sin PEOS instalado el commit pasa con un aviso, y la CI no

#### Scenario: A pull request only touches src (P2)
- **WHEN** a pull request changes only product code
- **THEN** the seeded workflow runs the gate against its base
- **PRUEBA** `test/hooks.test.mjs` :: el workflow sembrado corre en todo PR y solo pide cierre a un PR listo
