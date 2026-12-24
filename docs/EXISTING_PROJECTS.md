# Agregar PEOS a un proyecto existente

Para una web que ya tienes: Vite, Next, Astro o HTML suelto. Necesitas Git y Node 24 LTS. El comando existe
desde la versión 1.1.0 de PEOS.

Haz un commit con tu trabajo y ejecuta, en la raíz del proyecto:

```sh
npx --yes create-project-engineering-os@1.1.0 bootstrap --adopt
```

El comando muestra lo que cambia, lo aplica y te dice cómo seguir y cómo deshacerlo. Para ver el plan sin
escribir nada, agrega `--dry-run`.

## Qué hace con tus archivos

| Si ya tienes | PEOS |
|---|---|
| `package.json` | Agrega los scripts, `devDependencies` y `overrides` que falten. Conserva sangría, orden y fin de línea |
| Un script o versión con el mismo nombre | Conserva lo tuyo y te avisa |
| `package-lock.json` | No lo toca. Si no existe, no lo crea |
| `.gitignore` | Agrega solo `node_modules/` y las carpetas temporales de PEOS |
| `AGENTS.md`, `CLAUDE.md` u otro Markdown que PEOS también use | Conserva tu texto y agrega un bloque al final, entre `project-os:start` y `project-os:end` |
| Otra configuración que PEOS también use, como `.mcp.json` | No la toca, no la gestiona y te avisa |
| Cualquier otro archivo | No lo toca |

Escribe fuera del bloque marcado: lo de dentro se regenera. Las reglas propias también pueden ir en
`.project-os/instructions.md`.

## Después

```sh
npm install
npm run openspec:init
npm run project-os:opsx:adapt
npm run project-os:check
```

`npm install` actualiza tu lock; desde ahí `npm ci` funciona. Revisa todo con `git diff` y haz commit.

**Con pnpm, yarn o bun**, usa el comando de instalación que imprime PEOS. Todavía hay un límite: `doctor` y
`upgrade` esperan `package-lock.json` y fallan sin él. En pnpm, agrega además esto a `pnpm-workspace.yaml`:

```yaml
overrides:
  cross-spawn: 7.1.2
allowBuilds:
  "@fission-ai/openspec": true
```

## Deshacer

Usa el comando `rollback` que imprimió la adopción. Tus archivos vuelven byte a byte y los de PEOS se
retiran. Si editaste después alguno de los que PEOS cambió, se detiene sin tocar nada; consulta
[recuperación](RECOVERY.md). Solo queda el registro en `.project-constructor/transactions/`, que Git ignora.

Si ya habías instalado, ejecuta `npm install` otra vez para limpiar el lock. Los archivos que creó
`openspec:init` no son parte de la adopción: `git status` los muestra y los puedes borrar.

## Si se detiene

| Código | Qué hacer |
|---|---|
| `ADOPTION_REPO_DIRTY` | Haz commit de tus cambios |
| `ADOPTION_PACKAGE_INVALID` | Corrige el JSON de `package.json` y guárdalo en UTF-8 sin BOM |
| `ADOPTION_LINK_UNSAFE`, `SYMLINK_ESCAPE`, `TARGET_COLLISION_NOT_FILE` | Reemplaza el enlace por un archivo normal |
| `ADOPTION_ENCODING_UNSUPPORTED` | Guarda el archivo en UTF-8 |

Ninguno de estos casos escribe algo. Si la adopción se interrumpe a medias, repite el mismo comando.

## Aprobar archivo por archivo

Las integraciones pueden pasar una lista de rutas y hashes SHA-256 con `--adopt-project-seeds <json>` o
`adoptProjectSeeds` en la API. Esa vía solo registra los archivos: no agrega scripts ni dependencias.
Quién manda en cada archivo está en el [modelo de ownership](architecture/OWNERSHIP.md).
