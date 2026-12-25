## MODIFIED Requirements

### Requirement: Pull-request automation is opt-in

`--open-pr` SHALL require a clean tree and authenticated GitHub CLI, create or reuse a versioned branch
and PR, and constrain the commit to the upgrade plan, comparing file by file. It SHALL stop before writing
when the current branch has commits that are not in the base branch of the remote. It SHALL NOT approve,
merge or push directly to the protected branch. When it stops for any reason it SHALL undo what it wrote,
return to the starting branch, remove the branch it created unless already published, and state the branch
and tree that Git reports afterwards. It SHALL NOT overwrite an edit made meanwhile.

#### Scenario: GitHub is not authenticated

- **WHEN** `--apply --open-pr` cannot verify `gh auth status`
- **THEN** it fails before mutation
- **AND** returns a concrete authentication recovery step
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: --open-pr falla antes de mutar cuando gh no está autenticado

#### Scenario: The upgrade adds whole folders (P1)

- **WHEN** a project created with 1.0.0 is upgraded with `--open-pr`
- **THEN** the pull request contains exactly the files of the plan and the state, and repeating the command finds the same pull request
- **AND** the `opsx-adapt` journal that 1.0.0 does not ignore is neither published nor left visible to Git
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: --open-pr abre el PR solo con los archivos del plan, también los de carpetas nuevas
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: el registro de opsx-adapt que 1.0.0 no ignora no entra en el PR ni queda a la vista

#### Scenario: Unpublished commits would enter the pull request (P1)

- **WHEN** the current branch has commits that are not in the base branch of the remote
- **THEN** it stops before writing and says whether to push them or switch branches
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: con commits que no están en GitHub no abre el PR, porque los incluiría

#### Scenario: It stops halfway (P1)

- **WHEN** writing, committing, pushing, or querying or creating the pull request fails
- **THEN** the branch, the commits and every file are as before, the message says so, and repeating the command opens the pull request
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: si --open-pr se detiene a mitad de escribir, deja la rama y los archivos como estaban y al repetir abre el PR
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: si --open-pr se detiene al publicar, deja la rama y los archivos como estaban y al repetir abre el PR
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: si --open-pr se detiene al crear el PR, deja la rama y los archivos como estaban y al repetir abre el PR
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: un hook que rechaza el commit deja todo como estaba, también desde una rama vieja de PEOS

#### Scenario: Upgrade cannot start (P1)

- **WHEN** a managed file was edited and the plan reports a conflict
- **THEN** it stays on the starting branch without a leftover branch and keeps the advice of `upgrade`
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: un archivo que choca detiene --open-pr sin cambiar de rama y conserva su consejo

#### Scenario: Someone edits files meanwhile (P1)

- **WHEN** another program or person changes files while the upgrade runs
- **THEN** nothing is published, those edits survive, and the message says which branch is current and how to finish undoing
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: --open-pr no publica ni borra lo que otro cambió mientras tanto, y dice que sigue ahí
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: si no puede deshacer porque editaron un archivo del plan, lo conserva y dice dónde quedó y cómo volver
