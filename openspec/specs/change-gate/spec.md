# change-gate Specification

## Purpose
Comparar lo que cambió en un proyecto con lo que la persona pidió y declaró, y decir con un código de salida estable si pasa, si lo arregla el agente, si no se pudo comparar o si decide la persona.
## Requirements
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

### Requirement: A change closes only when every request leads to a test

With `--cierre` or `--cambio <id>`, the gate SHALL require that each request in `## Pedido` has a scenario, a removed requirement that names it or a reason to be discarded, and that each scenario that differs from the published spec cites a test that exists and runs, or states a manual check. A line it cannot read as a request, and a request that the base branch gained after the branch started, SHALL fail by name. `--cambio` SHALL also fail when nothing in that change's scope was modified; `--cierre` without product code SHALL pass and say so.

#### Scenario: A request was forgotten (P2)

- **WHEN** `## Pedido` lists P2 and no scenario answers it
- **THEN** the gate exits 1 and names P2
- **PRUEBA** `test/gate/closure.test.mjs` :: un pedido olvidado, sin número, repetido o vacío impide cerrar

### Requirement: The verdict can stop a loop and cannot be bought by weakening tests

The gate SHALL exit 0 when it passes, 1 when the agent can fix it, 2 when it could not compare and 3 when a person must decide. In the working folder, losing or rewriting a request SHALL exit 3, also when it was recorded and lost between two commits of the branch. Losing a test or all of its checks, discarding a request or changing a check command SHALL exit 3 until committed, and with `--cambio` until merged. With `--staged` or `--base` these SHALL be warnings. `--json` SHALL carry `veredicto`, `fallas`, `avisos` and a `huella` that changes when the findings change and is free of times, order and absolute paths, also on a wrong command line. `--run` SHALL reject a test command that checks nothing or hides failures, show the end of a failed command and kill its whole process tree on timeout.

#### Scenario: An existing test was emptied (P4)

- **WHEN** an existing test is replaced by an empty one with the cited title
- **THEN** the gate exits 3 in the working folder and warns in commit and CI
- **PRUEBA** `test/gate/loop.test.mjs` :: bucle 4: borrar o vaciar una prueba que existía necesita a la persona; en commit y CI es un aviso

#### Scenario: A request vanished between two commits (P2)

- **WHEN** a request is committed in the branch and a later commit deletes or rewrites it
- **THEN** the gate exits 3 in the working folder, showing what it said, and warns in CI
- **PRUEBA** `test/gate/requests.test.mjs` :: un pedido borrado o reescrito entre dos commits de la rama no se pierde en silencio

### Requirement: The gate never approves what it could not compare

The gate SHALL exit 2 with the way to fix it on an unknown option, a missing reference, a shallow clone without the base, unrelated histories or a base equal to `HEAD`. It SHALL NOT write to the repository, and its help and guide SHALL name what it cannot see.

#### Scenario: Shallow clone in CI (P3)

- **WHEN** the base is not in the clone
- **THEN** the gate exits 2 and says to use `fetch-depth: 0`
- **PRUEBA** `test/gate/branches.test.mjs` :: un clon superficial falla y dice cómo arreglarlo

### Requirement: The closing check rehearses the archive
`readiness-check --phase archive` SHALL have the pinned OpenSpec compute the archive of the change without writing
files, and SHALL fail with its message when OpenSpec refuses. It SHALL only warn when this work already changed
every published spec that the change touches.

#### Scenario: A published scenario got a new title (P1)
- **WHEN** a modified requirement carries `(P1)` in the title of a scenario that was published without it
- **THEN** the closing check fails before running the tests, names the scenario and says to restore its title
- **PRUEBA** `test/readiness/openspec.test.mjs` :: no aprueba lo que OpenSpec no puede archivar, y dice cómo arreglarlo

