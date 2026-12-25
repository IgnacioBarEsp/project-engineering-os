# closed-sandbox Specification

## Purpose
Que PEOS funcione igual dentro del entorno cerrado de Codex en Windows, y que lo que ahí no se puede comprobar se diga y nunca cuente como aprobado.
## Requirements
### Requirement: Commands give the same answer inside a sandbox that blocks pipes

PEOS and the scripts it leaves in a project SHALL read the output of other programs through one shared launcher. On Windows, when opening a pipe fails with EPERM and the program never started, the launcher SHALL run it once more with its output in temporary files, and SHALL delete them when it ends. In any other case it SHALL launch the program exactly once.

#### Scenario: Same result inside and outside (P1)

- **WHEN** each command that reads git, npm or gh runs where pipes are denied
- **THEN** it returns the same status and output as outside and leaves no temporary files
- **PRUEBA** `test/run.test.mjs` :: cada sitio que lee la salida de otro programa responde igual dentro que fuera

#### Scenario: The seeded scripts (P1)

- **WHEN** the project runs `status`, `session-start` or `gate --staged` where pipes are denied
- **THEN** each one answers as it does outside, and undeclared code is still rejected
- **PRUEBA** `test/hooks.test.mjs` :: dentro del entorno cerrado de Codex el proyecto contesta igual que fuera

#### Scenario: A very long output (P1)

- **WHEN** the output does not fit in one string, keeps growing after the program is cut, or cannot be processed
- **THEN** it is read in parts up to the size it had, and the temporary files are deleted
- **PRUEBA** `test/run.test.mjs` :: una salida larga se lee por trozos, solo hasta donde iba, y los archivos se borran aunque algo falle

#### Scenario: A real block (P2)

- **WHEN** the program is also refused with files, had already started, or failed for another reason
- **THEN** the original kind of error is reported and nothing that started is run again
- **PRUEBA** `test/run.test.mjs` :: un EPERM que no es de tuberías se informa, y una orden que ya empezó no se repite

### Requirement: Checks that could not run are never an approval

When the output of the project's own command says that it could not launch its processes, `gate --run` SHALL exit 2, even if that command ended with 0 or hung, and ask for permission to run outside without changing code or tests, unless the agent still has another failure to fix. When a command is cut and something may still be running, the message SHALL say so.

#### Scenario: The test runner is blocked (P3)

- **WHEN** the test runner says that it was refused its child processes inside the sandbox, whatever its exit code
- **THEN** the gate exits 2 as not evaluated, never 0
- **PRUEBA** `test/run.test.mjs` :: la compuerta dentro del entorno cerrado da el mismo resultado, y sin poder correr las pruebas no aprueba

#### Scenario: A command hangs and cannot be closed (P3)

- **WHEN** the time limit is reached and the environment refuses to end the process tree
- **THEN** the message says that a program may still be running
- **PRUEBA** `test/run.test.mjs` :: si un comando se cuelga y no se puede cerrar todo, el mensaje lo dice

