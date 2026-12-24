## Why

La compuerta de #241 existe y nadie la corre. El proyecto sembrado no trae hooks y su CI solo mira archivos de PEOS: un PR que solo toca `src/` no la dispara. Tras compactar o abrir otra sesión, el agente pierde lo que se le pidió, lo que falta y lo que ya se rechazó.

Refs [#233](https://github.com/IgnacioBarEsp/project-engineering-os/issues/233), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «Sigo olvidando especificaciones que le di»
- P2: «se mete lo que quiere»
- P3: «Que sean útiles y que no estorben»

## Alcance

- `src/status.mjs`, `src/hooks.mjs`, `src/cli.mjs`
- `blueprint/manifest.json`, `blueprint/core/DECISIONES.md`, `blueprint/core/AGENTS.md`, `blueprint/core/githooks`
- `blueprint/core/harness/claude/settings.json`, `blueprint/core/harness/codex/config.toml`, `blueprint/core/harness/antigravity/hooks.json`
- `blueprint/core/project-constructor/project-os.mjs`, `blueprint/core/github/workflows/project-os-gate.yml`
- `test/status.test.mjs`, `test/hooks.test.mjs`

## Capabilities

### New Capabilities

- `request-delivery`: qué recibe el agente al empezar y tras compactar, y dónde se corre la compuerta.

## Impact

Un proyecto existente recibe todo con `upgrade`, salvo el pre-commit, que se activa con `project-os hooks`. Codex pide aprobar el hook una vez. Bloquear la fusión exige marcar el check como obligatorio en GitHub. Sin dependencias nuevas.
