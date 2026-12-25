## ADDED Requirements

### Requirement: One reading answers what was finished and what will not be done

Within the same 2048 bytes, `project-os status` and the session hook SHALL also print the `## Qué no` of the open change, and the request and `## Qué no` of the last archived one, as they are written. When the text does not fit, the finished change SHALL give way first, then the scope, `## Qué no`, what is missing and `## Pendientes` of `DECISIONES.md`; the requests and the rules of the person SHALL go last. Besides its command, the `/goal` line SHALL have at most 250 characters and SHALL keep forbidding changes to existing tests and `.project-os`. Among changes archived the same day, the newest commit SHALL win.

#### Scenario: What did you say you would not do? (P1)
- **WHEN** a change is open and another was archived, or only the archived one exists
- **THEN** `status` prints what each one asked for and what it left out, also when PEOS is not installed
- **PRUEBA** `test/status.test.mjs` :: contesta qué se terminó y qué no se hará, con un cambio abierto o sin ninguno

#### Scenario: It does not fit (P1)
- **WHEN** the finished change, the exclusions and the pending items are very long
- **THEN** they give way in that order before any request or rule is cut, and `status` names the file that has the rest
- **PRUEBA** `test/status.test.mjs` :: si no cabe cede primero lo terminado, luego los límites y los pendientes, y antes que un pedido o una regla

#### Scenario: A minor pending item (P2)
- **WHEN** one line is added under `## Pendientes` of `DECISIONES.md`
- **THEN** `status` prints it, and an empty section prints nothing
- **PRUEBA** `test/status.test.mjs` :: un pendiente menor se anota con una línea en DECISIONES.md
