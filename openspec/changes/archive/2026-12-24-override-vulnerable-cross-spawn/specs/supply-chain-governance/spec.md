## ADDED Requirements

### Requirement: Security overrides are exact and match their lockfile

When a pinned upstream dependency resolves a transitive package with a high or critical advisory and a
corrected release exists, the root and consumer-blueprint manifests SHALL replace that transitive version
through an exact `overrides` entry whenever their lockfile resolves it. The package gate SHALL reject, for
those two manifests, an override that is not an exact version, that no locked package uses, or that any
locked copy of the package does not satisfy. An override SHALL NOT change the version of the pinned
upstream dependency or add an audit exception. The Companion lockfiles are governed by their own audit.

#### Scenario: A consumer installs the seeded lockfile

- **WHEN** a new project runs `npm ci` with the seeded manifest and lockfile
- **THEN** the installation succeeds with `cross-spawn` outside the ranges of GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f
- **AND** the local OpenSpec still reports version `1.6.0`

#### Scenario: A lockfile keeps the replaced version

- **WHEN** any copy of an overridden package in a lockfile differs from the override
- **THEN** the package gate fails and names the location, the locked version and the expected version

#### Scenario: An override is floating or unused

- **WHEN** an override declares a range or names a package absent from the lockfile
- **THEN** the package gate fails and names the override
