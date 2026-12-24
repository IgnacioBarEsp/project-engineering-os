## ADDED Requirements

### Requirement: One command activates or deactivates a technical profile

`project-os profile enable <id>` and `profile disable <id>` SHALL update every file that declares the active profiles and synchronize the project. It SHALL keep their indentation and line endings, and SHALL list what it created and updated. When synchronization cannot be applied, the command SHALL fail and leave those files byte-for-byte as they were. A profile declared in only one file SHALL count as active, and the messages for that mismatch and for a rollback that leaves one SHALL name the command that resolves it. It SHALL NOT edit `package.json` or install dependencies, and SHALL reject unknown and core profiles.

#### Scenario: The web profile is enabled in a new project

- **WHEN** a bootstrapped project with its tools installed runs `profile enable ui`
- **THEN** the command, `sync --check` and `doctor` exit 0, and repeating the command changes nothing

#### Scenario: Synchronization finds a conflict

- **WHEN** a managed file was edited by hand and the user runs `profile enable ui`
- **THEN** the command fails naming that file and the profile remains inactive

#### Scenario: The profile is disabled

- **WHEN** the user runs `profile disable ui` after enabling it
- **THEN** both files declare the same content as before activation and project-owned files are preserved

### Requirement: Doctor reports the project's own commands for an active profile

For an active technical profile whose catalog entry lists `projectScripts`, `doctor` SHALL return `PASS` when the root `package.json` declares all of them and `WARN` otherwise, naming the missing scripts and the fix. It SHALL prefer the project's list over the packaged one and SHALL state that it did not run them. An active profile without that list SHALL be `SKIP` and named under the verdict. Activating a profile SHALL NOT by itself produce `FAIL`; a profile catalog that exists and cannot be read SHALL.

#### Scenario: The project has no test script

- **WHEN** `ui` is active and `package.json` has no `test` script, or only the placeholder written by `npm init`
- **THEN** `profile.ui` is `WARN`, names `test` and explains how to add it

#### Scenario: Doctor cannot check the profile

- **WHEN** `auth-security` is active
- **THEN** `profile.auth-security` is `SKIP` and states that its requirements were not verified

### Requirement: The web profile seeds an optional browser check

Activating `ui` SHALL seed the project-owned `.project-os/web-check.mjs`; a bootstrap without that profile SHALL NOT. It SHALL require the site's address, open that address's path or else every route the project declares, at 360 and 1280 px, and print the final URL and title of each page. It SHALL exit 1 on horizontal overflow, console errors, uncaught exceptions, or serious or critical axe violations, and SHALL print without failing the content that may be clipped and what axe left undecided. It SHALL exit 2, never 0, when it could not check, including an empty page or one that does not respond in time, and SHALL leave no browser running. It SHALL state what it does not test. It SHALL save a screenshot per route and width in a folder that Git ignores and print its path. Playwright and axe SHALL remain dependencies of the project.

#### Scenario: A page overflows on a phone

- **WHEN** a declared route is wider than 360 px, even if the page hides its horizontal scrollbar
- **THEN** the check exits 1 and names the route, the width and the overflowing element

#### Scenario: The page cannot be judged

- **WHEN** the address is missing, the page shows no text or images, or its script never yields
- **THEN** the check exits 2, says why and closes the browser

#### Scenario: Playwright or axe is missing

- **WHEN** the project has not installed one of them
- **THEN** the check prints the exact install command, installs nothing and exits 2

## REMOVED Requirements

### Requirement: Doctor verifies consumer-owned evidence for active technical profiles

**Reason**: The record only proved that its author hashed their own files correctly; it verified no test, review or rollback, and kept every active profile in `FAIL` until someone wrote 13 entries by hand.
**Migration**: None for published versions, which never shipped it. Projects following `main` may delete `.project-os/evidence/technical-profile-*.json`.