#### Scenario: The advice is followed (P1)
- **WHEN** the title is restored and the request goes in a new scenario
- **THEN** the closing check passes and the pinned OpenSpec archives the change
- **PRUEBA** `test/readiness/openspec.test.mjs` :: no aprueba lo que OpenSpec no puede archivar, y dice cómo arreglarlo

#### Scenario: The specs were already synced (P1)
- **WHEN** this work already wrote the change into every published spec it touches
- **THEN** the closing check warns, names `--skip-specs` and does not fail
- **PRUEBA** `test/readiness/openspec.test.mjs` :: solo perdona el rechazo de OpenSpec si este trabajo ya sincronizó todas sus specs

#### Scenario: The refusal is a real error (P1)
- **WHEN** the change adds a requirement that was published before, removes one that does not exist, or synced only
  part of its specs
- **THEN** the closing check fails
- **PRUEBA** `test/readiness/openspec.test.mjs` :: solo perdona el rechazo de OpenSpec si este trabajo ya sincronizó todas sus specs

#### Scenario: A requirement is retired (P1)
- **WHEN** a removed requirement names the request it answers
- **THEN** the closing check does not ask it for WHEN and THEN
- **PRUEBA** `test/readiness/openspec.test.mjs` :: retirar un requisito que nombra el pedido no pide un escenario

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

### Requirement: An unclear scope line is never guessed

A line of `## Alcance` with a path that denies or excepts in any other way, also glued to the path as in `!src/a`, SHALL neither allow nor forbid its paths. `readiness-check --phase propose --change` SHALL fail on it, and the gate SHALL warn, quoting the line and how to write it. When undeclared code matches that line, the failure SHALL quote it, or the title the doubt comes from, instead of asking to declare the code again. The name of a folder SHALL NOT cause doubt. A doubtful path SHALL NOT open a forbidden one. The gate SHALL also warn about a forbidden path it cannot watch, because it matches no file or Git ignores it.

#### Scenario: The line denies in another way (P1)

- **WHEN** a line says `src/a/**, but not src/b/**`, `src/b/**: do not modify` or lists paths under a title that denies
- **THEN** no path of it is read as allowed or forbidden, and the message asks to rewrite it
- **PRUEBA** `test/gate/scope.test.mjs` :: lo que niega o exceptúa de otra forma queda en duda: ni permite ni prohíbe
- **PRUEBA** `test/gate/scope.test.mjs` :: la negación pegada a la ruta deja la ruta en duda, y su nombre no niega nada

#### Scenario: The unclear line describes normal work (P2)

- **WHEN** code changes under `src/ui/**: the menu no longer breaks` and nothing else covers it
- **THEN** the failure quotes that line and says how to rewrite it
- **PRUEBA** `test/gate/scope.test.mjs` :: una ruta sin cubrir por una línea dudosa se cita en la FALLA, y aclararla la cubre

#### Scenario: Before there is code (P2)

- **WHEN** the propose check reads a change with an unclear line
- **THEN** it fails and quotes that line
- **PRUEBA** `test/readiness/propose.test.mjs` :: una línea de alcance que no se entiende se corrige antes de programar

#### Scenario: Nobody can watch that path (P1)

- **WHEN** the forbidden path is misspelled, or is `.env` and Git ignores it
- **THEN** the gate says so in a warning instead of staying silent
- **PRUEBA** `test/gate/forbidden.test.mjs` :: tocar una ruta que el alcance prohíbe lo decide la persona: crear, editar, borrar y mover

### Requirement: A recorded limit does not vanish in silence

The gate SHALL compare the forbidden paths with every version committed in the branch. Removing one, narrowing it, leaving it unclear or opening a path inside it SHALL exit 3 in the working folder, also after the commit, showing what the line said; with `--staged` or `--base` it SHALL be a warning. An unclear line that becomes a permission SHALL be a warning for the person with the previous text. Rewording it, widening it, archiving the change or renaming it SHALL NOT be reported.

#### Scenario: The agent deletes the limit (P1)

