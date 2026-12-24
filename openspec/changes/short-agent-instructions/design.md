## Context

Lectura de `AGENTS.md`, comprobada en la documentación oficial el 24 de diciembre de 2026:

| Agente | ¿Lo lee? | Fuente |
|---|---|---|
| Codex | Sí | learn.chatgpt.com/docs/agent-configuration/agents-md |
| Cursor, hoy Grok Build | Sí, también anidado | docs.grok.com/build/agents-window/rules |
| OpenCode | Sí; `CLAUDE.md` solo si falta | opencode.ai/docs/rules |
| Antigravity | Sí; recorta a 24 000 bytes | antigravity.google/docs/rules |
| Copilot | CLI, nube, revisión en GitHub y VS Code. No el chat de GitHub.com, Visual Studio, JetBrains, Xcode ni Eclipse | docs.github.com/en/copilot/reference/custom-instructions-support |
| Claude Code | Solo si no hay `CLAUDE.md` en la carpeta ni por encima | code.claude.com/docs/en/memory |

## Decisions

**Un texto y dos punteros.** `CLAUDE.md` importa `AGENTS.md`. `.github/copilot-instructions.md` se conserva por las superficies de Copilot que no lo leen, y solo remite a él.

**La guía es de PEOS; las reglas propias son del proyecto.** Antes iban juntas en `.project-os/instructions.md`, que `upgrade` no puede tocar, así que un proyecto de 1.0.0 conservaría el texto viejo para siempre. Al generar `AGENTS.md` se descartan los párrafos y viñetas idénticos a los que publicó 1.0.0; lo que la persona agregó o cambió pasa entero. El archivo no se modifica. El texto viejo se guarda en el paquete para poder compararlo.

**Reglas por ruta sin índice.** Cada regla ya tiene su archivo con selector. El índice se cargaba siempre y no aportaba nada.

**Una copia retirada que alguien editó es un conflicto.** Es el contrato vigente: se informa, no se escribe nada y la persona decide.

Descartado: borrar `stage` del esquema, porque rechazaría la configuración de 1.0.0; y una máquina de etapas, porque nadie la pidió.

**Nada que caduque.** En 2 de 2 corridas con un agente real, este notó que la etapa de arranque ya no era cierta y siguió sin especificación. Es indicio, no prueba. Una prueba busca esas frases en todo lo sembrado, salvo las guías del primer día y `openspec/config.yaml`, que corrige otro cambio.

## Risks

Un proyecto actualizado conserva en disco el `.project-os/instructions.md` viejo. Ningún agente lo carga, pero uno que lo abra verá el texto anterior.

## Rollback

En un proyecto, `project-os rollback` con la transacción del `upgrade`. En este repositorio, revertir el commit.
