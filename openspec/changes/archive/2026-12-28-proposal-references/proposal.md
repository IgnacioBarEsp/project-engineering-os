## Why
Refs #294. Preserve evidence between exploration and proposal, across agents.

## Pedido
- P1: «When opening a change, check local memory before current references. Pass this instruction to helpers and warn on missing references.»

## What Changes
Common exploration guidance and a nonblocking warning on proposals. No network access or library required.

## Alcance
- `blueprint/core/AGENTS.md`
- `blueprint/core/docs/engineering/SDD_WORKFLOW.md`
- `blueprint/core/openspec/ownership.json`
- `src/readiness.mjs`
- `test/references.test.mjs`
- `test/one-line.test.mjs`
- `test/readiness/propose.test.mjs`

## Criterios
The proposal check reports missing evidence with a remedy. The common rule fits the startup budget.

## Referencias
Local workflow notes and OpenSpec workflows, GitHub Spec Kit analysis and W3C PROV-DM. Keep evidence separate from the original request.

## Qué no
No external service, search provider, vendor, generated file edit or new issue requirement.
