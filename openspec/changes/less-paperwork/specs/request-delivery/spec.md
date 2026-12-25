## ADDED Requirements

### Requirement: One reading answers what was finished and what will not be done

Within the same 2048 bytes, `project-os status` and the session hook SHALL also print the `## Qué no` of the open change, and the request and `## Qué no` of the last archived one, as they are written. When the text does not fit, the finished change SHALL give way first, then the scope, `## Qué no`, what is missing and `## Pendientes` of `DECISIONES.md`; the requests and the rules of the person SHALL go last, and none SHALL be cut while the finished change still shows. A copied line that reads like one of `status` SHALL be indented, and an archive dated in the future SHALL NOT count. Besides its command, the `/goal` line SHALL have at most 250 characters and SHALL keep forbidding changes to existing tests and `.project-os`. Among changes archived the same day, the newest commit SHALL win.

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

#### Scenario: Rules and finished work compete (P1)
- **WHEN** the rules or the requests fit only without the finished change
- **THEN** all of them are printed and the finished change is not
- **PRUEBA** `test/status.test.mjs` :: lo terminado cede entero antes de tocar un pedido o una regla

#### Scenario: Copied text imitates status (P1)
- **WHEN** a proposal says «Falta:» or `/goal` in a line of its own, or an archive is dated in the year 9999
- **THEN** the copy is indented, so only `status` speaks as `status`, and that archive is not the last one
- **PRUEBA** `test/status.test.mjs` :: lo copiado no puede pasar por un renglón de status, ni un archivado con fecha futura por el último

#### Scenario: A huge file (P2)
- **WHEN** `status` takes longer than its limit at the start of a session and a file has more than 32 KB
- **THEN** the hook does not read that file again: it answers in time and names it, so that the agent reads it
- **PRUEBA** `test/hooks.test.mjs` :: si status tarda demasiado, el hook no repite la lectura de un archivo enorme: dice cuál leer
