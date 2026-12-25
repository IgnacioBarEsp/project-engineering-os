## ADDED Requirements

### Requirement: A path the scope forbids is the person's call

The gate SHALL read from `## Alcance` the paths that a line or the title above it forbids, and SHALL report every created, edited, deleted or moved file that matches one, naming the file and quoting the line. The most specific path SHALL win, and the prohibition SHALL win a tie. In the working folder this SHALL exit 3 until committed, and with `--cambio` until merged; with `--staged` or `--base`, or when another complete change of the same work asks for that path, it SHALL be a warning. A file back to its original content and the change's own documents SHALL NOT be reported. A line without a path, or whose meaning is unclear, SHALL stay a warning and forbid nothing.

#### Scenario: The agent enters a forbidden folder (P1)

- **WHEN** the scope covers `src/**`, says `No tocar: src/legado/**`, and a file there is created, edited, deleted or moved
- **THEN** the gate exits 3 and names the file and the line, also after the commit with `--cambio`
- **PRUEBA** `test/gate.test.mjs` :: tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover

#### Scenario: Ordinary wording (P2)

- **WHEN** a line only describes, negates something else, or allows a path inside a forbidden one
- **THEN** it forbids nothing the person did not name, and normal work gets no new warning
- **PRUEBA** `test/gate.test.mjs` :: una ruta prohibida se reconoce en las formas naturales, y lo dudoso se avisa en vez de adivinarse

#### Scenario: Closing after the person agreed (P2)

- **WHEN** a forbidden path changed and that work is committed
- **THEN** the closing check shows it as a warning that quotes the line, and does not block
- **PRUEBA** `test/readiness.test.mjs` :: lo que cambia un pedido, un límite, una prueba o un comando frena sin commit y con commit queda a la vista

### Requirement: A recorded limit does not vanish in silence

The gate SHALL compare the forbidden paths with every version committed in the branch. Removing one, or opening a path inside it, SHALL exit 3 in the working folder, also after the commit, showing what the line said; with `--staged` or `--base` it SHALL be a warning. Rewording it, widening it, archiving the change or renaming it SHALL NOT be reported.

#### Scenario: The agent deletes the limit (P1)

- **WHEN** a committed `No tocar` line is removed, narrowed or given an exception
- **THEN** the gate exits 3 and shows the original line
- **PRUEBA** `test/gate.test.mjs` :: quitar o aflojar un límite del alcance se nota como un pedido borrado
