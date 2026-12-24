## Decisions

- **`status` pregunta a la compuerta qué falta**; no tiene reglas propias. Siempre sale con 0. Si no cabe en 2 KB recorta primero decisiones y faltas, después el pedido, y dice cuánto dejó fuera.
- **Un solo hook para cuatro agentes.** Cursor y Copilot CLI también leen `.claude/settings.json`; un archivo propio daría el texto dos veces. El script reconoce a cada uno por los campos que envía y contesta en su formato. Codex lo recibe en `.codex/hooks.json` y Antigravity en `.agents/hooks.json`.
- **OpenCode, y todo agente que no avisa al compactar, se queda con la instrucción de `AGENTS.md`.** OpenCode solo ofrece plugins con código propio.
- **El comando del hook pasa por un alias de git.** El agente lo corre desde la carpeta donde esté, con cmd, sh o PowerShell; un alias corre siempre desde la raíz y se escribe igual en los tres.
- **Si PEOS falta, falla o tarda más de 8 s**, el hook copia el pedido tal como está escrito y dice por qué no calculó lo demás. Un worktree nuevo no tiene `node_modules`, y ahí es donde más falta hace.
- **Activar el pre-commit es un comando aparte**, porque cambia la configuración de Git de la persona. Si ya hay husky, lefthook u otros hooks no toca nada y dice qué línea agregar.
- **Workflow nuevo y del proyecto.** `--run` corre sus pruebas y su build, que pueden necesitar servicios o variables. El workflow anterior sigue igual: revisa archivos de PEOS en tres sistemas y no hace falta en cada PR.
- **`--cierre` se exige en todo PR que no sea borrador y en cada push a la rama principal.** El borrador es la señal que GitHub ya tiene para «no terminé»; ahí se revisa el alcance y se corren las pruebas. Quien trabaja sin PR ve en rojo un cambio a medias en la rama principal: es cierto.

## Límites

- Quien usa `--no-verify` o edita el workflow se salta ese control. La compuerta avisa si el workflow o el pre-commit cambian.
- El primer push de una rama principal no tiene con qué compararse y no se revisa.
- El texto llega al agente; que lo cumpla lo miden el commit y la CI.

## Rollback

Revertir el commit. En un proyecto, `git config --unset core.hooksPath` y `project-os rollback`.
