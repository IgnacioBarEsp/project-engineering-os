# Upgrade and recovery

## Purpose

Definir actualizaciones transaccionales, recuperación verificable y automatización de pull requests sin
saltarse los límites de ownership ni las protecciones remotas.
## Requirements
### Requirement: Upgrade is explicit and transactional

Upgrade SHALL require exactly one of `--check` or `--apply`, SHALL target the invoked exact package version
and SHALL reuse ownership, hashes, journals, resume and rollback.

#### Scenario: Upgrade check is repeated

- **WHEN** the same repository and release are checked twice
- **THEN** both plans are identical and read-only
- **AND** the repository bytes do not change

#### Scenario: Upgrade fails partially

- **WHEN** a write is interrupted
- **THEN** the next identical invocation can resume
- **AND** explicit rollback restores the prior verified state without deleting debt assessments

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

### Requirement: Upgrade retires the 1.0.0 instruction copies without losing project rules

Upgrade SHALL delete the per-agent instruction copies generated by 1.0.0 when their bytes are intact.
It SHALL NOT modify `.project-os/instructions.md`. Rendering SHALL omit the paragraphs and list items of
that file identical to the 1.0.0 seed when at least half of the seed remains, and SHALL keep every other
one complete, in order and under the list item it depends on. With less than half it SHALL omit nothing.

#### Scenario: An untouched 1.0.0 project is upgraded
- **WHEN** `upgrade --apply` runs on a project whose generated files are intact
- **THEN** the copies are deleted, `AGENTS.md` is at most 5120 bytes and a second check reports no drift
- **AND** rollback of that transaction restores the previous bytes of every file

#### Scenario: The project added its own rules
- **WHEN** a person added or edited rules in `.project-os/instructions.md`
- **THEN** `AGENTS.md` contains those rules and none of the untouched 1.0.0 text
- **AND** the file keeps its exact bytes

#### Scenario: A person edited a retired copy
- **WHEN** a retired copy differs from the recorded hash
- **THEN** upgrade reports a conflict that names the file and writes nothing

### Requirement: Upgrade refreshes untouched seeds that ask for retired work
When `openspec/config.yaml` or `.project-os/openspec-ownership.json` is identical to its 1.0.0 seed, ignoring line endings, `upgrade --apply` SHALL replace it inside the upgrade transaction, keep it project-owned and let the neutral adapter refresh the managed OpenSpec blocks. It SHALL NOT modify an edited file; it SHALL finish by naming the lines that still ask for a retired file.

#### Scenario: Neither file was edited (P3)
- **WHEN** a project created with 1.0.0 is upgraded
- **THEN** no seed or managed block asks for a retired file, `sync --check` and `opsx-check` pass, and rollback restores the previous texts
- **PRUEBA** `test/constructor.integration.test.mjs` :: upgrade renueva las semillas intactas de 1.0.0 que piden lo retirado y rollback las devuelve

#### Scenario: The upgrade was interrupted (P3)
- **WHEN** the upgrade stops after replacing the files and is run again
- **THEN** it SHALL resume and also refresh the managed OpenSpec blocks
- **PRUEBA** `test/constructor.integration.test.mjs` :: upgrade reanudado también pone al día los comandos de OpenSpec

#### Scenario: A file was edited (P3)
- **WHEN** the project changed one of them and it still asks for a retired file
- **THEN** upgrade SHALL leave its bytes unchanged and end with the file, the line and what to remove
- **PRUEBA** `test/constructor.integration.test.mjs` :: upgrade no toca una semilla editada y dice al final qué quitarle

### Requirement: Upgrading leaves working tools or stops with the exact command
`upgrade` SHALL stop before writing when the separate toolchain, or a root managed by pnpm, yarn or bun, does not declare and install every tool PEOS pins, and `bootstrap --adopt` SHALL stop before writing when the root pins another version. Both SHALL print the command that fixes all of them where it was run, and SHALL NOT run an installation. With npm and the tools in the project root, `upgrade` SHALL pin the version and end by asking for `npm ci`.