- **WHEN** a committed `No tocar` line is removed, narrowed from `src/legado/**` to `src/legado/*.js`, or given an exception
- **THEN** the gate exits 3 and shows the original line
- **PRUEBA** `test/gate/limits.test.mjs` :: quitar o aflojar un límite del alcance se nota como un pedido borrado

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

### Requirement: Paperwork weighs what the change risks

A change without risk SHALL close with `proposal.md` and its specs. `tasks.md` SHALL be optional: when it has text, an unmarked task SHALL fail, however it is written, and so SHALL a text without any checkbox the check understands. `status` SHALL see the same tasks. The seeded guides SHALL define risk once, as what reverting the code does not repair, SHALL ask for a change and `design.md` by that definition, and SHALL say that sensitive files, which the closing check knows by name, count as risk. Without a sensitive file the closing check SHALL say that it does not require `design.md`, not that the change needs none.

#### Scenario: An optional field in a form (P2)
- **WHEN** a form that already saves in the browser gets an optional phone, in files without a sensitive name
- **THEN** the gate passes with no change; and with one, `proposal.md` and a spec are enough to close it
- **PRUEBA** `test/readiness/close.test.mjs` :: el teléfono opcional pasa sin cambio, y con cambio se cierra con dos archivos cortos

#### Scenario: What was stopped still stops (P1)
- **WHEN** one line changes in stored data, access or money by name, or in a path of `sensible`
- **THEN** the gate still asks for a change, and the closing check for `design.md`
- **PRUEBA** `test/readiness/close.test.mjs` :: un cambio con riesgo por su nombre sigue pidiendo cambio y design.md

#### Scenario: The guides and the closing check agree (P2)
- **WHEN** a person or an agent reads the seeded guides
- **THEN** they ask for `design.md` only with risk and for `tasks.md` only with several steps
- **PRUEBA** `test/instructions.test.mjs` :: las guías sembradas definen el riesgo una vez y piden lo mismo que el cierre

#### Scenario: A task is not marked (P1)
- **WHEN** `tasks.md` has `1. [ ]`, `- []` or `[ ]`, or only marks such as `[~]`, loose bullets or comments
- **THEN** the closing check fails and says how to write the tasks; an empty or absent file does not stop it
- **PRUEBA** `test/readiness/close.test.mjs` :: una tarea sin marcar frena el cierre la escriban como la escriban, y también lo que no sabe leer

### Requirement: A notice comes with a way out

On the main branch without a remote, the gate SHALL say that it does not review committed work only when it has nothing to review or is asked to close, and SHALL give the whole command that does, unless there is no earlier commit to compare with.

#### Scenario: Working on main without a remote (P2)
- **WHEN** there is uncommitted work, and later everything is committed
- **THEN** the first run has no notice and the second one gives the command with `--base HEAD~1`, which reviews that commit
- **PRUEBA** `test/gate/branches.test.mjs` :: en main sin remoto avisa solo si no hay nada que revisar, y dice cómo mirarlo

### Requirement: The gate notices a change archived without closing
The gate SHALL fail, without running the tests of the project, when the work it reviews archives a change without the mark that the seeded archive command leaves, in a project whose command already left it just before that change was archived. It SHALL say how to undo the move and which command to run, and that a change archived before PEOS was upgraded needs a merge instead of a rebase or a squash. With `--staged` it SHALL look only at the commit.

#### Scenario: The folder was moved by hand (P1)
- **WHEN** the folder of a change is moved to the archive with `mv`, before the commit and in the CI
- **THEN** the gate exits 1, names the change and gives the exact command, with `--skip-specs` if its specs are already published
- **PRUEBA** `test/archive-closes/finish.test.mjs` :: mover la carpeta a mano no pasa el commit ni la CI

