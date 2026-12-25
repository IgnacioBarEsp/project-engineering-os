## Decisions

- **`status` pregunta a la compuerta qué falta**; no tiene reglas propias. Siempre sale con 0. Si no cabe en 2 KB cede primero lo que no es el pedido, después acorta los pedidos por el medio y luego deja alguno fuera. Siempre dice cuánto falta y qué archivo leer.
- **Las reglas de la persona salen siempre y son lo último que se recorta.** Las que dice de pasada dentro de un pedido se pierden en la siguiente conversación: `AGENTS.md` pide anotarlas en el momento. Una lista de más de 700 letras pierde antes las más viejas, para que quepa también el pedido.
- **Con un solo cambio abierto se muestra siempre entero**, aunque la compuerta no vea trabajo: en la rama principal, tras cada commit, no lo ve. Con varios y ninguno en marcha, se listan y se pregunta cuál toca. En esa rama, **`/goal` compara desde antes del cambio** con `--base`. Es la única forma de que termine sin cambiar la compuerta. Solo mira commits, y el texto lo dice. Siempre nombra un cambio con `--cambio`: `--cierre` solo pasa si aún no hay código.
- **`/goal` y activar el pre-commit son para la persona**: salen en `status`, no en el texto del agente (`status --sesion`).
- **Un solo hook para cuatro agentes.** Cursor y Copilot CLI también leen `.claude/settings.json`; un archivo propio daría el texto dos veces. El script reconoce a cada uno por los campos que envía y contesta en su formato. Codex lo recibe en `.codex/hooks.json` y Antigravity en `.agents/hooks.json`. OpenCode, que solo ofrece plugins con código propio, y todo agente que no avisa al compactar se quedan con la instrucción de `AGENTS.md`.
- **El comando del hook pasa por un alias de git.** El agente lo corre desde la carpeta donde esté, con cmd, sh o PowerShell; un alias corre siempre desde la raíz y se escribe igual en los tres.
- **Si PEOS falta, falla o tarda más de 8 s**, el hook copia las reglas y el pedido tal como están escritos y dice por qué no calculó lo demás. Se apaga con `git config project-os.sesion false`, que no cambia archivos y deja `sync --check` en orden. Un worktree nuevo no tiene `node_modules`: ahí el commit pasa con un aviso y lo revisa la CI.
- **Activar el pre-commit es un comando aparte**, porque cambia la configuración de Git de la persona. Si detecta otro gestor de hooks no cambia `core.hooksPath` y dice qué línea agregar, nunca en un archivo generado.
- **Workflow nuevo y del proyecto.** `--run` corre sus pruebas y su build, que pueden necesitar servicios o variables. El workflow anterior sigue igual: revisa archivos de PEOS en tres sistemas y no hace falta en cada PR.
- **`--cierre` se exige solo en un PR que no sea borrador.** El borrador es la señal que GitHub ya tiene para «no terminé». En un borrador y en un push a la rama principal se revisa el alcance y se corren las pruebas; el push se repite tras fusionar porque cubre a quien trabaja sin PR.

## Límites

- Quien usa `--no-verify` o edita el workflow se salta ese control. La compuerta avisa si el workflow o el pre-commit cambian.
- El primer push de una rama principal y un push forzado no se revisan: no tienen con qué compararse. Con pnpm, yarn o bun, la persona agrega al workflow el paso que instala sus dependencias. El texto llega al agente; que lo cumpla lo miden el commit y la CI.

## Rollback

Revertir el commit. En un proyecto, `git config --unset core.hooksPath` y `project-os rollback`.
