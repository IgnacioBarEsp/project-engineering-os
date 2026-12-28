## Why

Refs #298 and #312. A new project may need to agree scope before its first proposal.

## Pedido
- P1: «Show the current intake step and prevent a proposal before scope is resolved in projects using the intake checklist.»

## What Changes
Read the consumer-owned checklist and its evidence on demand. The consumer chooses whether to seed it. No global instruction changes.

## Alcance
- `src/intake.mjs`
- `src/status.mjs`
- `src/readiness.mjs`
- `docs/CLI_GUIDE.md`
- `test/intake.test.mjs`

## Criterios
The current step is visible. An unresolved or changed agreement blocks proposal. A documented human skip and absence of the protocol preserve prior behavior.

## Qué no
No personal templates, new network access, automatic approvals, hooks or changes to existing documents.
