## ADDED Requirements

### Requirement: A project receives only what someone reads
Bootstrap SHALL install only files that the person, an agent or a tool reads in normal use, and SHALL install a single GitHub workflow with a single job. Path rules and the `project-os` skill SHALL be written only when the project declares a rule or enables a skill.

#### Scenario: A new project (P1)
- **WHEN** bootstrap runs in an empty repository
- **THEN** it has at most 45 files and 175 KB, and a test fails if the seed grows past that
- **PRUEBA** `test/seed.test.mjs` :: un proyecto nuevo no pasa de 45 archivos ni de 175 KB

#### Scenario: A rule or a skill of the project (P1)
- **WHEN** nobody has declared a rule nor enabled a skill, and later someone does
- **THEN** no agent receives an empty one, and `sync` writes the declared one for each agent
- **PRUEBA** `test/seed.test.mjs` :: las reglas por ruta y las skills solo llegan cuando el proyecto escribe o activa una

#### Scenario: A pull request runs one job (P1)
- **WHEN** a pull request is opened
- **THEN** the seeded workflow fails if a managed file, the OpenSpec blocks or the debt registry are not as they should, and validates the open changes only once it is ready
- **AND** an expired evidence receipt or a variable that only one machine has does not stop it
- **PRUEBA** `test/seed.test.mjs` :: el único workflow sembrado también revisa los archivos de PEOS, y un borrador puede tener un cambio a medias

### Requirement: A credential in the MCP configuration never reaches the files of the agents
`sync` SHALL stop before writing, also when checking, if any text of `.project-os/mcp.json` carries a literal credential: one with a known prefix, or one assigned to a name such as `token`, `api_key`, `password`, `secret` or `credential`. It SHALL name the file and the server, never the value. It SHALL accept a reference to a variable in the form of any supported agent, and a number of up to seven digits.

#### Scenario: Someone pastes a token (P1)
- **WHEN** `.project-os/mcp.json` carries it in an argument, in the address or in any other field, and `sync` runs, with or without `--check`
- **THEN** it fails without writing or printing the value, names the file and says how to replace it
- **PRUEBA** `test/seed.test.mjs` :: una clave escrita en mcp.json detiene sync antes de copiarla a otros archivos, y una variable no

#### Scenario: Someone writes a variable or a limit instead (P1)
- **WHEN** the value is `${VARIABLE}`, `${env:VARIABLE}`, `{env:VARIABLE}`, `{file:path}` or a short number such as `--max-token=4000`
- **THEN** `sync` does not stop, while a credential next to it, in the following argument or as a long default still stops it
- **PRUEBA** `test/literal-secret.test.mjs` :: una variable en la forma de cualquier agente, o un número corto, no es una clave

### Requirement: A copy without the files that Git ignores is not broken
When `.gitignore` excludes files that PEOS wrote, whoever owns them, `sync --check`, `opsx-check` and `doctor` SHALL NOT fail because they are missing, and SHALL say so. `sync` SHALL write the missing ones and SHALL NOT change the installed state. Any other missing or edited file SHALL still fail, and a file that the person had already removed SHALL NOT come back. If the missing file is a setting of `.project-os/` that the person changed, `sync` SHALL stop and ask for it instead of removing those changes from the files of the agents.

#### Scenario: Someone clones a project that ignores the folders of its agents (P1)
- **WHEN** `.gitignore` excludes `.claude/` and `.cursor/` and the seeded workflow runs in a clone
- **THEN** its PEOS step passes and one line names those folders and how to create the files, and `sync` creates them
- **PRUEBA** `test/seed.test.mjs` :: en un clon sin lo que .gitignore excluye, revisar lo dice en una línea y no falla, y sync lo crea

