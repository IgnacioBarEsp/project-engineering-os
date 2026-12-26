## ADDED Requirements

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
