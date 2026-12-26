# adaptive-onboarding Specification

## Purpose
Definir cómo empieza un proyecto con Project Engineering OS: en una carpeta vacía, con unas pocas historias de
usuario contadas con las palabras de la persona; en un repositorio con contenido, con `bootstrap --adopt`. Sin
cuestionario, sin estado propio y sin elegir por la persona ni la tecnología ni el producto.
## Requirements
### Requirement: A new project starts from user stories in the person's words

`bootstrap` SHALL seed `.project-os/historias.md`, owned by the project, with ten starting stories in plain words. Each one SHALL say for whom, for what, how to know it went well and whether it ends in a decision or in something built. `AGENTS.md` SHALL send the agent there only while the folder holds nothing but PEOS files: propose two or three. The file SHALL tell it to choose the ones that fit, rewrite them in the person's words and ask what is missing. A decision SHALL end as a line in `DECISIONES.md`, without a change; something built SHALL follow the normal flow. A project that already started SHALL NOT receive the stories, and nothing it receives SHALL name them. It started when it has a visible file that is not from PEOS, a README or a license. After the person deletes the stories, the next `sync` SHALL stop naming them. There SHALL be no command, questionnaire or state file for this.

#### Scenario: Empty folder (P2)
- **WHEN** a person bootstraps an empty folder
- **THEN** `AGENTS.md` names the stories and how many to propose, within 5120 bytes
- **PRUEBA** `test/retired-features.test.mjs` :: en un proyecto nuevo AGENTS.md lleva a las historias y dice qué hacer con ellas (P2)
- **PRUEBA** `test/instructions.test.mjs` :: un proyecto nuevo recibe un AGENTS.md corto y un CLAUDE.md que solo lo importa

#### Scenario: The ten stories can be read and used (P2)
- **WHEN** the agent or the person opens the file
- **THEN** the ten are there, without company jargon, and after deleting the file the next `sync` neither brings it back nor names it
- **PRUEBA** `test/retired-features.test.mjs` :: las diez historias se leen, dicen cómo se sabrá que quedaron bien y en qué terminan (P2)

#### Scenario: Project that already started (P2)
- **WHEN** a project with code is adopted, or bootstrapped without `--adopt`, or an installed one is upgraded
- **THEN** the stories are not added, no file it receives names them and a second check reports no drift
- **PRUEBA** `test/retired-features.test.mjs` :: las historias no aparecen al adoptar un proyecto con código ni al actualizar (P2)
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6b conserva sus reglas, su perfil, su hook, su workflow y sus dependencias

### Requirement: The start prompts fit a repository that already has content
The root prompts and their seeded copies SHALL prepare a repository with content through `bootstrap --adopt`, after
showing its plan.

#### Scenario: The repository already has files (P1)
- **WHEN** a person follows either copy of Prompt 00 in a repository with its own files
- **THEN** the prompt names `bootstrap --adopt --dry-run` instead of a command that ends in `PLAN_CONFLICT`
- **PRUEBA** `test/prompts.test.mjs` :: las dos copias preparan un proyecto con contenido

#### Scenario: Prompt 00 installs before it uses the commands (P1)
- **WHEN** a person follows either copy of Prompt 00
- **THEN** the installation comes before any `npm run`, the seeded copy covers pnpm, yarn and bun, and the commit it asks for leaves out `.env` and keys
- **PRUEBA** `test/prompts.test.mjs` :: las dos copias del Prompt 00 instalan antes de usar los comandos, y no guardan claves

