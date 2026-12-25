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
- **THEN** the test suite names the file, and the packer says to save it as UTF-8 if it is text, or which line
  `.gitattributes` needs if it is not
- **PRUEBA** `test/release-ready.test.mjs` :: todo binario versionado está declarado en .gitattributes
- **PRUEBA** `test/release-ready.test.mjs` :: empacar dice cómo declarar un binario y no pide una copia nueva
- **PRUEBA** `test/release-ready.test.mjs` :: un texto en UTF-16 se guarda en UTF-8, y con un CRLF a la vez salen los dos consejos una sola vez

### Requirement: A forgotten version fails before the tag
Repository checks SHALL compare with `package.json` every manifest, lock and documented command that repeats the package
version, and the version that heads the changelog, and SHALL name the file and the expected value. Two places are
excluded: versions written in prose, and the dated evidence in `docs/companion`. The changelog decides which commands
are valid: with entries under «Unreleased», a document other than the README may name a later version; without them,
every command SHALL name the current one. A command that only views or deprecates a version does not count.

#### Scenario: A lock or the blueprint keeps the old version (P1)
- **WHEN** `package.json` changes its version and a lock or a blueprint file does not
- **THEN** `check:package` fails with the file, the value found and the expected value
- **PRUEBA** `test/supply-chain.test.mjs` :: olvidar la versión en un lock o en el blueprint falla con el archivo y el valor esperado

#### Scenario: A document or the changelog keeps another version when releasing (P1)
- **WHEN** «Unreleased» is empty and a documented command names another version, or another version heads the
  changelog
- **THEN** `check:docs` fails with the file and the expected value
- **PRUEBA** `test/release-ready.test.mjs` :: al publicar, cada comando de los documentos nombra la versión que sale
- **PRUEBA** `test/release-ready.test.mjs` :: la versión de package.json encabeza el registro; no basta con que aparezca más abajo
- **PRUEBA** `test/release-ready.test.mjs` :: check:docs falla si se sube la versión y se olvida un documento o el registro
- **PRUEBA** `test/release-ready.test.mjs` :: check:docs mira todos los documentos salvo la evidencia fechada de Companion

#### Scenario: A document describes a feature that is not published yet (P1)
- **WHEN** «Unreleased» has entries and a guide names a later version
- **THEN** `check:docs` passes, and it still fails for an older version
- **PRUEBA** `test/release-ready.test.mjs` :: entre publicaciones un documento puede nombrar la versión que viene, no una vieja

#### Scenario: A document views or deprecates an old version (P1)
- **WHEN** a document tells the reader to run `npm view` or `npm deprecate` on an old version
- **THEN** `check:docs` accepts it, and it still rejects a command that installs that version
- **PRUEBA** `test/release-ready.test.mjs` :: consultar o retirar una versión vieja no es instalarla