#### Scenario: The tools live in their own folder (P1)
- **WHEN** `upgrade --check` or `--apply` runs and that folder has an older version
- **THEN** it exits with 2, names the folder, both versions and the exact command, and changes no file
- **AND** after that command `upgrade --apply` finishes and does not touch a root that does not declare PEOS
- **PRUEBA** `test/upgrade-existing/separate-folder.test.mjs` :: con las herramientas aparte, upgrade se detiene sin escribir y su comando lo resuelve
- **PRUEBA** `test/upgrade-existing/separate-folder.test.mjs` :: listas son todas las herramientas que PEOS fija, no solo PEOS
- **PRUEBA** `test/upgrade-existing/separate-folder.test.mjs` :: el comando impreso vale en la carpeta donde se ejecutó

#### Scenario: Another manager or a damaged file (P1)
- **WHEN** the root uses pnpm, yarn or bun, or `package-lock.json` or `package.json` cannot be read
- **THEN** every command prints the same instruction for that manager, the lockfile is rebuilt by it, and a broken `package.json` is named without offering an installation
- **PRUEBA** `test/upgrade-existing/root-manifest.test.mjs` :: con otro gestor en la raíz todo dice el mismo comando, y es de ese gestor
- **PRUEBA** `test/upgrade-existing/root-manifest.test.mjs` :: con el lock roto se dice el comando que lo rehace, y con package.json roto cuál corregir

#### Scenario: The project pins an old version without state (P2)
- **WHEN** `bootstrap --adopt` finds another version of PEOS in `package.json`
- **THEN** it stops before writing with the command that pins the invoked one, and accepts `^x.y.z` of that version
- **PRUEBA** `test/upgrade-existing/published-versions.test.mjs` :: adoptar con una versión vieja fijada se detiene y dice el comando

#### Scenario: npm already wrote the new version (P1)
- **WHEN** `package.json` declares `^x.y.z` or npm reordered the lockfile of the invoked version
- **THEN** upgrade reports neither a collision nor drift and keeps both files as npm left them
- **PRUEBA** `test/upgrade-existing/root-manifest.test.mjs` :: lo que ya escribió npm no choca ni cuenta como deriva

#### Scenario: Upgrade cannot start (P2)
- **WHEN** the project has no PEOS state, or pins a version that is neither the recorded nor the invoked one
- **THEN** the message contains the exact command to continue
- **PRUEBA** `test/upgrade-existing/root-manifest.test.mjs` :: si upgrade no puede empezar, imprime el comando que sigue

#### Scenario: The project comes from another published version (P2)
- **WHEN** seeds, scripts or launcher modules are untouched copies of another release, or the invoked command is older than the project
- **THEN** the copies are renewed with `upgrade` and with `--adopt`, an unknown module stops before writing, and an older command names the version to use
- **PRUEBA** `test/upgrade-existing/published-versions.test.mjs` :: desde 0.1.x se renuevan el contrato y los scripts que nadie tocó, con upgrade y con --adopt
- **PRUEBA** `test/upgrade-existing/published-versions.test.mjs` :: los módulos de PEOS se reemplazan aunque no haya registro, y nunca queda en verde un lanzador que no arranca
- **PRUEBA** `test/upgrade-existing/separate-folder.test.mjs` :: con las herramientas aparte, los avisos sobre una semilla editada nombran rutas que existen
- **PRUEBA** `test/upgrade-existing/after-upgrading.test.mjs` :: un comando más viejo que el proyecto no lo baja de versión

### Requirement: Outdated installed tools are never reported as healthy
`sync` SHALL fail with the exact command when the files are current but the installed PEOS is older. The seeded launcher SHALL name both versions and that command when the installed PEOS rejects a request, without blocking a commit.

#### Scenario: Files are current and tools are not (P1)
- **WHEN** `sync --check`, `hooks`, `gate` or a commit run with an older PEOS installed
- **THEN** none reports success as if it had checked, and each prints the command for its location
- **PRUEBA** `test/upgrade-existing/after-upgrading.test.mjs` :: con herramientas viejas nada sale en verde y todo dice el mismo comando

### Requirement: Recovery after an upgrade can be followed as printed
`rollback` SHALL restore every byte and SHALL name the reinstall command when the installed version differs from the restored one. `upgrade` SHALL keep its transaction copies out of Git. `doctor` SHALL treat a local CI receipt of another workflow as missing.