#### Scenario: Any seeded folder is ignored (P1)
- **WHEN** `.gitignore` excludes any folder that PEOS seeds, except its own `.project-constructor/`, and a copy does not have it
- **THEN** the three checks do not fail, `sync` creates its files and `state.json` stays byte for byte the same
- **AND** without that rule in `.gitignore` the same missing files fail
- **PRUEBA** `test/seed.test.mjs` :: sea cual sea la carpeta sembrada que excluye .gitignore, una copia sin ella pasa y sync no cambia su registro

#### Scenario: The person had removed the file (P1)
- **WHEN** a project removed a seeded file, ran `sync` and later ignores its folder
- **THEN** `sync` does not bring it back
- **PRUEBA** `test/seed.test.mjs` :: un archivo que la persona ya había retirado no vuelve porque .gitignore lo excluya

#### Scenario: The ignored setting had changes (P1)
- **WHEN** `.project-os/mcp.json` had a server, `.gitignore` excludes `.project-os/` and `sync` runs in a copy without it
- **THEN** it stops, names the file and says how to recover it, and the files of the agents keep that server
- **PRUEBA** `test/seed.test.mjs` :: si .gitignore excluye un ajuste de .project-os que cambiaste, sync se detiene en vez de quitárselo a los agentes

## MODIFIED Requirements

### Requirement: Planning commands name every file and leave the content to --diff
`bootstrap`, `sync` and `upgrade` SHALL print, when checking and when applying, how many files they create, change, delete and keep and the name of each one, grouped by folder, instead of its content; for a skill, the name of its folder. Conflicting files SHALL show their full path, and no name SHALL be omitted or able to imitate another line. The output SHALL stay under 4 KB in a clean project and under 5 KB in any other. Before writing it SHALL mention `--diff`, which adds the content of the changes. JSON output and exit codes SHALL NOT depend on `--diff`.

#### Scenario: A new project is bootstrapped (P1) (P2)
- **WHEN** `bootstrap` runs in an empty repository, with or without `--dry-run`
- **THEN** it prints less than 4 KB with every created file, and after writing also the transaction, a command that undoes it from the same folder and, last, the next steps
- **PRUEBA** `test/short-output.test.mjs` :: bootstrap dice en menos de 4 KB qué creó, cómo deshacerlo y qué falta

#### Scenario: A project from another version is upgraded (P1) (P2)
- **WHEN** `upgrade --check` or `upgrade --apply` creates, changes and deletes files
- **THEN** it names each of them and each file kept for belonging to the project in less than 4 KB, or 5 KB when applying also rewrote the OpenSpec command files
- **AND** the check announces, by their patterns, the OpenSpec command files that applying also rewrites, and if they could not be rewritten that step comes right after installing dependencies
- **PRUEBA** `test/short-output.test.mjs` :: upgrade nombra todo lo que crea, cambia, borra y conserva en menos de 4 KB

#### Scenario: Someone wants the content (P1)
- **WHEN** the command runs with `--diff`
- **THEN** it adds the diff of every change to the same output, and other commands reject the option
- **PRUEBA** `test/short-output.test.mjs` :: --diff suma el contenido de cada cambio y no quita nada de la salida corta

#### Scenario: Someone edited a governed file (P1)
- **WHEN** `sync --check` finds the edit
- **THEN** it exits with code 1 and names the file, the reason and a recovery that restores it when followed
- **AND** the closing review still lists that file
- **PRUEBA** `test/short-output.test.mjs` :: un archivo gobernado que alguien editó sale con su nombre y con una forma de recuperarlo que funciona

#### Scenario: Someone edited a file that the new version retires (P1)
- **WHEN** `upgrade --check` finds the edit
- **THEN** the printed recovery lets the upgrade finish
- **PRUEBA** `test/short-output.test.mjs` :: si actualizar choca con un archivo retirado, seguir lo que dice la salida lo resuelve

