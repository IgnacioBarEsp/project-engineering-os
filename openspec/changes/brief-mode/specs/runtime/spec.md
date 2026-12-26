## ADDED Requirements

### Requirement: Every agent is told to be brief, and clear when it matters

The seeded `AGENTS.md` SHALL open with a section of at most 450 bytes that asks for brief work: no greetings, no narration, no repetition, reading only what is missing. It SHALL ask for full plain sentences in questions, permissions, risks, what cannot be undone and the final message. It SHALL tell the agent to pass the rule on to its subagents, because some start without the guide. Only the person SHALL lift it; when they ask for that to be permanent it SHALL be written in `.project-os/instructions.md`, which prevails over the guide.

#### Scenario: A new project, with any supported agent (P1)
- **WHEN** a project is created
- **THEN** what each supported agent always loads carries the rule once, before any other section, with nothing to install or activate
- **PRUEBA** `test/instructions.test.mjs` :: cada agente recibe la regla de hablar breve antes que el resto de la guía, en 450 bytes o menos (P1)

#### Scenario: A subagent that does not receive the guide (P2)
- **WHEN** an agent starts a subagent
- **THEN** the rule it loaded tells it to pass the rule on
- **PRUEBA** `test/instructions.test.mjs` :: cada agente recibe la regla de hablar breve antes que el resto de la guía, en 450 bytes o menos (P1)

#### Scenario: The person always wants the detail (P3)
- **WHEN** «explícame siempre» is written in `.project-os/instructions.md` and `sync` runs
- **THEN** it reaches the end of `AGENTS.md`, whose first lines say that those rules prevail
- **PRUEBA** `test/instructions.test.mjs` :: pedir que explique siempre queda escrito, llega al final y manda sobre la guía (P3)

### Requirement: A control with nothing to report says one line

`sync`, `upgrade --check`, `opsx-check`, `debt check`, `readiness-check`, `gate` and `hooks` SHALL print one line when nothing needs attention. A check that passes or does not apply SHALL only be counted; its detail and its commands SHALL stay in `--json`. A warning or a failure SHALL be printed whole, with what to do. Neither `--json` nor any exit code SHALL depend on this. `status` is not a control.

#### Scenario: Everything is fine (P4)
- **WHEN** each control runs on a finished change with nothing pending
- **THEN** each one exits with 0 and prints one line
- **PRUEBA** `test/one-line.test.mjs` :: con todo en verde, cada control dice una línea (P4)

#### Scenario: Something needs attention (P4)
- **WHEN** a control finds a warning or a failure
- **THEN** it prints every one with its cause and what to do, and only counts the rest
- **PRUEBA** `test/one-line.test.mjs` :: un aviso o un fallo sale entero, y lo que está bien solo se cuenta (P4)

## MODIFIED Requirements

### Requirement: Doctor is read-only and truthful

Doctor SHALL classify every check as PASS, FAIL, WARN or SKIP. Its JSON result SHALL carry each one with cause and recovery; its text SHALL count them all and show cause, evidence and recovery of every FAIL and WARN. It
SHALL NOT install, repair, authenticate, update or reindex.

#### Scenario: A configured tool cannot authenticate

- **WHEN** authenticated smoke is required and fails
- **THEN** doctor does not infer PASS from configuration or process startup
- **AND** reports the profile-appropriate failure status
- **PRUEBA** `test/doctor.test.mjs` :: doctor sano no produce FAIL y conserva señales no demostradas como SKIP/WARN
- **PRUEBA** `test/one-line.test.mjs` :: un aviso o un fallo sale entero, y lo que está bien solo se cuenta (P4)
