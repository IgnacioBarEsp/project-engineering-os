## ADDED Requirements

### Requirement: A retired command says what to use instead

`freshness`, `github-plan`, `onboarding-plan`, `tool-catalog` and `tracker` SHALL exit 2 with `CLI_COMMAND_RETIRED`, whatever options they carry, naming the version that retired them and what to use instead, also with `--json`. Help and the public API SHALL NOT offer them.

#### Scenario: An old script calls a retired command (P1)
- **WHEN** a person or a script runs one of them with its former options
- **THEN** the message says that it no longer exists, since which version and what to do
- **PRUEBA** `test/retired-features.test.mjs` :: cada comando retirado dice que ya no existe, desde qué versión y qué usar (P1)
- **PRUEBA** `test/retired-features.test.mjs` :: de lo retirado no quedan código, ayuda, exports ni archivos sembrados (P1)

### Requirement: A consumer needs no GitHub board

`bootstrap` SHALL NOT seed board columns or labels, and `doctor` SHALL report `github.project` as `SKIP` in a consumer without `.project-os/github/product-os.json`. The upstream SHALL still fail without it.

#### Scenario: Project without a board (P1)
- **WHEN** `doctor` inspects a consumer that has no board manifest
- **THEN** it reports `SKIP` and asks for nothing
- **PRUEBA** `test/doctor.test.mjs` :: doctor no pide el tablero de GitHub a un proyecto que no lo tiene (P1)

## MODIFIED Requirements

### Requirement: Upstream doctor failures have an issue-backed exact baseline

The upstream repository SHALL keep a versioned baseline of accepted doctor failures. The baseline checker
SHALL run the read-only doctor against the current repository and SHALL compare the complete set of live
`FAIL` check IDs and profiles with the baseline. Every baseline entry SHALL identify a positive tracking
issue. `npm run check` SHALL fail when a live failure is absent from the baseline, a baseline entry still
fails after being removed, a baseline row no longer corresponds to a live failure, or the GitHub Project
receipt is missing, expired, altered or foreign. The check SHALL NOT query GitHub or mutate the baseline.

#### Scenario: The live doctor matches the accepted baseline

- **WHEN** the upstream doctor returns exactly the issue-backed failures in the baseline
- **THEN** the baseline gate passes
- **AND** it reports that the observation was read-only and offline

#### Scenario: A new doctor failure appears

- **WHEN** the doctor adds a `FAIL` whose check ID/profile pair is absent from the baseline
- **THEN** `npm run check` fails and names the new check and its cause
- **AND** the baseline is not automatically extended

#### Scenario: An unresolved failure is removed from the baseline

- **WHEN** a baseline entry is removed while the doctor still reports that failure
- **THEN** the exact-set comparison fails
- **AND** it explains that the doctor result must be fixed before retiring the baseline entry

#### Scenario: A baseline entry is stale or ambiguous

- **WHEN** an entry duplicates another ID, omits its issue reference, or no longer appears as a live failure
- **THEN** validation fails closed and identifies the invalid or obsolete entry

#### Scenario: The GitHub Project receipt stops being valid (P1)

- **WHEN** the receipt is missing, expired, altered or belongs to another Project
- **THEN** `npm run check` fails and says why
- **PRUEBA** `test/upstream-doctor-baseline.test.mjs` :: un recibo de GitHub Project ausente, vencido, alterado o ajeno sigue fallando sin el comando freshness (P1)

### Requirement: The upstream GitHub Project receipt declares a bounded fixed renewal procedure

The upstream `github.project` receipt SHALL contain a config-bound PASS, canonical `issuedAt` and
`expiresAt`, and the exact read-only GitHub Project view command used to regenerate it. The validity window
SHALL be positive and at most 180 days. `doctor` SHALL validate those fields, the size and the location of
the receipt, but SHALL NOT run the command or claim it proves access after `expiresAt`.

#### Scenario: The current manual smoke matches the declared Project

- **WHEN** a person runs the fixed read-only Project view and verifies the configured owner and title
- **THEN** they may record a minimal receipt with the observed timestamp and the bounded expiry
- **AND** the receipt contains no token or issue/item content

#### Scenario: The receipt has a wrong, missing or overlong renewal command

- **WHEN** `doctor` validates an upstream GitHub Project receipt whose renewal command is not the fixed
  read-only command
- **THEN** `github.project` remains `FAIL` with an actionable cause
- **AND** neither doctor nor CI attempts to execute it
- **PRUEBA** `test/doctor.test.mjs` :: el recibo de GitHub Project del upstream rechaza forma, fechas, secreto, comando y enlace fuera de lo fijo

#### Scenario: Doctor validates an expired or current receipt

- **WHEN** doctor inspects a structurally valid receipt with current or expired `expiresAt`
- **THEN** it reports only the validity result for the configured Project
- **AND** the receipt and target files remain byte-for-byte unchanged

## REMOVED Requirements

### Requirement: GitHub plans report actual provenance and target governance
**Reason**: `github-plan` se retira: solo imprimía columnas y etiquetas.
**Migration**: crea el tablero en GitHub, o pídeselo a tu agente con tu permiso.

### Requirement: Freshness reports include expiry-bound receipts and tool decisions
**Reason**: `freshness` se retira con el catálogo que revisaba.
**Migration**: `doctor` y `npm run check:upstream-doctor` revisan el recibo; `npm outdated`, las dependencias.
