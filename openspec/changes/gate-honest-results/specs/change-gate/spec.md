## MODIFIED Requirements

### Requirement: Undeclared code stays small and out of sensitive areas

`project-os gate` SHALL compute from the git diff the product code that no change covers, and SHALL fail when it exceeds the base branch limit, 80 changed lines by default, or when an uncovered path is named after data, access, secrets, money or a declared sensitive area. A path that `noSensible` lists in the `.project-os/gate.json` of the base branch SHALL NOT be sensitive, unless `sensible` lists it too. A change SHALL cover its `## Alcance` only when this work updates it and it has a request and a new titled scenario. A sensitive file SHALL be a warning when no line changed, when it is a view with up to 10 changed lines, or when a change covers it. `--staged` SHALL judge that commit alone and warn about the branch total.

#### Scenario: Code nobody asked for (P1)

- **WHEN** 2000 lines outside every declared scope are in the folder or already committed
- **THEN** the gate exits 1 and names the file, the limit and what to do
- **PRUEBA** `test/gate/evasion.test.mjs` :: 2000 líneas en un archivo se rechazan, sin commit y con commit

#### Scenario: Ordinary day (P3)

- **WHEN** five small fixes, one of them a login button, are committed one by one with no change
- **THEN** the gate exits 0 each time
- **PRUEBA** `test/gate/everyday.test.mjs` :: cinco ajustes de un día normal, uno por commit, salen en verde; una función mediana también, con su cambio

#### Scenario: The name misleads (P2)

- **WHEN** one line changes in `paymentCardStyle.ts` and the base branch lists its folder in `noSensible`
- **THEN** the gate exits 0; without that entry it fails and shows the exact line the owner can add, but for data and secrets it says to ask the person
- **PRUEBA** `test/gate/evasion.test.mjs` :: el dueño puede decir que una ruta no es sensible, desde la rama principal, y quitar protección lo ve la persona
- **PRUEBA** `test/readiness/design.test.mjs` :: design.md no se exige en lo que el dueño dijo que no es sensible

### Requirement: A path the scope forbids is the person's call

The gate SHALL forbid the paths of a line in `## Alcance` that starts with an order such as `No tocar`, whatever sign comes before it, and those listed under a title that is only that order, inside `## Alcance` or beside it at the same level. A child bullet that starts with the order and names its path SHALL be its own line. A forbidden `src/legado/*` SHALL cover everything below it. The gate SHALL report every created, edited, deleted or moved file that matches one, naming the file and quoting the title and the line. The most specific path SHALL win, and the prohibition SHALL win a tie. What an open change forbids SHALL bind all work, whether or not it updates that change, from the commit that wrote it on: a file committed before, or merged from a branch without it, SHALL NOT be reported; taking the line out to touch the file and writing it back SHALL. While it binds, the gate SHALL exit 3 in every mode, committed or not, and the closing check SHALL fail; both SHALL name the two ways out: give the file back or, if the person agrees, keep the line and add that path to the scope, which SHALL be shown to the person. When another complete change of the same work already asked for that path in the base branch, it SHALL be a warning. A file back to its original content and the change's own documents SHALL NOT be reported.

#### Scenario: The agent enters a forbidden folder (P1)

- **WHEN** the scope covers `src/**`, says `No tocar: src/legado/**`, and a file there is created, edited, deleted or moved, even if the agent adds another change that asks for it
- **THEN** the gate exits 3 and names the file and the line, in the folder, with `--staged`, with `--base` and with `--cambio`
- **PRUEBA** `test/gate/forbidden.test.mjs` :: tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover

#### Scenario: The prohibition starts when it is written (P1, P2)
- **WHEN** an open change forbids a path and this work, which does not update that change, touches it
- **THEN** the gate exits 3; it does not when the file was committed before the line existed or came from another branch
- **PRUEBA** `test/gate/limits.test.mjs` :: lo que un cambio abierto prohíbe rige desde que está escrito, lo actualice o no este trabajo

#### Scenario: Ordinary ways to write the order (P1, P2)

