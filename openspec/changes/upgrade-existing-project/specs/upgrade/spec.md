## ADDED Requirements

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
