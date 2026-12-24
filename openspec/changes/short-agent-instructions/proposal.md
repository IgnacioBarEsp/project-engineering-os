## Why

Un proyecto nuevo recibe entre 17 y 19 KB de instrucciones por agente. La mitad es la tabla de qué soporta cada agente, que no le sirve a quien programa. El texto prohíbe elegir framework sin decir cuándo termina esa etapa, y se repite en siete archivos que Cursor, OpenCode y Copilot suman a `AGENTS.md`.

Refs [#237](https://github.com/IgnacioBarEsp/project-engineering-os/issues/237), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## What Changes

- `AGENTS.md` sembrado de 6 144 bytes como máximo, con órdenes concretas y enlaces al detalle.
- `CLAUDE.md` contiene solo `@AGENTS.md`, también en la raíz de este repositorio.
- Se retiran `OPENCODE.md`, `.opencode/project-os.md`, `.cursor/rules/project-os.mdc`, `.claude/rules/project-os.md` y `.github/instructions/project-os.instructions.md`. `.github/copilot-instructions.md` queda como puntero.
- La matriz de capacidades deja de copiarse en las instrucciones; se consulta en JSON.
- `.project-os/instructions.md` pasa a ser solo las reglas del proyecto. La guía de PEOS vive en `AGENTS.md`.
- `stage` deja de ser obligatorio y constante; la semilla ya no lo trae.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `runtime`: tamaño y reparto de las instrucciones; reglas por ruta sin archivos agregados.
- `upgrade`: retiro de las copias de 1.0.0 sin perder reglas propias.

## Impact

Cambian proyectos ya creados cuando ejecuten `upgrade` o `sync`. No cambian hooks, skills de OpenSpec, permisos ni CI. `openspec/config.yaml` conserva su texto de arranque hasta el cambio de la compuerta.
