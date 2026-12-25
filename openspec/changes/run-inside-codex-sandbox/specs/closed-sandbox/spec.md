## ADDED Requirements

### Requirement: Commands give the same answer inside a sandbox that blocks pipes

PEOS SHALL read the output of other programs through one shared launcher. On Windows, when opening a pipe fails with EPERM and the program never started, the launcher SHALL run it once more with its output in temporary files, and SHALL delete them when it ends. In any other case it SHALL launch the program exactly once.

#### Scenario: Same result inside and outside (P1)

- **WHEN** each command that reads git, npm or gh runs where pipes are denied
- **THEN** it returns the same status and output as outside and leaves no temporary files
- **PRUEBA** `test/run.test.mjs` :: cada sitio que lee la salida de otro programa responde igual dentro que fuera

#### Scenario: A real block (P2)

- **WHEN** the program is also refused with files, had already started, or failed for another reason
- **THEN** the original kind of error is reported and nothing that started is run again
- **PRUEBA** `test/run.test.mjs` :: un EPERM que no es de tuberías se informa, y una orden que ya empezó no se repite

### Requirement: Checks that could not run are never an approval

When the project's own command cannot launch its processes, `gate --run` SHALL exit 2 and ask for permission to run outside without changing code or tests, unless the agent still has another failure to fix. When a command is cut and something may still be running, the message SHALL say so.

#### Scenario: The test runner is blocked (P3)

- **WHEN** `node --test` is refused its child processes inside the sandbox
- **THEN** the gate exits 2 as not evaluated, never 0
- **PRUEBA** `test/run.test.mjs` :: la compuerta dentro del entorno cerrado da el mismo resultado, y sin poder correr las pruebas no aprueba

#### Scenario: A command hangs and cannot be closed (P3)

- **WHEN** the time limit is reached and the environment refuses to end the process tree
- **THEN** the message says that a program may still be running
- **PRUEBA** `test/run.test.mjs` :: si un comando se cuelga y no se puede cerrar todo, el mensaje lo dice
