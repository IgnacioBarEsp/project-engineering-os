## Why

Con `- No tocar: src/legado/**` en el alcance, el agente toca esa carpeta y `project-os gate` dice PASA, porque `src/**` la cubre. La compuerta lee la línea, avisa que «no cuenta» y la ignora.

Refs [#256](https://github.com/IgnacioBarEsp/project-engineering-os/issues/256), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «se mete lo que quiere»
- P2: «Que sean útiles y que no estorben»

## Alcance

- `src/gate.mjs`, `src/readiness.mjs`, `src/cli.mjs`
- `test/gate.test.mjs`, `test/readiness.test.mjs`, `test/status.test.mjs`
- `blueprint/core/AGENTS.md`, `blueprint/core/openspec/config.yaml`, `docs/CLI_GUIDE.md`, `CHANGELOG.md`
- No tocar: `blueprint/manifest.json`

## What Changes

- La compuerta lee las rutas que el alcance prohíbe. Crear, editar, borrar o mover algo ahí sale con 3 y cita la línea.
- Quitar o aflojar esa línea se nota como un pedido borrado.
- La guía sembrada dice cómo escribirla, en una frase.

## Criterios

- Con esa línea, un cambio en `src/legado/` lo decide la persona, también después del commit con `--cambio`. En `--staged` y en la CI es un aviso.
- El trabajo normal sigue en 0, sin avisos nuevos.
- Una línea sin ruta, o que no se entiende, sigue siendo un aviso.

## Qué no

- Interpretar frases sin ruta, ni las de `DECISIONES.md` o `## Qué no`.
- Un archivo o un formato nuevos.
