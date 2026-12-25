## Why

Adoptar PEOS en un proyecto con reglas propias le pisa los comandos de OpenSpec, le da a Claude el mismo texto dos veces, deja `project-os:check` en rojo por specs viejas y puede entregar una decisión al revés.

Refs [#265](https://github.com/IgnacioBarEsp/project-engineering-os/issues/265), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»
- P2: «modo telegráfico […] para ahorrar tokens»
- P3: «Sigo olvidando especificaciones que le di»

## Alcance

- `src/adoption.mjs`, `src/opsx-check.mjs`
- `test/adopt-keeps-owner.test.mjs`, `test/hooks.test.mjs`
- `blueprint/core/DECISIONES.md`, `blueprint/core/docs/engineering/SDD_WORKFLOW.md`, `blueprint/core/github/workflows/project-constructor.yml`
- `docs/EXISTING_PROJECTS.md`, `docs/SPEC_PURPOSE.md`, `CHANGELOG.md`

## What Changes

- Antes de los pasos que faltan, `bootstrap --adopt` nombra cada archivo tuyo que van a reescribir o borrar y da la orden de Git que lo devuelve. También avisa si `CLAUDE.md` repite `AGENTS.md`.
- Las specs anteriores a PEOS sin `Purpose` salen en un solo aviso. Cuáles son lo dice Git, sin un archivo nuevo; por eso el workflow sembrado trae la historia completa.
- En `DECISIONES.md`, «Vigentes» pasa al final. `SDD_WORKFLOW.md` archiva con `--yes` y anuncia el `Purpose`.

## Criterios

- Los cinco del issue #265.

## Qué no

- Borrar ni fusionar archivos del dueño, cambiar el formato de OpenSpec o tocar el Companion.
- Reordenar un `DECISIONES.md` que ya existe: es de su dueño.
