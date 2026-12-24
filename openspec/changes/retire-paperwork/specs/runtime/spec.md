## REMOVED Requirements

### Requirement: Readiness phases are observable and read-only
**Reason**: It accepted any declared evidence, so a change without work could be closed.
**Migration**: Use «Readiness trusts results, not declarations». Issues with the former metadata remain valid; an open change is converted as its last scenarios describe.

## ADDED Requirements

### Requirement: Readiness trusts results, not declarations
Before propose, the CLI SHALL require four facts: the request, the scope, the criteria (or scenarios already written) and what is excluded. It SHALL read them from an open GitHub issue or from the `proposal.md` of a change, and the second source SHALL NOT need a remote or GitHub. Before archive, it SHALL require a passing change gate closure that ran the project's checks, strict OpenSpec validation, WHEN and THEN in every scenario, completed tasks and no serious open debt; it SHALL require `design.md` only when a path in the diff of the change belongs to data, access or money. A change that is archived or has no `proposal.md` SHALL fail. A declaration SHALL NOT count as evidence, except a test cited as manual, which SHALL remain visible as a warning. A literal credential in any Markdown file of the change or in the issue SHALL fail in both phases. It SHALL NOT write files or execute commands supplied by an issue or a change.

#### Scenario: A change without work is closed (P2)
- **WHEN** a payments change has no code, declares itself documentation and fills every former field with «x»
- **THEN** readiness archive SHALL fail and name what is missing
- **PRUEBA** `test/readiness.test.mjs` :: el cambio inventado de pagos no se puede cerrar

#### Scenario: A normal change is closed (P1)
- **WHEN** a change has a proposal, specs and completed tasks, every scenario cites an existing test and the project scripts pass
- **THEN** readiness archive SHALL pass without asking for any other file
- **PRUEBA** `test/readiness.test.mjs` :: un cambio normal se cierra con proposal, specs y tasks

#### Scenario: A sensitive change has no design (P2)
- **WHEN** a path in the diff of the change belongs to data, access or money and `design.md` is absent or empty
- **THEN** readiness archive SHALL fail and name the file that made it necessary
- **PRUEBA** `test/readiness.test.mjs` :: design.md solo se exige si el diff toca datos, acceso o dinero

#### Scenario: The change is already archived (P2)
- **WHEN** the active folder of the change does not exist or has no `proposal.md`
- **THEN** readiness archive SHALL fail and, if it was archived, say that closing goes first
- **PRUEBA** `test/readiness.test.mjs` :: un cambio archivado, vacío o sin proposal.md no se puede cerrar

#### Scenario: The work is already on the main branch (P1)
- **WHEN** the change is committed on the main branch
- **THEN** the failure SHALL print the complete command with `--base`, and that command SHALL close a finished change
- **PRUEBA** `test/readiness.test.mjs` :: quien trabaja en la rama principal cierra con --base, y el error da el comando completo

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
