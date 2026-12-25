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
