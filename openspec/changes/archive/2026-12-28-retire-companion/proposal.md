## Why
Refs #313. Maintain a single independently testable CLI distribution.
## What Changes
Archive the desktop app and retire its workflows. Separate the shared package inventory and landing verification. Document CLI 2.0.0 and the recovery tag.

## Pedido
- P1: «Retire the desktop Companion while keeping the CLI and a recoverable history.»
## Alcance
- `apps/companion/**`, `scripts/**`, `test/**`, `.github/workflows/**`, `docs/**`, `openspec/specs/**`, `.project-os/profiles.json`, `.gitignore`, `README.md`, `PRODUCT.md`, `THIRD_PARTY_NOTICES.md`
## Criterios
CLI packaging, public entry points and required CI work independently of desktop sources.
## Qué no
No migration of existing installs, edits to past releases, landing deployment or new GUI.
