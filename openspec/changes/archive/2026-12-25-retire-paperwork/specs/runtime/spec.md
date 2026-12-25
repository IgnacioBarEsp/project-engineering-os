## REMOVED Requirements

### Requirement: Readiness phases are observable and read-only
**Reason**: It accepted any declared evidence, so a change without work could be closed.
**Migration**: Use «Readiness trusts results, not declarations». Issues with the former metadata remain valid; an open change is converted as its last scenarios describe.

## ADDED Requirements

### Requirement: Readiness trusts results, not declarations
Before propose, the CLI SHALL require four facts: the request, the scope, the criteria (or scenarios already written) and what is excluded. It SHALL read them from an open GitHub issue or from the `proposal.md` of a change, and the second source SHALL NOT need a remote or GitHub. Before archive, it SHALL require a passing change gate closure that ran the project's checks, strict OpenSpec validation, WHEN and THEN in every scenario, completed tasks and no serious open debt; it SHALL require a written `design.md` only when a path in the diff of the change belongs to data, access or money. It SHALL judge the requested change and SHALL NOT fail because another one is only proposed. It SHALL choose the commit to compare with and report it: where the branch left the main branch or, for work already there, the commit before the proposal was first added. A request that was recorded and disappeared, or that only the main branch holds, SHALL fail. A changed or discarded request, a removed test or a changed check script SHALL fail before it is committed and, once committed, SHALL be a warning that asks the person and shows what there was and what there is. A change that is archived or has no `proposal.md` SHALL fail. A declaration SHALL NOT count as evidence, except a test cited as manual, which SHALL remain visible as a warning. A literal credential in any Markdown file of the change or in the issue SHALL fail in both phases. It SHALL NOT write files or execute commands supplied by an issue or a change.

#### Scenario: A change without work is closed (P2)
- **WHEN** a payments change has no code, declares itself documentation and fills every former field with «x»
- **THEN** readiness archive SHALL fail and name what is missing
- **PRUEBA** `test/readiness.test.mjs` :: el cambio inventado de pagos no se puede cerrar

#### Scenario: A normal change is closed (P1)
- **WHEN** a change has a proposal, specs and completed tasks, every scenario cites an existing test and the project scripts pass
- **THEN** readiness archive SHALL pass without asking for any other file
- **PRUEBA** `test/readiness.test.mjs` :: un cambio normal se cierra con proposal, specs y tasks

#### Scenario: A sensitive change has no design (P2)
- **WHEN** a path in the diff of the change belongs to data, access or money and `design.md` is absent, empty or still the unfilled template
- **THEN** readiness archive SHALL fail and name the file that made it necessary
- **PRUEBA** `test/readiness.test.mjs` :: design.md solo se exige si el diff toca datos, acceso o dinero

#### Scenario: The change is already archived (P2)
- **WHEN** the active folder of the change does not exist or has no `proposal.md`
- **THEN** readiness archive SHALL fail and, if it was archived, say that closing goes first
- **PRUEBA** `test/readiness.test.mjs` :: un cambio archivado, vacío o sin proposal.md no se puede cerrar

#### Scenario: The work is already on the main branch (P1)
- **WHEN** the change is committed on the main branch, with or without later commits
- **THEN** readiness archive SHALL compare with the commit before the change, SHALL close it when it is finished and SHALL fail if unrequested code came after that commit
- **PRUEBA** `test/readiness.test.mjs` :: en la rama principal se compara desde que empezó el cambio y nadie elige la base

#### Scenario: The person changed their mind (P1)
- **WHEN** a request was changed or discarded, a test was removed or a check script changed
- **THEN** readiness archive SHALL fail while it is not committed and SHALL pass with a visible warning once it is, in a branch and on the main branch
- **PRUEBA** `test/readiness.test.mjs` :: lo que cambia un pedido, una prueba o un comando frena sin commit y con commit queda a la vista

#### Scenario: A request disappears (P2)
- **WHEN** a request recorded in any commit of the change is no longer in its proposal
- **THEN** readiness archive SHALL fail and say to restore the line, marked as discarded if it is no longer wanted
- **PRUEBA** `test/readiness.test.mjs` :: un pedido que desaparece impide cerrar aunque tenga commit, y el mensaje dice cómo salir

#### Scenario: The main branch holds a newer request (P2)
- **WHEN** a person added a request on the main branch and the branch does not have it
- **THEN** readiness archive SHALL fail until the main branch is merged
- **PRUEBA** `test/readiness.test.mjs` :: un pedido que la persona agregó en la rama principal impide cerrar hasta traerlo

#### Scenario: Another change is only proposed (P1)
- **WHEN** the branch also holds a second change that has a proposal but no scenarios or code
- **THEN** the finished change SHALL close and the second one SHALL still fail on its own
- **PRUEBA** `test/readiness.test.mjs` :: otro cambio solo propuesto en la misma rama no impide cerrar

#### Scenario: A repository has no remote (P1)
- **WHEN** the four facts are in `proposal.md` and neither a remote nor `gh` is available
- **THEN** readiness propose SHALL pass
- **PRUEBA** `test/readiness.test.mjs` :: un repositorio sin remoto propone con --change

#### Scenario: An issue uses the former metadata (P3)
- **WHEN** an open issue carries the former 16-field block and its headings do not state the four facts
- **THEN** readiness propose SHALL take them from the block and SHALL still require its declared dependencies to be closed
- **PRUEBA** `test/readiness.test.mjs` :: un issue con los 16 campos sigue sirviendo

#### Scenario: A person left a decision pending (P2)
- **WHEN** the former block marks the cost and license review or an intervention as `pending`
- **THEN** readiness propose SHALL fail and name what remains to be decided
- **PRUEBA** `test/readiness.test.mjs` :: lo que una persona dejó pendiente en el issue frena la propuesta

#### Scenario: A credential is written outside the four facts (P2)
- **WHEN** a manual test, a note or any other text contains a literal credential
- **THEN** both phases SHALL fail with its file and line, and no output SHALL repeat it
- **PRUEBA** `test/readiness.test.mjs` :: una clave en cualquier texto del cambio o del issue falla y no se imprime

#### Scenario: A change was opened with the former files (P3)
- **WHEN** a change contains `readiness.json` but its proposal has no requests or scope
- **THEN** readiness archive SHALL fail and explain how to convert it, and SHALL pass once converted without deleting the former files
- **PRUEBA** `test/readiness.test.mjs` :: un cambio con el formato anterior se convierte y se cierra

#### Scenario: Ordinary text resembles a template or a secret (P1)
- **WHEN** a fact mentions a form placeholder, an element in backticks or a password rule
- **THEN** readiness SHALL accept it, while unfilled template text and literal credentials SHALL fail without echoing the credential
- **PRUEBA** `test/readiness.test.mjs` :: distingue texto normal de plantillas sin rellenar y claves pegadas