#### Scenario: The run was interrupted and files were edited afterwards (P1)
- **WHEN** a check finds an incomplete transaction, with or without `--adopt`
- **THEN** the output names the interrupted command and how to finish it or, if files were edited, how to recover them and undo the transaction
- **AND** following that recovery leaves the project as it was before the interrupted command
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar upgrade y editar archivos, seguir lo que dice la salida deja todo como estaba
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar bootstrap y editar archivos, seguir lo que dice la salida deja todo como estaba
- **PRUEBA** `test/short-output.test.mjs` :: tras cortar adopt y editar archivos, seguir lo que dice la salida deja todo como estaba

#### Scenario: An interrupted run is resumed (P1)
- **WHEN** the command is repeated and finishes the transaction
- **THEN** the output also names every file written or deleted before the interruption
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar upgrade también dice lo que ya estaba hecho
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar bootstrap también dice lo que ya estaba hecho
- **PRUEBA** `test/short-output.test.mjs` :: al reanudar adopt también dice lo que ya estaba hecho

#### Scenario: A recorded name contains line breaks (P1)
- **WHEN** `state.json` records a path with line breaks or terminal codes
- **THEN** the output shows it in one line without them
- **PRUEBA** `test/short-output.test.mjs` :: un nombre con saltos de línea o colores no finge otra línea

#### Scenario: The upgrade already opened a pull request (P1)
- **WHEN** `upgrade --apply --open-pr` finishes
- **THEN** the output says which pull request to review instead of asking for a commit
- **PRUEBA** `test/short-output.test.mjs` :: un PR ya abierto no pide otro commit

### Requirement: Capability support describes rendering and never claims runtime consumption
The capability matrix SHALL separate what the constructor renders from what has been proven about
consumption. `support` SHALL describe only that the constructor writes a location the harness's own official
documentation lists for that capability, in the documented format, proven by an offline fixture. Startup,
tool listing and authenticated smoke SHALL be recorded as independent signals that accept only
`not-verified` or a redacted opt-in receipt, and a configuration reference MUST NOT satisfy any of them.
The matrix SHALL live only in this repository, and rendering it SHALL mean reading and checking it in its tests: no
project receives it.

#### Scenario: A cell records its runtime signals
- **WHEN** the matrix is rendered
- **THEN** every capability declares startup, tool listing and smoke separately from its configuration
- **AND** none of the three is verified, because the constructor installs no third-party agent and authenticates nothing
- **PRUEBA** `test/harness-capabilities.test.mjs` :: ninguna señal de runtime está declarada como verificada

#### Scenario: A configuration reference is used as a smoke signal
- **WHEN** a capability declares its fixture identifier as the value of startup, tool listing or smoke
- **THEN** the rendering fails and names the capability and the signal
- **AND** the matrix is not produced with a configuration counted as runtime proof

### Requirement: The core and generated consumer support only declared maintained Node LTS lines
The upstream core and generated consumer SHALL declare the identical Node engine range `^22.22.0 || ^24.18.0 || ^26.13.0`. Core CI SHALL test the exact Node 22 minimum and every other supported line on Ubuntu and Windows in each pull request, and also on macOS for each commit of `main`. The release workflow SHALL stop before packing unless that run passed for the commit of the tag. The generated consumer workflow SHALL run on the recommended line, on Ubuntu. Runtime checks and active compatibility guidance SHALL identify Node 24 as recommended, explain that Node 20 reached EOL on 2026-04-30, and state the next dated support-policy review. A Node line SHALL NOT be included until it is LTS and a policy review approves it; its minimum SHALL NOT precede its first LTS release.

#### Scenario: Supported minimum and recommended runtimes are reported consistently
- **WHEN** the root package, generated package, doctor, CLI and compatibility guidance are inspected
- **THEN** they agree on `^22.22.0 || ^24.18.0 || ^26.13.0`
- **AND** core CI runs Node 22.22.0, 24 and 26 on Ubuntu and Windows in a pull request and on all three operating systems on `main`, and the generated consumer workflow runs Node 24 on Ubuntu
- **PRUEBA** `test/runtime-support.test.mjs` :: manifests, lockfiles and seeded metadata declare the enforced range
- **PRUEBA** `test/runtime-support.test.mjs` :: core CI runs every line on three systems and the seeded workflow runs the recommended one