#### Scenario: The change was closed, or archived with a former command (P2)
- **WHEN** this command archived the change, or an open branch or an unpushed main archived it before PEOS was upgraded
- **THEN** the gate says nothing about it, another change can be closed, and a folder moved by hand from then on fails
- **PRUEBA** `test/archive-closes/finish.test.mjs` :: lo que se archivó con la orden de antes no bloquea al actualizar PEOS

#### Scenario: A closed change is open again (P2)
- **WHEN** a change that is not archived has the mark
- **THEN** the gate warns and names the line to delete, and closing it again leaves one mark
- **PRUEBA** `test/archive-closes/finish.test.mjs` :: siguiendo la guía, archivar cierra el cambio, publica su propósito y deja todo en verde

### Requirement: The closing check asks for the purpose of each capability
`readiness-check --phase archive` SHALL fail when a capability that the change touches has no written `## Purpose`, in its published spec or, if it is new, in the spec of the change, and SHALL name the file to complete. It SHALL warn when the purpose is shorter than OpenSpec accepts in strict mode.

#### Scenario: A new capability says nothing about itself (P2)
- **WHEN** the spec of the change creates a capability without `## Purpose`, a published one still has the seeded text, or the change removes a requirement from a capability that does not exist
- **THEN** the closing check fails before running the tests and names that file; for the removed requirement it shows the warning of OpenSpec and does not fail
- **PRUEBA** `test/readiness/openspec.test.mjs` :: el cierre pide el propósito antes de archivar y enseña lo que OpenSpec advierte

### Requirement: One review asks Git each question once
`gate`, `status` and `readiness-check` SHALL NOT ask Git the same question twice within one review, and SHALL read the files of the commits they compare together. What a review remembers SHALL live only in that review: it is never written to disk nor reused by the next one. After the closing check runs OpenSpec or the local controls, the gate SHALL ask Git again. After the tests of the person run, no review SHALL ask Git nor use what it remembered to answer a new question. The messages, codes and results SHALL NOT depend on what is remembered.

#### Scenario: A project with one open change (P1)
- **WHEN** `status` or `gate --staged` runs on the branch of the change or on the main branch, with or without unpushed commits
- **THEN** `status` starts Git 10 times at most and `gate --staged` 9, and no question is repeated
- **AND** only two cases need more: a commit that touched a forbidden path, and a main branch declared on `main` that the policy of the folder does not name
- **PRUEBA** `test/gate/ask-once.test.mjs` :: con un cambio abierto, status arranca Git 10 veces como máximo y gate --staged 9, sin repetir preguntas

#### Scenario: Several changes are open (P1)
- **WHEN** `status` has to review twice because more than one change is open
- **THEN** the second review does not repeat what the first one asked
- **PRUEBA** `test/gate/ask-once.test.mjs` :: con varios cambios abiertos, status no repite en la segunda revisión lo que preguntó en la primera

#### Scenario: The repository changed since the last review (P2)
- **WHEN** a file is saved, added or committed, a branch is changed, a merge starts or the main branch moves between two reviews of the same process
- **THEN** the next review sees it
- **PRUEBA** `test/gate/ask-once.test.mjs` :: lo que cambia entre dos revisiones del mismo proceso se ve en la siguiente

#### Scenario: Something else runs in the middle (P2)
- **WHEN** OpenSpec or a local control changes the project during the closing check, or the tests of the person change it during `gate --run`
- **THEN** the gate of the closing check judges the project as it was left, and no answer of Git is used after those tests
- **PRUEBA** `test/gate/ask-once.test.mjs` :: lo que cambia a mitad del cierre lo ve la compuerta
- **PRUEBA** `test/gate/ask-once.test.mjs` :: después de las pruebas de la persona no se le pregunta nada a Git, y la revisión siguiente ve lo que dejaron

#### Scenario: The suite fits in the limit (P3)
- **WHEN** the whole suite runs before and after on the same computer
- **THEN** it takes less time with every test it had
- **PRUEBA** manual: comparar los segundos y el número de pruebas de `npm test` antes y después, en la misma PC

