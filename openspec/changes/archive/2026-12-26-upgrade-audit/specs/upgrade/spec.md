## ADDED Requirements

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
