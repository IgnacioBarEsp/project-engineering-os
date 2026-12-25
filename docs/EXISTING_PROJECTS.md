# Agregar PEOS a un proyecto existente

Para una web que ya tienes: Vite, Next, Astro o HTML suelto. Necesitas Git y Node 24 LTS. El comando existe
desde la versión 1.1.0 de PEOS.

Haz un commit con tu trabajo y ejecuta, en la raíz del proyecto:

```sh
npx --yes create-project-engineering-os@1.1.0 bootstrap --adopt
```

El comando aplica los cambios, dice qué archivos creó o cambió, cómo seguir y cómo deshacerlos. Para ver antes
el plan sin escribir nada, agrega `--dry-run`; con `--diff` muestra además qué líneas cambian en tus archivos.

## Qué hace con tus archivos

| Si ya tienes | PEOS |
|---|---|
| `package.json` | Agrega los scripts, `devDependencies` y `overrides` que falten. Conserva sangría, orden y fin de línea |
| Un script o versión con el mismo nombre | Conserva lo tuyo y te avisa |
| `README.md`, `package-lock.json` | No los toca. Si no existen, no los crea |
| `.gitignore` | Agrega solo `node_modules/` y las carpetas temporales de PEOS |
| `AGENTS.md`, `CLAUDE.md` u otro Markdown que PEOS también use | Conserva tu texto y agrega un bloque al final, entre `project-os:start` y `project-os:end` |
| Otra configuración que PEOS también use, como `.mcp.json` | No la toca, no la gestiona y te avisa |
| Prettier | Agrega a `.prettierignore` las rutas de PEOS |
| Comandos de OpenSpec, `package-lock.json` o hooks de tu agente | No los toca, pero los pasos de [Después](#después) sí: antes te dice cuáles y cómo devolverlos |
| Cualquier otro archivo | No lo toca |

Escribe fuera del bloque marcado: lo de dentro se regenera. Las reglas propias también pueden ir en
`.project-os/instructions.md`.

`CLAUDE.md` pasa a importar `AGENTS.md`. Si los dos repetían texto, Claude lo lee dos veces: el comando lo avisa y no
quita nada. Deja en `AGENTS.md` lo que sirve a cualquier agente y en `CLAUDE.md` solo lo de Claude.

**En GitHub empiezan a actuar cuatro cosas:**

- El workflow `Compuerta` corre tus pruebas y tu build en cada PR y en cada push a la rama principal. Con bun, agrégale
  los pasos que lo preparan.
- El workflow `project-constructor` corre en los PR que toquen archivos de PEOS o `package.json`. Con pnpm,
  yarn o bun no se agrega.
- Los issues y PR nuevos usan las plantillas de PEOS, y GitHub deja de ofrecer issues en blanco.
- Si publicas tu sitio desde la carpeta `docs/`, también se publica `docs/engineering/`.

## Después

```sh
npm install
npm run openspec:init
npm run project-os:opsx:adapt
npm run project-os:check
node .project-constructor/project-os.mjs hooks
```

**Si ya usabas OpenSpec**, `openspec:init` y `project-os:opsx:adapt` reescriben tus comandos y skills de OpenSpec, y borran
los de una versión vieja. Son archivos generados: si los editaste, pierdes esos cambios. El comando los nombra antes y
da la orden de Git que los devuelve, aparte de la de tus hooks. Úsala solo si quieres los tuyos de vuelta: descarta lo que
hayas cambiado después en esos archivos, y `project-os:check` fallará en ellos, porque les falta lo que agrega PEOS.

Las specs que ya tenías sin `## Purpose` salen en un solo aviso de `project-os:check` y no lo hacen fallar. Las que
publiques después [sí lo necesitan](SPEC_PURPOSE.md).

`npm install` actualiza tu lock; desde ahí `npm ci` funciona. `hooks` se ejecuta una vez por clon: hace que cada commit
pase por la compuerta y que tu agente reciba el pedido al empezar. Revisa con `git status` y `git diff`, y guarda todo
con un commit. Si PEOS avisa que tu `.gitignore` excluye alguna de sus carpetas, quita esa regla: sin
esos archivos, otra copia del proyecto falla.

## Con pnpm, yarn o bun

Las herramientas de PEOS necesitan un lock de npm. Para no mezclarlo con el tuyo, el comando las deja en
`.project-os/toolchain/` y a tu `package.json` solo le agrega scripts. El primer paso cambia; los demás son
iguales con tu gestor:

```sh
npm ci --ignore-scripts --prefix .project-os/toolchain
pnpm run openspec:init
pnpm run project-os:opsx:adapt
pnpm run project-os:check
```

No hace falta cambiar `pnpm-workspace.yaml`. Si Yarn usa Plug'n'Play (hay un `.pnp.cjs`), agrega esto a
`.yarnrc.yml` y ejecuta `yarn install` antes del segundo comando:

```yaml
pnpIgnorePatterns: ["./.project-os/**"]
```

Para [actualizar](ISOLATED_TOOLCHAIN.md#actualizar) hay un paso más. Todavía hay tres límites. El workflow
`project-constructor` espera `package-lock.json` en la raíz y no se agrega. La compuerta corre tus comandos con
`npm run`, y con Plug'n'Play no los encuentra. Con bun solo se probó la detección.

Si agregaste PEOS antes sin esa carpeta, prepárala según [herramientas separadas](ISOLATED_TOOLCHAIN.md).

## ESLint, Prettier y Biome

- **ESLint**: los archivos de PEOS pasan la configuración recomendada. Si tus reglas usan tipos, agrega en tu
  `eslint.config`: `globalIgnores(['.project-*'])`. Se importa de `eslint/config`.
- **Prettier**: no hay que hacer nada.
- **Biome**: PEOS no edita tu configuración. Copia en `files` la línea `includes` que imprime el comando.

Si un formateador ya cambió archivos de PEOS, `sync` y `rollback` se detienen. Recupéralos desde tu último
commit. Esto descarta lo que no hayas guardado en esas rutas:

```sh
git restore .agents .claude .codex .cursor .github .mcp.json .opencode .project-constructor .project-os docs/engineering openspec AGENTS.md CLAUDE.md opencode.json
```

Si aún no habías hecho el commit con PEOS, borra los archivos que marque `npm run project-os:sync` y
ejecútalo otra vez: los vuelve a crear. Si uno tiene texto tuyo, como `AGENTS.md`, guarda antes una copia.

## Deshacer

Usa el comando `rollback` que imprimió la adopción. Tus archivos vuelven byte a byte y los de PEOS se
retiran. Si cambiaste después alguno de ellos, se detiene sin tocar nada: guarda una copia, devuélvelo a como
quedó al adoptar y repite. Si PEOS hizo otra operación después, el mensaje dice cuál revertir primero. Si el
rollback se corta, repite el mismo comando. Hay más casos en [recuperación](RECOVERY.md).

Si usabas una OpenSpec vieja, `openspec:init` quitó su bloque de `AGENTS.md` y `CLAUDE.md`, y `rollback` se detiene por eso.
Devuélvelos primero, con el commit que dio la adopción en `git show` y solo los archivos que nombró. Se pierde lo que
hayas escrito en ellos desde entonces:

```sh
git restore --source=<commit> -- AGENTS.md CLAUDE.md
```

Si ya habías instalado, ejecuta `npm install` otra vez para limpiar el lock. `rollback` no retira lo que se
generó después. Si ya usabas OpenSpec, usa primero la orden de Git que imprimió la adopción: devuelve tus
archivos. De estas rutas, borra solo lo que no tenías antes de PEOS; `git status` lo marca como nuevo si aún no
hiciste un commit:

- `.claude/commands/opsx/`, `.cursor/commands/opsx-*`, `.github/prompts/opsx-*` y `.opencode/commands/opsx-*`
- `skills/openspec-*` dentro de `.claude`, `.codex`, `.cursor`, `.github` y `.opencode`
- `.project-constructor/`, que guarda el registro, y `.project-os/toolchain/`
- `openspec/`, solo si no escribiste specs

## Si se detiene

| Código | Qué hacer |
|---|---|
| `ADOPTION_REPO_DIRTY` | Haz commit de los archivos que nombra. Un `.env` va en `.gitignore`, no en un commit |
| `ADOPTION_ALREADY_INSTALLED` | Ya tienes PEOS: usa `upgrade`, o `sync` si cambiaste `.project-os/` |
| `ADOPTION_VERSION_PINNED` | Tu `package.json` fija otra versión de PEOS: ejecuta el `npm install` que indica, haz commit y repite |
| `CLI_OUTDATED` | Ejecutaste un PEOS más viejo que el de tu proyecto: usa el comando que indica |
| `ADOPTION_TOOLCHAIN_REQUIRED` | Prepara las [herramientas separadas](ISOLATED_TOOLCHAIN.md) y repite |
| `ADOPTION_PACKAGE_INVALID` | Corrige el JSON de `package.json` y guárdalo en UTF-8 sin BOM |
| `ADOPTION_LINK_UNSAFE`, `SYMLINK_ESCAPE`, `TARGET_COLLISION_NOT_FILE` | Reemplaza el enlace por un archivo normal, o quítalo con el `git rm` que indica |
| `ADOPTION_NAME_CASE` | Tu archivo solo difiere en mayúsculas: usa el `git mv` que indica |
| `ADOPTION_ENCODING_UNSUPPORTED` | Guarda el archivo en UTF-8 |
| `TARGET_READ_ONLY` | Permite escribir en el archivo |
| `TARGET_PARENT_NOT_DIRECTORY` | Cambia el nombre del archivo o del enlace roto: PEOS necesita una carpeta con ese nombre |
| `TARGET_PARENT_LINKED` | Una carpeta como `.claude/skills` es un enlace y Windows no deja crear nada a través de él. Ejecuta el comando que imprime: lo cambia por una copia. Guárdalo con un commit y repite |
| `TARGET_LINKED` | Llegaste al proyecto por un enlace y Windows no deja crear nada a través de él. Repite con el `--target` que imprime |
| `ROLLBACK_INCOMPLETE` | Se cortó un `rollback`: ejecuta el comando que imprime y repite |

Ninguno de estos casos escribe algo. `--dry-run` no detecta `TARGET_PARENT_LINKED` ni `TARGET_LINKED`: comprobarlo exige crear una carpeta. Si la adopción se interrumpe a medias, repite el mismo comando.

## Aprobar archivo por archivo

Las integraciones pueden pasar una lista de rutas y hashes SHA-256 con `--adopt-project-seeds <json>` o
`adoptProjectSeeds` en la API. Esa vía solo registra los archivos: no agrega scripts ni dependencias. Después
puedes ejecutar `bootstrap --adopt` para sumarlos. Quién manda en cada archivo está en el
[modelo de ownership](architecture/OWNERSHIP.md).
