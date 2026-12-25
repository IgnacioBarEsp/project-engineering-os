## ADDED Requirements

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
