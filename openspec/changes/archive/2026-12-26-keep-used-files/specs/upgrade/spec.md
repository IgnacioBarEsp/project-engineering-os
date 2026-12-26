## MODIFIED Requirements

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
