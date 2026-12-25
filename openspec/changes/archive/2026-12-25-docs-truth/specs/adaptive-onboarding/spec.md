## ADDED Requirements

### Requirement: Both copies of each prompt fit a repository that already has content
The root prompts and their seeded copies SHALL prepare a repository with content through `bootstrap --adopt`, after
showing its plan. They SHALL re-validate the recorded route with the answer file and the state file together.

#### Scenario: The repository already has files (P1)
- **WHEN** a person follows either copy of the router and Prompt 00 in a repository with its own files
- **THEN** the prompt names `bootstrap --adopt --dry-run` instead of a command that ends in `PLAN_CONFLICT`
- **PRUEBA** `test/prompts.test.mjs` :: las dos copias preparan un proyecto con contenido y verifican la ruta sin cambiarla

#### Scenario: The recorded route is verified (P1)
- **WHEN** the router verifies the state it just wrote while the answer file is still in the folder
- **THEN** it passes both flags, so the answer file does not turn a new folder into a brownfield route
- **PRUEBA** `test/prompts.test.mjs` :: las dos copias preparan un proyecto con contenido y verifican la ruta sin cambiarla
- **PRUEBA** `test/onboarding.test.mjs` :: verificar la ruta registrada con --answers la conserva; sin esa bandera, el cuestionario cuenta como trabajo previo

#### Scenario: Prompt 00 installs before it uses the commands (P1)
- **WHEN** a person follows either copy of Prompt 00
- **THEN** the installation comes before any `npm run`, the seeded copy covers pnpm, yarn and bun, and the commit it asks for leaves out `.env` and keys
- **PRUEBA** `test/prompts.test.mjs` :: las dos copias del Prompt 00 instalan antes de usar los comandos, y no guardan claves
