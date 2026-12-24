## Decisions

**Un texto y dos punteros.** Codex, Cursor, OpenCode y Antigravity leen `AGENTS.md`; las fuentes, consultadas el 24 de diciembre de 2026, están en `docs/COMPATIBILITY.md`. Claude Code lo lee por su cuenta desde v2.1.277, salvo que haya un `CLAUDE.md` en la carpeta o por encima: la importación cubre ese caso y las versiones anteriores. El puntero de Copilot solo pide abrir el archivo.

**La guía es de PEOS; las reglas propias son del proyecto.** Al generar `AGENTS.md` se descartan los elementos de `.project-os/instructions.md` idénticos a los de 1.0.0, solo si queda al menos la mitad de ellos. Con menos son reglas que alguien eligió, y repetir texto viejo cuesta menos que perder una. Lo conservado lleva la viñeta de la que cuelga.

**Los permisos mandan.** Se nombran solo los `deny` que la semilla no trae: son los que la guía podría ablandar con un «pregunta antes».

**Nada que caduque.** En 2 de 2 corridas, un agente real notó que la etapa de arranque ya no era cierta y siguió sin especificación. Es indicio, no prueba. La prueba busca frases conocidas; no garantiza que otra redacción falsa se detecte.

Descartado: borrar `stage` del esquema, porque rechazaría la configuración de 1.0.0; y una máquina de etapas, porque nadie la pidió.

## Risks and rollback

Un proyecto actualizado conserva en disco su `README.md`, `openspec/config.yaml` y `.project-os/instructions.md` viejos, que son suyos y todavía hablan de la etapa de arranque. `docs/COMPATIBILITY.md` lo avisa.

Para volver atrás en un proyecto, `project-os rollback` con la transacción del `upgrade`; en este repositorio, revertir el commit.
