## ADDED Requirements

### Requirement: Every pull request rehearses the release package
CI SHALL pack and smoke-test the release without publishing it, in one job that `CI / required` depends on. Every
versioned binary SHALL be declared in `.gitattributes`.

#### Scenario: A pull request would break packing (P1)
- **WHEN** a pull request leaves the repository in a state the release packer rejects
- **THEN** a job required by `CI / required` fails before any tag exists
- **PRUEBA** `test/release-ready.test.mjs` :: la CI empaca la release en cada PR, en un solo trabajo exigido

#### Scenario: A binary is added without declaring it (P1)
- **WHEN** a versioned binary is governed by `eol=lf`
- **THEN** the test suite names the file, and the packer says which line `.gitattributes` needs
- **PRUEBA** `test/release-ready.test.mjs` :: todo binario versionado está declarado en .gitattributes
- **PRUEBA** `test/release-ready.test.mjs` :: empacar dice cómo declarar un binario y no pide una copia nueva

### Requirement: A forgotten version fails before the tag
Repository checks SHALL compare with `package.json` every place that repeats the package version, and SHALL name the
file and the expected value. The changelog decides which commands are valid: with entries under «Unreleased», a
document other than the README may name a later version; without them, every command SHALL name the current one.

#### Scenario: A lock or the blueprint keeps the old version (P1)
- **WHEN** `package.json` changes its version and a lock or a blueprint file does not
- **THEN** `check:package` fails with the file, the value found and the expected value
- **PRUEBA** `test/supply-chain.test.mjs` :: olvidar la versión en un lock o en el blueprint falla con el archivo y el valor esperado

#### Scenario: A document or the changelog keeps another version when releasing (P1)
- **WHEN** «Unreleased» is empty and a documented command names another version, or the changelog lacks the current one
- **THEN** `check:docs` fails with the file and the expected value
- **PRUEBA** `test/public-guidance.test.mjs` :: al publicar, cada comando de los documentos nombra la versión que sale
- **PRUEBA** `test/public-guidance.test.mjs` :: check:docs falla si se sube la versión y se olvida un documento o el registro
- **PRUEBA** `test/public-guidance.test.mjs` :: check:docs mira todos los documentos salvo la evidencia fechada de Companion

#### Scenario: A document describes a feature that is not published yet (P1)
- **WHEN** «Unreleased» has entries and a guide names a later version
- **THEN** `check:docs` passes, and it still fails for an older version
- **PRUEBA** `test/public-guidance.test.mjs` :: entre publicaciones un documento puede nombrar la versión que viene, no una vieja
