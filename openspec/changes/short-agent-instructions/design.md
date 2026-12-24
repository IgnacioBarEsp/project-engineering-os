## Decisions

**Un texto y dos punteros.** Codex, Cursor, OpenCode y Antigravity leen `AGENTS.md`; las fuentes, consultadas el 24 de diciembre de 2026, están en `docs/COMPATIBILITY.md`. Claude Code lo ignora si hay un `CLAUDE.md` en la carpeta o por encima, así que se importa. El puntero de Copilot cubre las superficies que no lo leen.

**La guía es de PEOS; las reglas propias son del proyecto.** Antes iban juntas en `.project-os/instructions.md`, que `upgrade` no puede tocar. Al generar `AGENTS.md` se descartan los párrafos y viñetas idénticos a los que publicó 1.0.0; lo que la persona agregó o cambió pasa entero. El texto viejo se guarda en el paquete para compararlo.

**Una copia retirada que alguien editó es un conflicto.** Es el contrato vigente: se informa y no se escribe nada.

**Nada que caduque.** En 2 de 2 corridas, un agente real notó que la etapa de arranque ya no era cierta y siguió sin especificación. Es indicio, no prueba. La prueba busca esas frases en lo sembrado, salvo las guías del primer día y `openspec/config.yaml`.

Descartado: borrar `stage` del esquema, porque rechazaría la configuración de 1.0.0; y una máquina de etapas, porque nadie la pidió.

## Risks

Un proyecto actualizado conserva en disco el `.project-os/instructions.md` viejo. Ningún agente lo carga, pero uno que lo abra verá el texto anterior.

## Rollback

En un proyecto, `project-os rollback` con la transacción del `upgrade`. En este repositorio, revertir el commit.