#### Scenario: A pull request does not wait for macOS (P1)
- **WHEN** core CI runs for a pull request
- **THEN** the suite runs on Ubuntu and Windows with every supported Node line and on no macOS machine
- **PRUEBA** `test/runtime-support.test.mjs` :: core CI runs every line on three systems and the seeded workflow runs the recommended one

#### Scenario: macOS stops running on main
- **WHEN** the core CI matrix no longer includes macOS for a commit of `main`, CI no longer runs for each of them, or the matrix misses a Node line or a half of the Windows suite
- **THEN** `check:workflows` fails and says which systems every Node line must run on
- **PRUEBA** `test/supply-chain.test.mjs` :: en Windows la CI corre las dos mitades de la suite con cada Node

#### Scenario: A commit that never ran on macOS cannot be released
- **WHEN** the release workflow receives a tag whose commit has no successful CI run from `main`, or it cannot ask GitHub
- **THEN** it stops before packing and says what to wait for
- **AND** `check:workflows` fails if that step is removed, moved after packing or accepts the run of a pull request
- **PRUEBA** `test/supply-chain.test.mjs` :: publicar exige la corrida de main de ese commit, la única con macOS

#### Scenario: An active file declares a different range
- **WHEN** a file outside the historical records, the app and the tests states a range other than the one the runtime check enforces
- **THEN** the test suite fails and names that file

#### Scenario: EOL or unsupported Node versions are rejected
- **WHEN** the CLI or doctor evaluates Node 20, Node 21, Node 23, Node 24 below 24.18.0, Node 25, Node 26 below 26.13.0 or Node 27
- **THEN** it reports the runtime as unsupported
- **AND** the CLI recovery names Node 20's 2026-04-30 EOL date and recommends Node 24

#### Scenario: Supported LTS versions satisfy runtime checks
- **WHEN** the CLI or doctor evaluates Node 22.22.0 or later Node 22 patches, Node 24.18.0 or later Node 24 patches, or Node 26.13.0 or later Node 26 patches
- **THEN** it reports the runtime as supported
- **AND** the generated consumer fixture contains the same engine range as the core package

#### Scenario: The support policy approaches its next review
- **WHEN** a maintainer reads the active compatibility policy
- **THEN** it states that support follows upstream Node LTS status and the minimum advances when a supported line reaches EOL
- **AND** it provides 2027-04-30, the scheduled EOL of Node 22, as the next review checkpoint, explicitly requiring confirmation of the current official schedule before changing the supported range

### Requirement: Preserve canonical path selection
The constructor SHALL render each canonical path rule separately for Claude Code, Cursor and GitHub
Copilot with the documented selector and matching body. It SHALL NOT generate an aggregate or index of
those rules in a file that is always loaded. When the project declares rules, `AGENTS.md` SHALL direct agents
without path selection to the canonical source, without claiming enforced selection.

#### Scenario: A documentation-only rule is installed
- **WHEN** a rule declares documentation globs
- **THEN** each supported surface contains those globs and only that rule's instructions
- **AND** its conditional selector is not overridden by unconditional application

#### Scenario: A rule is removed or changed
- **WHEN** sync compares canonical rules with prior managed state
- **THEN** it retires unchanged owned files, reports conflicts for user modifications and remains idempotent
- **AND** transaction rollback restores the preceding owned outputs

#### Scenario: A rule contains an unsafe identifier or unrepresentable selector
- **WHEN** the constructor plans rendering
- **THEN** it rejects the input before writing any file instead of broadening the scope

## REMOVED Requirements

### Requirement: A retired capability target resolves to its replacement without rewriting consumer state
**Reason**: P1: ningún proyecto recibe ya la matriz, así que no hay copias viejas que traducir.
**Migration**: `upgrade` borra la copia que nadie editó y deja la editada, que ya no se lee.
