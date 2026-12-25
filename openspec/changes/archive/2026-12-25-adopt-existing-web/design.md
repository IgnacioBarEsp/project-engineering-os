## Decisions

| Archivo que ya existe | Qué hace |
|---|---|
| `package.json`, `.gitignore` | Suma lo que falta |
| `README.md`, lock | No los toca; si faltan, no los crea |
| Markdown de PEOS (`AGENTS.md`, `CLAUDE.md`) | Conserva tu texto y agrega su bloque al final |
| Otra ruta de PEOS (`.mcp.json`) | No la toca, deja de gestionarla y avisa |

- **Insertar texto en `package.json`, no volver a serializarlo.** `JSON.stringify` conserva el orden, pero parte en varias líneas una lista como `"files": ["dist"]`. Insertar deja un diff que solo contiene lo agregado.
- **Bloque marcado, no mover el texto a `.project-os/instructions.md`.** El `AGENTS.md` que genera create-next-app avisa que `next dev` vuelve a escribir su bloque; si PEOS gobernara el archivo entero, eso sería un conflicto. El bloque se reemplaza sobre bytes para no cambiar el fin de línea de lo demás.
- **Con otro gestor, herramientas aparte.** El wrapper y `doctor` exigen un lock de npm. `--adopt` activa el `toolchainRoot` que ya existe, en vez de enseñarles tres locks más.
- **Formateadores.** El bloque lleva `prettier-ignore` y las rutas de PEOS van a `.prettierignore`. La configuración de Biome, ESLint y Yarn no se edita: se imprime la línea.
- **Exige el trabajo guardado en Git.** Así `git diff` muestra solo lo de PEOS. No aplica al reanudar. Sobre un PEOS ya instalado, solo completa `package.json`; lo demás es de `upgrade`.

## Risks

Con pnpm, yarn o bun falla `upgrade` y no se siembra el workflow: esperan un lock en la raíz. El comando lo avisa; el workflow es de #233.
