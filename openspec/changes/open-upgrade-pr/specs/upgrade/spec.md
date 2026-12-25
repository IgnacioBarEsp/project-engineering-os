## MODIFIED Requirements

### Requirement: Pull-request automation is opt-in

`--open-pr` SHALL require authenticated GitHub CLI and prepare the upgrade in a temporary worktree that starts at
the base branch of the remote. It SHALL NOT change the working tree, index, HEAD, local branches, stash or ignored
files of the person, whatever the outcome, and SHALL remove its worktree. It SHALL publish only the files of the plan
to a versioned branch and create or reuse its pull request. It SHALL NOT force, approve, merge or push to the
protected branch. When it cannot finish by itself it SHALL stop before publishing and give one exact command for the
folder, which SHALL NOT start with unsaved work present, overwrite ignored files nor continue after a step that fails.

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
- **THEN** it continues from it if its content is what this command wrote; otherwise it stops, names the commits or files and leaves it untouched
- **PRUEBA** `test/open-pr/remote-branch.test.mjs` :: la rama de esta orden se reconoce desde otra computadora, aunque main avance o le unan main, y deja de serlo si la editan
- **PRUEBA** `test/open-pr/remote-branch.test.mjs` :: una rama con commits ajenos no se toca: los nombra y dice cómo seguir

#### Scenario: The project gate rejects the upgrade (P1)

- **WHEN** the gate or a hook of the project rejects the commit
- **THEN** nothing is published and the message gives the reason
- **PRUEBA** `test/open-pr/checks.test.mjs` :: la compuerta del proyecto revisa el commit de la copia, donde su hook no puede
- **PRUEBA** `test/open-pr/checks.test.mjs` :: los hooks del proyecto corren en la copia, y se dice cuando no están en GitHub

#### Scenario: The upgrade needs steps in the folder (P1)

- **WHEN** the project uses another package manager or separate tools, Git ignores files of the plan, or a hook needs files that are not on GitHub
- **THEN** it stops before publishing and prints the command that finishes the work by hand and returns to the person's branch
- **PRUEBA** `test/open-pr/by-hand.test.mjs` :: si hay que instalar herramientas se detiene antes de actualizar y da el comando exacto
- **PRUEBA** `test/open-pr/by-hand.test.mjs` :: si .gitignore excluye archivos de PEOS se detiene, y la orden que imprime termina el trabajo
- **PRUEBA** `test/open-pr/recipe.test.mjs` :: un hook que necesita la carpeta detiene el PR, y la orden a mano lo termina y deja a la persona en su rama

#### Scenario: The command by hand is pasted without reading the rest (P1)

- **WHEN** there are untracked or unsaved files, or files that only the person's branch ignores, a local branch has the same name, or a step fails, in PowerShell 5.1 or bash
- **THEN** only the upgrade can be published, no local branch changes, and nothing after the failed step runs
- **PRUEBA** `test/open-pr/recipe.test.mjs` :: la orden a mano no empieza si hay algo sin guardar: lo nombra y no publica nada
- **PRUEBA** `test/open-pr/recipe.test.mjs` :: la orden a mano no publica ni pisa lo que solo tu rama ignora
- **PRUEBA** `test/open-pr/recipe.test.mjs` :: la orden a mano se detiene en el paso que falla, y lo que dice devuelve la carpeta a su rama

#### Scenario: The repository or the machine is unusual (P1)

- **WHEN** there are submodules, sparse checkout or long paths, origin pushes to another repository, or another program holds the copy
- **THEN** it opens the same pull request, or stops before publishing, and what it prints works
- **PRUEBA** `test/open-pr/person-folder.test.mjs` :: con sparse-checkout, un submódulo o rutas largas, el PR lleva la actualización completa y nada más
- **PRUEBA** `test/open-pr/remote-branch.test.mjs` :: si origin sube a otro repositorio se detiene antes de publicar; si es el mismo con otra dirección, sigue
- **PRUEBA** `test/open-pr/copy.test.mjs` :: si otro programa retiene la copia o una carpeta suya, el PR se abre igual y el comando que da la borra
