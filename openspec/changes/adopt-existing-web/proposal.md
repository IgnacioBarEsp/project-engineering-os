## Why

El camino normal de una web es que el proyecto ya exista. Hoy sumarle PEOS exige escribir a mano un JSON con hashes; sin lock previo siembra el de otro proyecto y `npm ci` falla con `EUSAGE`; y al terminar no queda ningún script `project-os:*`. Refs [#234](https://github.com/IgnacioBarEsp/project-engineering-os/issues/234), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## What Changes

- `bootstrap --adopt` muestra el plan y adopta en un paso.
- `package.json` recibe los scripts, `devDependencies` y `overrides` que le falten. Lo demás no se reescribe.
- Un proyecto con su propio `package.json` nunca recibe `package-lock.json`, por ninguna vía.
- Un Markdown propio en una ruta de PEOS conserva su texto y recibe un bloque marcado.
- Con pnpm, yarn o bun, las herramientas van en `.project-os/toolchain/` y la raíz solo recibe scripts.
- `rollback` retira las carpetas que creó la adopción y acepta fines de línea convertidos por Git.

## Capabilities

### Modified Capabilities

- `project-seed-adoption`: adopción en un paso, sin lock ajeno, con texto propio conservado.

## Impact

Cambian `src/adoption.mjs`, `src/plan.mjs`, `src/preflight.mjs`, `src/commands.mjs`, `src/transaction.mjs`, `src/doctor.mjs`, `src/opsx-check.mjs`, `src/diff.mjs`, `src/cli.mjs`, los dos módulos sembrados y las guías. La lista de hashes sigue funcionando: la usan la API y el Companion. No cambia el formato del estado.