- **WHEN** the order comes after a bullet, an emoji or bold marks, names several paths or is the title of a list
- **THEN** it forbids those paths and only those: a line that already has its path says nothing about the next ones
- **PRUEBA** `test/gate/scope.test.mjs` :: una línea prohíbe solo si empieza por la orden, con cualquier signo delante

#### Scenario: Titles that forbid, and nested bullets (P1, P2)

- **WHEN** the paths are under `### Alcance prohibido` or a sibling `## No tocar`, or a `No tocar` bullet hangs from the path it narrows
- **THEN** those paths are forbidden and the parent path stays allowed
- **PRUEBA** `test/gate/scope.test.mjs` :: un título de alcance que niega se lee como cualquier otro, y uno hermano que prohíbe también cuenta
- **PRUEBA** `test/gate/scope.test.mjs` :: la viñeta hija que empieza por la orden es su propia línea

#### Scenario: Closing after the person agreed (P2)
- **WHEN** a forbidden path changed, the person agreed, and that path was added to the scope and committed
- **THEN** the closing check passes with a warning that quotes the former line; until then it fails, even after the merge
- **PRUEBA** `test/readiness/person.test.mjs` :: lo que el alcance prohíbe impide cerrar aunque tenga commit, hasta devolverlo o cambiar la línea

## ADDED Requirements

### Requirement: Existing tests are run or named, never denied

With `--run`, the gate SHALL also run the `test` script of every versioned or new `package.json` below the root whose folder has a changed file other than a document or holds a cited test, unless the root `test` already runs that folder by name. It SHALL NOT run scripts of any other folder. A cited test SHALL belong to the deepest package that contains it. When that package has only `test:<name>`, or a `test` that checks nothing or hides failures, the gate SHALL fail, whatever the root runs, and SHALL give the line that is missing. When it has no test command at all, the root `test` SHALL stand for it, and the gate SHALL fail only if the root has no real one. For a touched package without a cited test it SHALL warn. It SHALL say that the project has no automated tests only when no `package.json` has them. The seeded CI SHALL install every folder that has its own versioned lock.

#### Scenario: The web lives in a subfolder (P1)
- **WHEN** the root has no `test`, `site/package.json` has one and a file of `site` changed
- **THEN** the gate runs it, fails if it fails and passes with a cited green test, without asking for a manual check
- **PRUEBA** `test/gate/run.test.mjs` :: --run corre las pruebas de la subcarpeta que cambió, y nunca dice que no las hay
- **PRUEBA** `test/gate/run.test.mjs` :: --run junta las pruebas de la raíz y las de cada paquete que cambió, sin repetir la que la raíz ya nombra
- **PRUEBA** `test/hooks.test.mjs` :: la CI instala con el gestor que diga el lock y además donde estén las herramientas

#### Scenario: No command runs the tests (P2)
- **WHEN** the cited test is in `site`, whose `package.json` has `test:unit` and no `test`, and the root has a green `test`
- **THEN** the gate fails, names that file and gives the exact line to add; if `site` has no test command at all, the root `test` decides
- **PRUEBA** `test/gate/cited-package.test.mjs` :: la prueba citada corre en su paquete, o no pasa; si ahí no hay ningún comando de pruebas, vale el de la raíz
- **PRUEBA** `test/gate/cited-package.test.mjs` :: si hay pruebas y ningún comando las corre, dice la línea que falta en vez de negarlas

### Requirement: Dropping a sensitive area is seen by the person

Removing or narrowing a path of `sensible`, or adding one to `noSensible`, SHALL exit 3 in the working folder until committed, and with `--cambio` until merged; with `--staged` or `--base` it SHALL be a warning that names the path. `noSensible` SHALL accept only a file or a folder of two or more levels, without wildcards, and SHALL name what it rejects. Closing on the main branch SHALL use the policy that branch has now, plus what `sensible` listed before the change.

#### Scenario: The agent opens its own door (P1)
- **WHEN** the same work edits a sensitive file and lists it in `noSensible`
- **THEN** the file still fails and the person sees that it stops being sensitive
- **PRUEBA** `test/gate/evasion.test.mjs` :: el dueño puede decir que una ruta no es sensible, desde la rama principal, y quitar protección lo ve la persona
