## MODIFIED Requirements

### Requirement: The core and generated consumer support only declared maintained Node LTS lines
The upstream core and generated consumer SHALL declare the identical Node engine range `^22.22.0 || ^24.18.0 || ^26.13.0`. Core CI SHALL test the exact Node 22 minimum and every other supported line on Ubuntu and Windows in each pull request, and also on macOS for each commit of `main`. The release workflow SHALL stop before packing unless that run passed for the commit of the tag. The generated consumer workflow SHALL test the recommended line on those three systems and the other supported lines on Ubuntu. Runtime checks and active compatibility guidance SHALL identify Node 24 as recommended, explain that Node 20 reached EOL on 2026-04-30, and state the next dated support-policy review. A Node line SHALL NOT be included until it is LTS and a policy review approves it; its minimum SHALL NOT precede its first LTS release.

#### Scenario: Supported minimum and recommended runtimes are reported consistently
- **WHEN** the root package, generated package, doctor, CLI and compatibility guidance are inspected
- **THEN** they agree on `^22.22.0 || ^24.18.0 || ^26.13.0`
- **AND** core CI runs Node 22.22.0, 24 and 26 on Ubuntu and Windows in a pull request and on all three operating systems on `main`, and the generated consumer workflow runs Node 24 on all three and Node 22.22.0 and 26 on Ubuntu
- **PRUEBA** `test/runtime-support.test.mjs` :: manifests, lockfiles and seeded metadata declare the enforced range
- **PRUEBA** `test/runtime-support.test.mjs` :: core CI runs every line on three systems and the seeded workflow runs the recommended one

#### Scenario: A pull request does not wait for macOS (P1)
- **WHEN** core CI runs for a pull request
- **THEN** the suite runs on Ubuntu and Windows with every supported Node line and on no macOS machine
- **PRUEBA** `test/runtime-support.test.mjs` :: core CI runs every line on three systems and the seeded workflow runs the recommended one

#### Scenario: macOS stops running on main
- **WHEN** the core CI matrix no longer includes macOS for a commit of `main`, CI no longer runs for each of them, or the matrix misses a Node line or a half of the Windows suite
- **THEN** `check:workflows` fails and says which systems every Node line must run on
- **PRUEBA** `test/supply-chain.test.mjs` :: en Windows la CI corre las dos mitades de la suite con cada Node

#### Scenario: A commit that never ran on macOS cannot be released
- **WHEN** the release workflow receives a tag whose commit has no successful CI run from `main`, or it cannot ask GitHub
- **THEN** it stops before packing and says what to wait for
- **AND** `check:workflows` fails if that step is removed, moved after packing or accepts the run of a pull request
- **PRUEBA** `test/supply-chain.test.mjs` :: publicar exige la corrida de main de ese commit, la única con macOS

#### Scenario: An active file declares a different range
- **WHEN** a file outside the historical records, the app and the tests states a range other than the one the runtime check enforces
- **THEN** the test suite fails and names that file

#### Scenario: EOL or unsupported Node versions are rejected
- **WHEN** the CLI or doctor evaluates Node 20, Node 21, Node 23, Node 24 below 24.18.0, Node 25, Node 26 below 26.13.0 or Node 27
- **THEN** it reports the runtime as unsupported
- **AND** the CLI recovery names Node 20's 2026-04-30 EOL date and recommends Node 24

#### Scenario: Supported LTS versions satisfy runtime checks
- **WHEN** the CLI or doctor evaluates Node 22.22.0 or later Node 22 patches, Node 24.18.0 or later Node 24 patches, or Node 26.13.0 or later Node 26 patches
- **THEN** it reports the runtime as supported
- **AND** the generated consumer fixture contains the same engine range as the core package

#### Scenario: The support policy approaches its next review
- **WHEN** a maintainer reads the active compatibility policy
- **THEN** it states that support follows upstream Node LTS status and the minimum advances when a supported line reaches EOL
- **AND** it provides 2027-04-30, the scheduled EOL of Node 22, as the next review checkpoint, explicitly requiring confirmation of the current official schedule before changing the supported range