#### Scenario: The upgrade is reverted (P1)
- **WHEN** `rollback` runs after an upgrade and the newer tools are installed
- **THEN** the previous bytes return and the output ends with the exact reinstall command
- **PRUEBA** `test/upgrade-existing/after-upgrading.test.mjs` :: rollback devuelve cada byte, dice qué reinstalar y nada de eso entra en Git
- **PRUEBA** `test/upgrade-existing/after-upgrading.test.mjs` :: lo que manda el lanzador no estorba a rollback

#### Scenario: The workflow changed with the upgrade (P1)
- **WHEN** a local CI receipt was recorded for the previous workflow
- **THEN** `doctor` warns instead of failing and says which file to delete or renew
- **PRUEBA** `test/upgrade-existing/after-upgrading.test.mjs` :: un recibo de CI de otro workflow avisa y no falla

### Requirement: A customized 1.0.0 project can be upgraded and restored
`upgrade` SHALL bring a project created with the published 1.0.0 to the packed release and keep the rules, profiles,
hooks, workflows, scripts and dependencies of its owner. `rollback` SHALL restore every previous byte.

#### Scenario: The owner customized the project (P2)
- **WHEN** the owner added rules, a profile, a hook, a workflow, a script and a dependency, and runs `upgrade --apply`
- **THEN** the project declares the higher version, all of them remain, every file that PEOS maintains is the one that a
  new project with the same settings gets, `doctor` reports no failure, both checks report no drift, a commit with
  unrequested code is rejected and rollback restores every file
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6b conserva sus reglas, su perfil, su hook, su workflow y sus dependencias
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6c con npm ci queda en orden, doctor no falla y el commit se revisa
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6d rollback devuelve lo anterior byte a byte

#### Scenario: The owner edited a workflow that PEOS maintains (P2)
- **WHEN** `upgrade --apply` finds that edit in the workflow of 1.0.0, which the new release no longer carries
- **THEN** the workflow stays byte for byte and becomes the owner's
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6b conserva sus reglas, su perfil, su hook, su workflow y sus dependencias

#### Scenario: The owner edited a copy of the instructions that an agent loads by itself (P1)
- **WHEN** `upgrade --apply` finds that edit
- **THEN** it names the file and writes nothing
- **PRUEBA** `scripts/e2e/acceptance.mjs` :: 6a si editó una copia de las instrucciones, la nombra y no escribe nada

### Requirement: Upgrading removes the advisories a new project does not have
`upgrade` SHALL give the OpenSpec it pins the same corrected versions of `cross-spawn` and `zod` that a new project receives, inside its transaction, wherever npm manages the tools. It SHALL change only those lock entries and an `overrides` limited to OpenSpec, SHALL NOT lower a version, SHALL NOT run npm nor query an advisory service, and SHALL ask for one `npm ci` per folder it changed.

#### Scenario: The tools are managed by npm (P1)
- **WHEN** a project created with 1.0.0 runs `upgrade --apply` and then only what it prints, with the tools in the root or in their own folder
- **THEN** OpenSpec uses the versions of a new project, the output names them, and a second `upgrade --check` finds nothing to change
- **PRUEBA** `test/upgrade-existing/advisories.test.mjs` :: con npm basta lo que imprime upgrade para quedar como un proyecto nuevo
- **PRUEBA** `test/upgrade-existing/advisories.test.mjs` :: con las herramientas aparte se corrige esa carpeta y no la raíz
- **PRUEBA** `test/safe-openspec.test.mjs` :: las versiones corregidas son las del proyecto nuevo

#### Scenario: Another package shares the copy (P1)
- **WHEN** another installed package uses the same copy
- **THEN** the copy is corrected for both if that package accepts it, and otherwise OpenSpec receives its own
- **PRUEBA** `test/safe-openspec.test.mjs` :: una copia compartida se corrige solo si todos la aceptan

