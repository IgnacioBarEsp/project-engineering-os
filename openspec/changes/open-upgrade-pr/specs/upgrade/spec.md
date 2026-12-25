## MODIFIED Requirements

### Requirement: Pull-request automation is opt-in

`--open-pr` SHALL require authenticated GitHub CLI and prepare the upgrade in a temporary worktree that starts at
the base branch of the remote. It SHALL NOT change the working tree, index, HEAD, local branches, stash or ignored
files of the person, whatever the outcome, and SHALL remove its worktree. It SHALL publish only the files of the plan
to a versioned branch and create or reuse its pull request. It SHALL NOT force, approve, merge or push to the
protected branch. When it cannot finish by itself it SHALL stop before publishing and give the exact commands.

#### Scenario: GitHub is not authenticated

- **WHEN** `--apply --open-pr` cannot verify `gh auth status`
- **THEN** it fails before mutation
- **AND** returns a concrete authentication recovery step
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: --open-pr falla antes de mutar cuando gh no está autenticado

#### Scenario: The upgrade adds whole folders (P1)

- **WHEN** a project created with 1.0.0 is upgraded with `--open-pr`
- **THEN** the pull request contains exactly the files of the plan and the state, and repeating the command finds the same pull request
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: --open-pr abre el PR solo con los archivos del plan, también los de carpetas nuevas

#### Scenario: The person has work in progress (P1)

- **WHEN** the folder has edits, unpublished commits, a merge in progress, a stash or another branch, or someone commits meanwhile
- **THEN** none of it changes or enters the pull request
- **PRUEBA** `test/open-pr/person-folder.test.mjs` :: con trabajo a medias en la carpeta, el PR sale igual y nada de eso cambia ni se publica
- **PRUEBA** `test/open-pr/person-folder.test.mjs` :: un commit que alguien hace mientras se publica sigue ahí aunque la publicación falle

#### Scenario: It stops halfway (P1)

- **WHEN** any step fails, is interrupted or the process is killed
- **THEN** the folder is as before, the message says what was published, and repeating the command opens the pull request
- **PRUEBA** `test/open-pr/stops.test.mjs` :: si se detiene antes de publicar, no hay nada que deshacer y al repetir abre el PR
- **PRUEBA** `test/open-pr/stops.test.mjs` :: si se detiene con la rama ya publicada, al repetir abre el PR que faltaba sin volver a publicar
- **PRUEBA** `test/open-pr/copy.test.mjs` :: si matan el proceso al publicar, la carpeta sigue igual, repetir abre el PR y la guía borra la copia

#### Scenario: The branch already exists on GitHub (P1)

- **WHEN** the upgrade branch is already on the remote
- **THEN** it continues from it if its content is what this command wrote; otherwise it stops, names the commits and leaves it untouched
- **PRUEBA** `test/open-pr/github-state.test.mjs` :: la rama de esta orden se reconoce desde otra computadora, aunque main avance o le unan main, y deja de serlo si la editan
- **PRUEBA** `test/open-pr/github-state.test.mjs` :: una rama con commits ajenos no se toca: los nombra y dice cómo seguir

#### Scenario: The project gate rejects the upgrade (P1)

- **WHEN** the gate or a hook of the project rejects the commit
- **THEN** nothing is published and the message gives the reason
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: la compuerta del proyecto revisa el commit de la copia, donde su hook no puede
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: los hooks del proyecto corren en la copia, y se dice cuando no están en GitHub

#### Scenario: The upgrade needs steps in the folder (P1)

- **WHEN** the project uses another package manager or separate tools, or Git ignores files of the plan
- **THEN** it stops before publishing and prints the commands that finish the work by hand
- **PRUEBA** `test/open-pr/person-folder.test.mjs` :: con otro gestor o las herramientas aparte se detiene antes de actualizar y da el comando del gestor
- **PRUEBA** `test/open-pr/person-folder.test.mjs` :: si .gitignore excluye archivos de PEOS se detiene, y los comandos que imprime terminan el trabajo
