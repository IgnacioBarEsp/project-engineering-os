## Why

Un proyecto nuevo recibe entre 17 y 19 KB de instrucciones por agente. La mitad es la tabla de qué soporta cada agente. El texto prohíbe elegir framework sin decir cuándo termina esa etapa, y se repite en siete archivos. Refs [#237](https://github.com/IgnacioBarEsp/project-engineering-os/issues/237), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## What Changes

- `AGENTS.md` sembrado de 5 120 bytes como máximo. `CLAUDE.md` contiene solo `@AGENTS.md`, también en este repositorio.
- Se retiran `OPENCODE.md`, `.opencode/project-os.md`, `.cursor/rules/project-os.mdc`, `.claude/rules/project-os.md` y `.github/instructions/project-os.instructions.md`. `.github/copilot-instructions.md` queda como puntero.
- La matriz de capacidades se consulta en JSON. `.project-os/instructions.md` pasa a ser solo las reglas del proyecto. `.project-os/permissions.json` manda sobre la guía, y `AGENTS.md` nombra lo que el proyecto prohíbe.
- `stage` deja de ser obligatorio y constante, y ninguna frase sembrada caduca cuando hay código.

## Capabilities

### Modified Capabilities

- `runtime`: tamaño, reparto y vigencia de las instrucciones; reglas por ruta sin archivos agregados.
- `upgrade`: retiro de las copias de 1.0.0 sin perder reglas propias.

## Impact

Cambian proyectos ya creados cuando ejecuten `upgrade` o `sync`. No cambian hooks, permisos ni CI. En `openspec/config.yaml` solo cambia `context`; `rules` pertenece al cambio de la compuerta.