#### Scenario: The person chose the version (P1)
- **WHEN** the project or one of its workspaces depends on one of them directly, or an `overrides` that reaches OpenSpec sets it to a version with advisories
- **THEN** that version does not change, and the output says which one, why it stays, the command that corrects it and leaves npm working, and that `rollback` stops being possible after it
- **PRUEBA** `test/upgrade-existing/advisories-by-hand.test.mjs` :: lo que fijó la persona no cambia y la salida lo dice
- **PRUEBA** `test/upgrade-existing/advisories-by-hand.test.mjs` :: seguir el consejo deja npm funcionando aunque overrides y package.json pidan lo mismo
- **PRUEBA** `test/upgrade-existing/advisories-by-hand.test.mjs` :: lo que pide un workspace se corrige con el comando que da la salida
- **PRUEBA** `test/upgrade-existing/advisories-by-hand.test.mjs` :: del lock no sale nada que pueda pasar por otra orden
- **PRUEBA** `test/safe-openspec.test.mjs` :: lo que dice overrides manda

#### Scenario: The upgrade is published as a pull request (P1)
- **WHEN** `upgrade --apply --open-pr` runs on a project with the older versions
- **THEN** the pull request carries the corrected versions, and what the output asks for works in the person's folder, not in the temporary copy
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: el PR lleva las versiones corregidas, y lo que dice vale en la carpeta de la persona

#### Scenario: Another manager installs the tools (P1)
- **WHEN** pnpm, yarn or bun installed an OpenSpec with an older version of them
- **THEN** upgrade finishes, changes none of their files and prints what to add and where the installed pnpm version reads it, only while it is needed
- **PRUEBA** `test/upgrade-existing/advisories-by-hand.test.mjs` :: con otro gestor se dice qué agregar y dónde
- **PRUEBA** `test/upgrade-existing/advisories-by-hand.test.mjs` :: con pnpm las líneas van donde esa versión las lee

#### Scenario: The lock cannot be understood (P1)
- **WHEN** `package-lock.json` has an entry that is not an object, or a version or range that is not text
- **THEN** upgrade stops without writing, says to recover or delete that file, and gives the command that rebuilds it
- **PRUEBA** `test/upgrade-existing/advisories.test.mjs` :: un lock que no se entiende detiene upgrade sin escribir y da el comando

#### Scenario: The upgrade is interrupted or reverted (P1)
- **WHEN** the upgrade stops after any write and is repeated, or `rollback` runs
- **THEN** it ends as if it had not stopped, or every byte returns, also in the separate folder
- **PRUEBA** `test/upgrade-existing/advisories.test.mjs` :: un corte se reanuda y rollback devuelve cada byte

### Requirement: Upgrade takes away what the seed no longer carries, unless someone edited it
`upgrade` and `sync` SHALL delete a retired managed file that is as PEOS wrote it, ignoring line endings. An edited one SHALL stay byte for byte and stop being managed, except the instruction copies that an agent loads by itself, which SHALL remain a conflict. Of the seeds owned by the project, they SHALL delete only the six that nothing reads: the capability matrix, the tool catalog, the two OpenSpec ownership notes, the board manifest and the issue package. When something of the retired commands remains, `upgrade` SHALL say it in one line and SHALL NOT delete it. `upgrade` SHALL empty the example path rules and renew the seeded `README.md` when nobody edited them. A retired file that a file of the person names, or that a file kept for that reason names, SHALL stay byte for byte and stop being managed, because deleting it could break what the person already runs; when the search cannot finish, every retired file SHALL stay; the instruction copies that an agent loads by itself and the retired workflow SHALL leave anyway, because they would keep acting. What is inside `.project-constructor/` and `.project-os/` does not count as a file of the person, except `.project-os/instructions.md` and `.project-os/path-rules.json`. A line that PEOS seeded in a file the person edits does not keep anything, but the notice SHALL name that file. Before and after writing it SHALL say what stays, what leaves although something names it, and who names each one, and SHALL NOT advise deleting something that is still named.

#### Scenario: Nobody edited the retired files (P1)
- **WHEN** a project created with 0.2.0, 0.5.0 or 1.0.0 is upgraded, even after an interruption
- **THEN** they are gone, a second check reports no drift and rollback restores every byte
- **PRUEBA** `test/seed.test.mjs` :: upgrade se lleva lo retirado que nadie editó, avisa antes de quitar el workflow y rollback lo devuelve

#### Scenario: The person edited them (P1)
- **WHEN** the same upgrade finds edits in the retired files or in the path rules
- **THEN** it finishes, those files keep their bytes and editing or deleting them later is not drift
- **PRUEBA** `test/seed.test.mjs` :: upgrade deja lo retirado que la persona editó, desde ahora suyo, y no avisa de un workflow que sigue

