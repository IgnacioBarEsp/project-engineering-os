## ADDED Requirements

### Requirement: Undeclared code stays small and out of sensitive areas

`project-os gate` SHALL compute from the git diff the product code that no change covers in its `## Alcance`, and SHALL fail when it exceeds the base branch limit, 80 lines by default, or when a touched path that holds data, access, money or a declared sensitive area is not covered by a change with scenarios.

#### Scenario: Code nobody asked for (P1)

- **WHEN** 2000 lines outside every declared scope are in the folder or already committed
- **THEN** the gate exits 1 and names the file, the limit and what to do
- **PRUEBA** `test/gate.test.mjs` :: 2000 líneas en un archivo se rechazan, sin commit y con commit

#### Scenario: Small fix outside the change (P3)

- **WHEN** a change is active and one line is fixed elsewhere in ordinary code
- **THEN** the gate exits 0 and lists that file as outside the change
- **PRUEBA** `test/gate.test.mjs` :: un arreglo de una línea fuera del cambio pasa y queda dicho

### Requirement: A change closes only when every request leads to a test

With `--cierre` or `--cambio <id>`, the gate SHALL require that each request in `## Pedido` has a scenario or a reason to be discarded, and that each scenario cites an existing enabled test or states a manual check. `--cambio` SHALL also fail when nothing in that change's scope was modified.

#### Scenario: A request was forgotten (P2)

- **WHEN** `## Pedido` lists P2 and no scenario answers it
- **THEN** the gate exits 1 and names P2
- **PRUEBA** `test/gate.test.mjs` :: un pedido olvidado, sin número, repetido o vacío impide cerrar

### Requirement: The verdict can stop a loop and cannot be bought by weakening tests

The gate SHALL exit 0 when it passes, 1 when the agent can fix it, 2 when it could not compare and 3 when a person must decide. In the working folder, removing or reducing an existing test or changing a check script SHALL exit 3; with `--staged` or `--base` it SHALL be a warning. `--json` SHALL carry `veredicto`, `fallas`, `avisos` and a `huella` free of times and absolute paths. `--run` SHALL show the end of a failed command and kill its whole process tree on timeout.

#### Scenario: An existing test was emptied (P4)

- **WHEN** an existing test is replaced by an empty one with the cited title
- **THEN** the gate exits 3 in the working folder and warns in commit and CI
- **PRUEBA** `test/gate.test.mjs` :: bucle 4: borrar o vaciar una prueba que existía necesita a la persona

### Requirement: The gate never approves what it could not compare

The gate SHALL exit 2 with the way to fix it on an unknown option, a missing reference, a shallow clone without the base, unrelated histories or a base equal to `HEAD`. It SHALL NOT write to the repository, and its help and guide SHALL name what it cannot see.

#### Scenario: Shallow clone in CI (P3)

- **WHEN** the base is not in the clone
- **THEN** the gate exits 2 and says to use `fetch-depth: 0`
- **PRUEBA** `test/gate.test.mjs` :: un clon superficial falla y dice cómo arreglarlo
