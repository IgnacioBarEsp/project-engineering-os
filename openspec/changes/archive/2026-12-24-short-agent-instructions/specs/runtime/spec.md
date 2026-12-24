## ADDED Requirements

### Requirement: Seeded instructions stay short and reach each agent once

The seeded `AGENTS.md` SHALL be at most 5120 bytes and SHALL contain working instructions, not the
harness capability matrix. A spec written as it says SHALL pass strict validation. Seeded text SHALL remain true after the project has code: it SHALL NOT declare
a bootstrap stage nor forbid product decisions, except in guides named for the first day. `CLAUDE.md`
SHALL contain only the `@AGENTS.md` import. An agent whose official documentation declares that it reads
`AGENTS.md` SHALL NOT receive another copy. A surface that does not read it SHALL receive a pointer. The
capability matrix SHALL remain available as JSON.

#### Scenario: A new project is bootstrapped
- **WHEN** bootstrap runs on an empty repository
- **THEN** `AGENTS.md` is at most 5120 bytes and `CLAUDE.md` equals `@AGENTS.md`
- **AND** no instruction line appears in two files that the same agent always loads
- **AND** every link resolves and every npm script it names exists in the seeded manifest
- **AND** no file that an agent always loads contains the capability matrix, which stays complete in JSON
- **AND** the harness contract fails if a section or a prohibition of the guide is missing

#### Scenario: The project denies an action the guide only asks about
- **WHEN** `.project-os/permissions.json` denies a command that the seed does not deny
- **THEN** `AGENTS.md` names that command as forbidden and states that the file prevails over its lists

#### Scenario: The project already has code
- **WHEN** an agent reads the seeded instructions, rules, skills and engineering documents
- **THEN** no sentence states that discovery, a framework or an application is still missing
- **AND** a configuration validates with the `stage` that 1.0.0 wrote or without it

## MODIFIED Requirements

### Requirement: Preserve canonical path selection
The constructor SHALL render each canonical path rule separately for Claude Code, Cursor and GitHub
Copilot with the documented selector and matching body. It SHALL NOT generate an aggregate or index of
those rules in a file that is always loaded. `AGENTS.md` SHALL direct agents without path selection to
the canonical source, without claiming enforced selection.

#### Scenario: A documentation-only rule is installed
- **WHEN** a rule declares documentation globs
- **THEN** each supported surface contains those globs and only that rule's instructions
- **AND** its conditional selector is not overridden by unconditional application

#### Scenario: A rule is removed or changed
- **WHEN** sync compares canonical rules with prior managed state
- **THEN** it retires unchanged owned files, reports conflicts for user modifications and remains idempotent
- **AND** transaction rollback restores the preceding owned outputs

#### Scenario: A rule contains an unsafe identifier or unrepresentable selector
- **WHEN** the constructor plans rendering
- **THEN** it rejects the input before writing any file instead of broadening the scope
