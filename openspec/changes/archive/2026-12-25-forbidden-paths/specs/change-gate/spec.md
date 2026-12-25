## ADDED Requirements

### Requirement: A path the scope forbids is the person's call

The gate SHALL forbid the paths of a line in `## Alcance` that starts with an order such as `No tocar`, whatever sign comes before it, and those listed under a title that is only that order, inside `## Alcance` or beside it at the same level. A child bullet that starts with the order and names its path SHALL be its own line. A forbidden `src/legado/*` SHALL cover everything below it. The gate SHALL report every created, edited, deleted or moved file that matches one, naming the file and quoting the title and the line. The most specific path SHALL win, and the prohibition SHALL win a tie. In the working folder this SHALL exit 3 until committed, and with `--cambio` until merged; with `--staged` or `--base`, or when another complete change of the same work already asked for that path in the base branch, it SHALL be a warning. A file back to its original content and the change's own documents SHALL NOT be reported.

#### Scenario: The agent enters a forbidden folder (P1)

- **WHEN** the scope covers `src/**`, says `No tocar: src/legado/**`, and a file there is created, edited, deleted or moved, even if the agent adds another change that asks for it
- **THEN** the gate exits 3 and names the file and the line, also after the commit with `--cambio`
- **PRUEBA** `test/gate.test.mjs` :: tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover

#### Scenario: Ordinary ways to write the order (P1, P2)

- **WHEN** the order comes after a bullet, an emoji or bold marks, names several paths or is the title of a list
- **THEN** it forbids those paths and only those: a line that already has its path says nothing about the next ones
- **PRUEBA** `test/gate.test.mjs` :: una línea prohíbe solo si empieza por la orden, con cualquier signo delante

#### Scenario: Titles that forbid, and nested bullets (P1, P2)

- **WHEN** the paths are under `### Alcance prohibido` or a sibling `## No tocar`, or a `No tocar` bullet hangs from the path it narrows
- **THEN** those paths are forbidden and the parent path stays allowed
- **PRUEBA** `test/gate.test.mjs` :: un título de alcance que niega se lee como cualquier otro, y uno hermano que prohíbe también cuenta
- **PRUEBA** `test/gate.test.mjs` :: la viñeta hija que empieza por la orden es su propia línea

#### Scenario: Closing after the person agreed (P2)

- **WHEN** a forbidden path changed and that work is committed
- **THEN** the closing check shows it as a warning that quotes the line, and does not block
- **PRUEBA** `test/readiness.test.mjs` :: lo que cambia un pedido, un límite, una prueba o un comando frena sin commit y con commit queda a la vista

### Requirement: An unclear scope line is never guessed

A line of `## Alcance` with a path that denies or excepts in any other way, also glued to the path as in `!src/a`, SHALL neither allow nor forbid its paths. `readiness-check --phase propose --change` SHALL fail on it, and the gate SHALL warn, quoting the line and how to write it. When undeclared code matches that line, the failure SHALL quote it, or the title the doubt comes from, instead of asking to declare the code again. The name of a folder SHALL NOT cause doubt. A doubtful path SHALL NOT open a forbidden one. The gate SHALL also warn about a forbidden path it cannot watch, because it matches no file or Git ignores it.

#### Scenario: The line denies in another way (P1)

- **WHEN** a line says `src/a/**, but not src/b/**`, `src/b/**: do not modify` or lists paths under a title that denies
- **THEN** no path of it is read as allowed or forbidden, and the message asks to rewrite it
- **PRUEBA** `test/gate.test.mjs` :: lo que niega o exceptúa de otra forma queda en duda: ni permite ni prohíbe
- **PRUEBA** `test/gate.test.mjs` :: la negación pegada a la ruta deja la ruta en duda, y su nombre no niega nada

#### Scenario: The unclear line describes normal work (P2)

- **WHEN** code changes under `src/ui/**: the menu no longer breaks` and nothing else covers it
- **THEN** the failure quotes that line and says how to rewrite it
- **PRUEBA** `test/gate.test.mjs` :: una ruta sin cubrir por una línea dudosa se cita en la FALLA, y aclararla la cubre

#### Scenario: Before there is code (P2)

- **WHEN** the propose check reads a change with an unclear line
- **THEN** it fails and quotes that line
- **PRUEBA** `test/readiness.test.mjs` :: una línea de alcance que no se entiende se corrige antes de programar

#### Scenario: Nobody can watch that path (P1)

- **WHEN** the forbidden path is misspelled, or is `.env` and Git ignores it
- **THEN** the gate says so in a warning instead of staying silent
- **PRUEBA** `test/gate.test.mjs` :: tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover

### Requirement: A recorded limit does not vanish in silence

The gate SHALL compare the forbidden paths with every version committed in the branch. Removing one, narrowing it, leaving it unclear or opening a path inside it SHALL exit 3 in the working folder, also after the commit, showing what the line said; with `--staged` or `--base` it SHALL be a warning. An unclear line that becomes a permission SHALL be a warning for the person with the previous text. Rewording it, widening it, archiving the change or renaming it SHALL NOT be reported.

#### Scenario: The agent deletes the limit (P1)

- **WHEN** a committed `No tocar` line is removed, narrowed from `src/legado/**` to `src/legado/*.js`, or given an exception
- **THEN** the gate exits 3 and shows the original line
- **PRUEBA** `test/gate.test.mjs` :: quitar o aflojar un límite del alcance se nota como un pedido borrado
