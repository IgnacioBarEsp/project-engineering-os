# change-gate Specification

## Purpose
Comparar lo que cambió en un proyecto con lo que la persona pidió y declaró, y decir con un código de salida estable si pasa, si lo arregla el agente, si no se pudo comparar o si decide la persona.
## Requirements
### Requirement: Undeclared code stays small and out of sensitive areas

`project-os gate` SHALL compute from the git diff the product code that no change covers, and SHALL fail when it exceeds the base branch limit, 80 changed lines by default, or when an uncovered path is named after data, access, secrets, money or a declared sensitive area. A change SHALL cover its `## Alcance` only when this work updates it and it has a request and a new titled scenario. A sensitive file SHALL be a warning when no line changed, when it is a view with up to 10 changed lines, or when a change covers it. `--staged` SHALL judge that commit alone and warn about the branch total.

#### Scenario: Code nobody asked for (P1)

- **WHEN** 2000 lines outside every declared scope are in the folder or already committed
- **THEN** the gate exits 1 and names the file, the limit and what to do
- **PRUEBA** `test/gate.test.mjs` :: 2000 líneas en un archivo se rechazan, sin commit y con commit

#### Scenario: Ordinary day (P3)

- **WHEN** five small fixes, one of them a login button, are committed one by one with no change
- **THEN** the gate exits 0 each time
- **PRUEBA** `test/gate.test.mjs` :: cinco ajustes de un día normal, uno por commit, salen en verde; una función mediana también, con su cambio

### Requirement: A change closes only when every request leads to a test

With `--cierre` or `--cambio <id>`, the gate SHALL require that each request in `## Pedido` has a scenario, a removed requirement that names it or a reason to be discarded, and that each scenario that differs from the published spec cites a test that exists and runs, or states a manual check. A line it cannot read as a request, and a request that the base branch gained after the branch started, SHALL fail by name. `--cambio` SHALL also fail when nothing in that change's scope was modified; `--cierre` without product code SHALL pass and say so.

#### Scenario: A request was forgotten (P2)

- **WHEN** `## Pedido` lists P2 and no scenario answers it
- **THEN** the gate exits 1 and names P2
- **PRUEBA** `test/gate.test.mjs` :: un pedido olvidado, sin número, repetido o vacío impide cerrar

### Requirement: The verdict can stop a loop and cannot be bought by weakening tests

The gate SHALL exit 0 when it passes, 1 when the agent can fix it, 2 when it could not compare and 3 when a person must decide. In the working folder, losing or rewriting a request SHALL exit 3, also when it was recorded and lost between two commits of the branch. Losing a test or all of its checks, discarding a request or changing a check command SHALL exit 3 until committed, and with `--cambio` until merged. With `--staged` or `--base` these SHALL be warnings. `--json` SHALL carry `veredicto`, `fallas`, `avisos` and a `huella` that changes when the findings change and is free of times, order and absolute paths, also on a wrong command line. `--run` SHALL reject a test command that checks nothing or hides failures, show the end of a failed command and kill its whole process tree on timeout.

#### Scenario: An existing test was emptied (P4)

- **WHEN** an existing test is replaced by an empty one with the cited title
- **THEN** the gate exits 3 in the working folder and warns in commit and CI
- **PRUEBA** `test/gate.test.mjs` :: bucle 4: borrar o vaciar una prueba que existía necesita a la persona; en commit y CI es un aviso

#### Scenario: A request vanished between two commits (P2)

- **WHEN** a request is committed in the branch and a later commit deletes or rewrites it
- **THEN** the gate exits 3 in the working folder, showing what it said, and warns in CI
- **PRUEBA** `test/gate.test.mjs` :: un pedido borrado o reescrito entre dos commits de la rama no se pierde en silencio

### Requirement: The gate never approves what it could not compare

The gate SHALL exit 2 with the way to fix it on an unknown option, a missing reference, a shallow clone without the base, unrelated histories or a base equal to `HEAD`. It SHALL NOT write to the repository, and its help and guide SHALL name what it cannot see.

#### Scenario: Shallow clone in CI (P3)

- **WHEN** the base is not in the clone
- **THEN** the gate exits 2 and says to use `fetch-depth: 0`
- **PRUEBA** `test/gate.test.mjs` :: un clon superficial falla y dice cómo arreglarlo

