## Decisions

**Una regla por tipo de archivo que ya existe.**

| Archivo | Qué hace |
|---|---|
| `package.json`, `.gitignore` | Suma lo que falta |
| Otra semilla del proyecto (`README.md`, lock) | No lo toca |
| Markdown de PEOS (`AGENTS.md`, `CLAUDE.md`) | Conserva tu texto y agrega su bloque al final |
| Otra ruta de PEOS (`.mcp.json`) | No la toca, deja de gestionarla y avisa |

**Insertar texto en `package.json`, no volver a serializarlo.** `JSON.stringify` conserva el orden, pero parte en varias líneas una lista como `"files": ["dist"]`. Insertar deja un diff que solo contiene lo agregado.

**Bloque marcado, no mover el texto a `.project-os/instructions.md`.** El `AGENTS.md` que genera create-next-app avisa que `next dev` vuelve a escribir su bloque; si PEOS gobernara el archivo entero, eso sería un conflicto. El bloque se reemplaza sobre bytes para no cambiar el fin de línea de lo demás.

**Sin lock nunca se crea uno.** Lo hace el gestor de paquetes del proyecto. En yarn la versión forzada va en `resolutions`; pnpm no la lee de `package.json`, así que se avisa.

**Exige el trabajo guardado en Git.** Así `git diff` muestra solo lo de PEOS. No aplica al reanudar una adopción interrumpida.

## Risks

`doctor` y `upgrade` siguen esperando `package-lock.json`. Un proyecto con pnpm, yarn o bun verá FAIL, y el comando lo avisa. `upgrade` todavía reordena `package.json`.
