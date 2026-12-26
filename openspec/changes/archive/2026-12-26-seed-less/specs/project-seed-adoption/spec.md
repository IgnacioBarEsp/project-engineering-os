## ADDED Requirements

### Requirement: Installing checks the folders that OpenSpec fills next
When it installs PEOS, the constructor SHALL also check the `skills` folders of each agent that `openspec:init` writes to, with the same rules as a linked folder it writes to itself.

#### Scenario: A linked skills folder and no active skill (P1)
- **WHEN** `.claude/skills` is a link where nothing can be created and `bootstrap --adopt` has nothing of its own to write there
- **THEN** it stops before writing and prints the command that replaces the link; where the system allows it, it completes, and a later `sync` does not stop
- **PRUEBA** `test/half-cuts.test.mjs` :: al instalar también se miran las carpetas que OpenSpec llena después, y luego ya no