#### Scenario: The retired workflow may be a required check (P1)
- **WHEN** `project-constructor.yml` is going to be deleted, by `upgrade` or by `sync`
- **THEN** the check says so before writing, and explains which required check to replace so pull requests do not wait forever
- **PRUEBA** `test/seed.test.mjs` :: upgrade se lleva lo retirado que nadie editó, avisa antes de quitar el workflow y rollback lo devuelve
- **PRUEBA** `test/seed.test.mjs` :: sync con una versión nueva avisa igual de que el workflow se va

#### Scenario: Nobody edited the seeded README (P1)
- **WHEN** any published `README.md` is upgraded
- **THEN** it is renewed and every link in it leads to an existing file
- **PRUEBA** `test/seed.test.mjs` :: upgrade renueva el README que nadie editó, y todos sus enlaces existen

#### Scenario: A file of the person names something that is deleted (P1)
- **WHEN** a script, test, workflow, `package.json`, path rule or document, saved in Git or not ignored by it, names a retired file, from the root or from its own folder, or anything but a Markdown document names it alone, as in `join(FOLDER, 'guide.md')`; a common name such as `README.md` or `config.yml` also needs its folder in the same file
- **THEN** that file and the retired files it links keep their bytes and stop being managed, the plan says which files name it, and editing or deleting it later is not drift
- **AND** a later check does not advise deleting them
- **PRUEBA** `test/seed.test.mjs` :: upgrade deja lo que algo tuyo nombra, dice quién lo nombra y desde entonces es tuyo (P1)
- **PRUEBA** `test/seed.test.mjs` :: con muchos archivos que lo nombran el aviso sigue siendo corto, y uno que no se puede leer no detiene nada

#### Scenario: The search does not finish (P1)
- **WHEN** Git takes too long to say which files name what is retired, or one of them cannot be read
- **THEN** every retired file stays except the ones that would keep acting, and one notice says why
- **PRUEBA** `test/seed.test.mjs` :: una regla tuya que manda leer una guía la conserva, y si la búsqueda no termina no se borra nada (P1)

#### Scenario: What it names would keep acting (P1)
- **WHEN** a file of the person names an old instruction copy or the retired workflow
- **THEN** it leaves, one short notice says who names it and the command that recovers it, also after an interruption, and following that command leaves no drift
- **PRUEBA** `test/seed.test.mjs` :: las instrucciones viejas y el workflow se van aunque algo tuyo los nombre, y dice cómo recuperarlos (P1)

#### Scenario: Two agents share one folder of skills (P1)
- **WHEN** `.claude/skills` links to `.agents/skills` and the upgrade retires the skill from both
- **THEN** rollback restores every byte
- **PRUEBA** `test/seed.test.mjs` :: si las skills de dos agentes son la misma carpeta, upgrade las quita y rollback las devuelve

#### Scenario: The upgrade arrives in a pull request (P1)
- **WHEN** the branch deletes a file that PEOS had written and no longer registers
- **THEN** its lines do not count towards the 80 that need no request, and the pull request of `--open-pr` carries the notices for whoever merges it
- **PRUEBA** `test/gate/everyday.test.mjs` :: lo que borra una actualización de PEOS no gasta las 80 líneas; borrar lo tuyo o lo que sigue en su registro, sí
- **PRUEBA** `test/git-upgrade-pr.test.mjs` :: el PR lleva los avisos que necesita quien lo fusiona, y ninguna ruta de tu equipo

#### Scenario: Something of the retired commands remains (P1)
- **WHEN** nobody edited what those commands used, or the person edited it, has a script that calls them or keeps `onboarding-state.json`
- **THEN** the untouched files are gone and rollback restores them, the rest keeps its bytes, and one line names the scripts to remove and the files that nothing reads
- **PRUEBA** `test/retired-features.test.mjs` :: al actualizar se va lo que nadie tocó y rollback lo devuelve byte a byte (P1)
- **PRUEBA** `test/retired-features.test.mjs` :: al actualizar se queda lo que la persona editó o creó, y una línea dice qué sobra (P1)

