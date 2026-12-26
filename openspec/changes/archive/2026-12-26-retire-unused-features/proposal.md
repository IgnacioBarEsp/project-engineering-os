## Why

Cinco funciones suman 2.971 líneas de `src/` (una de cada cinco) y ninguna aparece en el camino normal: cuestionario inicial (`onboarding-plan`), tableros remotos (`tracker`), plan de GitHub (`github-plan`), catálogo de herramientas (`tool-catalog`) y vigencia de fuentes (`freshness`). Y las diez historias de arranque, que sí sirven, estaban en un JSON que nadie lee: solo se contaba que fueran diez.

Refs [#286](https://github.com/IgnacioBarEsp/project-engineering-os/issues/286), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor respondió «Sí, quítalas» a «¿Quito esas cinco funciones de PEOS, o las dejo?» y «Sí, así» a «¿Conservo las diez historias de arranque y quito solo los tableros?» el 25 de diciembre de 2026.

## Pedido
- P1: «Sí, quítalas»
- P2: «Sí, así»

## Alcance
- `src/`, `schema/`, `scripts/`, `test/`, `docs/`, `blueprint/`, `config/npm-package-allowlist.json`
- `openspec/specs/adaptive-onboarding/spec.md`, `openspec/specs/runtime/spec.md`, `openspec/specs/tool-catalog/`, `package.json`, `README.md`, `CHANGELOG.md`
- No tocar: `apps/companion/`
- No tocar: `.project-os/`

## What Changes
- **BREAKING** Se van los cinco comandos, sus opciones, su código, sus esquemas, sus documentos y sus exports. Quien los escriba recibe `CLI_COMMAND_RETIRED` con qué usar.
- Dejan de sembrarse el catálogo, `product-os.json` (columnas y etiquetas), el prompt router y las plantillas de issue `discovery.yml` y `epic.yml`: pedían etiquetas que ya nadie crea, y una historia que se construye entra por `change.yml` o por `## Pedido`.
- Las diez historias pasan a `.project-os/historias.md`, en palabras sencillas, y `AGENTS.md` dice cómo usarlas en un proyecto vacío. El JSON desaparece.
- `upgrade` borra lo que usaban si sigue como PEOS lo dejó, con la regla de #287. Lo editado y lo que la persona creó se queda, y una línea dice qué sobra.
- La capability `tool-catalog` se borra entera, con sus ocho requisitos: OpenSpec 1.6.0 no sabe archivar una capability que se queda vacía.
- La detección de claves escritas en `mcp.json`, que vivía en `src/tool-catalog.mjs`, pasa a `src/harness.mjs`, que es quien la usa.
- El envío de deuda deja de depender de `product-os.json`; `doctor` no pide un tablero a quien no lo tiene, y la validación estricta del recibo de este repositorio pasa de `freshness` a `doctor`.

## Criterios
- Ningún comando, ayuda, export, documento ni archivo sembrado nombra lo retirado, salvo el mensaje que lo explica.
- `AGENTS.md` sembrado pesa 5120 bytes como máximo y no tiene enlaces rotos.
- Una siembra real de 1.0.0 se actualiza sin perder lo editado, y `rollback` devuelve cada byte.

## Qué no
- Quitar el envío de deuda, Prompt 00, Prompt 01, `change.yml` ni ninguna de las diez historias.
- Un comando, un cuestionario o un archivo de estado nuevos.
- Recortar otras semillas: eso es #287, y este cambio va encima.
