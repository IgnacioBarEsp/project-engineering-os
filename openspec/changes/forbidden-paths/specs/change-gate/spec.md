## ADDED Requirements

### Requirement: A path the scope forbids is the person's call

The gate SHALL forbid the paths of a line in `## Alcance` that starts with an order such as `No tocar`, whatever sign comes before it, and those listed under a title that is only that order. It SHALL report every created, edited, deleted or moved file that matches one, naming the file and quoting the title and the line. The most specific path SHALL win, and the prohibition SHALL win a tie. In the working folder this SHALL exit 3 until committed, and with `--cambio` until merged; with `--staged` or `--base`, or when another complete change of the same work already asked for that path in the base branch, it SHALL be a warning. A file back to its original content and the change's own documents SHALL NOT be reported.

#### Scenario: The agent enters a forbidden folder (P1)

- **WHEN** the scope covers `src/**`, says `No tocar: src/legado/**`, and a file there is created, edited, deleted or moved, even if the agent adds another change that asks for it
- **THEN** the gate exits 3 and names the file and the line, also after the commit with `--cambio`
- **PRUEBA** `test/gate.test.mjs` :: tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover

#### Scenario: Ordinary ways to write the order (P1, P2)

- **WHEN** the order comes after a bullet, an emoji or bold marks, names several paths or is the title of a list
- **THEN** it forbids those paths and only those: a line that already has its path says nothing about the next ones
- **PRUEBA** `test/gate.test.mjs` :: una línea prohíbe solo si empieza por la orden, con cualquier signo delante

#### Scenario: Closing after the person agreed (P2)

- **WHEN** a forbidden path changed and that work is committed
- **THEN** the closing check shows it as a warning that quotes the line, and does not block
- **PRUEBA** `test/readiness.test.mjs` :: lo que cambia un pedido, un límite, una prueba o un comando frena sin commit y con commit queda a la vista

### Requirement: An unclear scope line is never guessed

A line of `## Alcance` with a path that denies or excepts in any other way SHALL neither allow nor forbid its paths. `readiness-check --phase propose --change` SHALL fail on it, and the gate SHALL warn, quoting the line and how to write it. A doubtful path SHALL NOT open a forbidden one. The gate SHALL also warn about a forbidden path it cannot watch, because it matches no file or Git ignores it.

#### Scenario: The line denies in another way (P1)

- **WHEN** a line says `src/a/**, but not src/b/**`, `src/b/**: do not modify` or lists paths under a title that denies
- **THEN** no path of it is read as allowed or forbidden, and the message asks to rewrite it
- **PRUEBA** `test/gate.test.mjs` :: lo que niega o exceptúa de otra forma queda en duda: ni permite ni prohíbe

#### Scenario: Before there is code (P2)

- **WHEN** the propose check reads a change with an unclear line
- **THEN** it fails and quotes that line
- **PRUEBA** `test/readiness.test.mjs` :: una línea de alcance que no se entiende se corrige antes de programar

#### Scenario: Nobody can watch that path (P1)

- **WHEN** the forbidden path is misspelled, or is `.env` and Git ignores it
- **THEN** the gate says so in a warning instead of staying silent
- **PRUEBA** `test/gate.test.mjs` :: tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover

### Requirement: A recorded limit does not vanish in silence

The gate SHALL compare the forbidden paths with every version committed in the branch. Removing one, narrowing it, leaving it unclear or opening a path inside it SHALL exit 3 in the working folder, also after the commit, showing what the line said; with `--staged` or `--base` it SHALL be a warning. Rewording it, widening it, archiving the change or renaming it SHALL NOT be reported.

#### Scenario: The agent deletes the limit (P1)

- **WHEN** a committed `No tocar` line is removed, narrowed from `src/legado/**` to `src/legado/*`, or given an exception
- **THEN** the gate exits 3 and shows the original line
- **PRUEBA** `test/gate.test.mjs` :: quitar o aflojar un límite del alcance se nota como un pedido borrado
