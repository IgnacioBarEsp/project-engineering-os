# Compatibilidad

Aquí puedes comprobar dónde se prueba el paquete y qué representa realmente cada agente. “Documented” o
“unsupported” describe una degradación visible; nunca se cuenta como soporte nativo.

**Úsala si:** eliges agente, sistema operativo, versión de Node o investigas una diferencia entre entornos.

## Sistemas y runtime

Esta tabla corresponde al **núcleo CLI**, no al instalador. Companion se distribuye para Windows x64,
incluye su runtime de aplicación y administra herramientas adicionales cuando corresponde al proyecto.
No exige al usuario instalar el Node de esta tabla. [Estado de entregas en GitHub](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/PROJECT_STATUS.md).

| Sistema | Node probado en CI | Contrato |
|---|---|---|
| Ubuntu | 22.22.0, 24.x, 26.x | suite, fixture y tarball |
| Windows | 22.22.0, 24.x, 26.x | misma CLI sin dependencia Bash |
| macOS | 22.22.0, 24.x, 26.x | misma CLI y rutas portables; se prueba al integrar en `main` y antes de publicar, no en cada PR |

Rango soportado: `^22.22.0 || ^24.18.0 || ^26.13.0`. Node 24 LTS es la línea recomendada y `.nvmrc` fija
24.18.0. La versión 1.0.0 no acepta Node 26; las posteriores sí.

| Línea | Estado | Fin de vida | Por qué empieza ahí |
|---|---|---|---|
| 22 | Maintenance LTS | 2027-04-30 | 22.22.0 es una entrega de seguridad de enero de 2026 y la CI la prueba exacta |
| 24 | Maintenance LTS | 2028-04-30 | 24.18.0 es la versión de `.nvmrc`, con la que se desarrolla el núcleo |
| 26 | Active LTS | 2029-04-30 | 26.13.0 es la primera versión LTS de la línea; las anteriores eran Current |

El soporte sigue las líneas LTS mantenidas por el proyecto Node.js: una línea entra cuando ya es LTS y el
mínimo avanza cuando una línea soportada llega a EOL. Node 20 llegó a EOL el 2026-04-30. Estas fechas se
consultaron el 2026-12-24. La próxima revisión es el 2027-04-30, fin de vida previsto de Node 22; confirma
el [calendario oficial](https://github.com/nodejs/Release#release-schedule) antes de cambiar el rango. También
se consultan [las líneas y versiones soportadas](https://nodejs.org/en/about/previous-releases) y
[la política EOL](https://nodejs.org/en/about/eol). La detección automática de frescura se lleva por #158.

npm es el único package manager garantizado en v1.

### Migrar desde Node 20

Antes de instalar el núcleo 1.0.0 o posterior, cambia el runtime local y el de CI a una versión del rango
soportado; se recomienda Node 24. Actualiza `.nvmrc` y la matriz de tu repositorio si las mantienes. No hay
migración de datos: con un runtime fuera de rango npm avisa y la CLI se detiene. Las versiones publicadas
anteriores siguen siendo inmutables, pero Node 20 no recibe parches de seguridad desde su fecha EOL.

## Harnesses

Las [reglas por carpeta](PATH_RULES.md) conservan sus patrones en tres colecciones generadas. Codex y
OpenCode las consultan desde `AGENTS.md`; las señales de ejecución siguen siendo independientes.

| Harness | Instrucciones | Path rules | Skills | Permisos | MCP |
|---|---|---|---|---|---|
| Claude Code | native | generated | native | documented | native |
| Codex | native | documented | native | documented | native |
| Cursor | native | generated | native | documented | native |
| GitHub Copilot | generated | generated | native | documented | generated |
| OpenCode | native | documented | native | documented | native |

`native` describe **lo que el constructor escribe**: la ruta y el formato que la documentación oficial del
agente declara para esa capacidad, probado por una fixture offline. No afirma que un agente haya cargado el
archivo. Config presente, proceso iniciado, tool listing y smoke autenticado son cuatro señales distintas y
la matriz las registra por separado; `documented` y `unsupported` nunca se cuentan como paridad nativa.

Ninguna señal de runtime está verificada en esta versión. Verificarlas exigiría instalar el agente del
proveedor y autenticar un modelo, y eso no cabe en una CI offline ni en el alcance neutral del núcleo. Cada
una tiene su propio receipt opt-in bajo `.project-constructor/evidence/`.

## Qué elegir

`AGENTS.md` es el único archivo con instrucciones y pesa 5 KB como máximo al crearse. La matriz completa,
con sus fuentes, está en [este repositorio](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/test/fixtures/harness-matrix/harness-capabilities.json); un proyecto no
la recibe. Las reglas por ruta y las skills solo se escriben cuando el proyecto declara o activa una.

- Claude Code recibe un `CLAUDE.md` que solo importa `AGENTS.md`. Desde v2.1.277 lo lee por su cuenta si no
  hay `CLAUDE.md` ni `CLAUDE.local.md` en la carpeta o por encima; el de usuario y el administrado no
  cuentan. La importación cubre los demás casos. Sus skills y MCP van en rutas propias.
- Codex recibe `AGENTS.md`, la skill compartida y `.codex/config.toml`. Codex solo lee el `config.toml` de
  proyecto en proyectos confiados: sin esa confianza el archivo existe y no se aplica.
- Cursor lee `AGENTS.md` y recibe reglas por ruta, skill compartida y MCP. En la terminal carga además,
  completos y en cada sesión, los `.claude/rules/*.md`. Un proyecto nuevo no trae ninguno.
- GitHub Copilot lee `AGENTS.md` en la CLI, la nube, la revisión de código y VS Code. El chat de GitHub.com,
  Visual Studio, JetBrains, Xcode y Eclipse no lo lee, así que `.github/copilot-instructions.md` le pide
  abrirlo; no lo carga, y GitHub no documenta que lo siga. Por eso la celda es `generated`. Su MCP es `generated` porque las superficies
  divergen: Copilot CLI sí lee `.mcp.json` del repositorio, pero el agente en la nube y la revisión de
  código solo se configuran en la interfaz de settings, sin archivo versionado.
- OpenCode lee `AGENTS.md` y recibe la skill compartida y MCP nativos.

Un subagente no siempre recibe esa guía. En Claude Code, [los de explorar y planear empiezan sin
ella](https://code.claude.com/docs/en/sub-agents); los demás agentes no documentan si se la pasan. Por eso `AGENTS.md`
pide pasarles la regla de hablar breve.

Fuentes de lectura de `AGENTS.md`, consultadas el 2026-12-24:
[Codex](https://learn.chatgpt.com/docs/agent-configuration/agents-md),
[Cursor](https://docs.grok.com/build/agents-window/rules), [OpenCode](https://opencode.ai/docs/rules),
[Copilot](https://docs.github.com/en/copilot/reference/custom-instructions-support),
[Antigravity](https://antigravity.google/docs/rules) y
[Claude Code](https://code.claude.com/docs/en/memory).

### Actualizar un proyecto creado con 1.0.0

`upgrade --check` nombra cada archivo que crea, cambia, borra o conserva; con `--diff` muestra también el contenido.
Al aplicar se ponen al día, además, los comandos de OpenSpec de tus agentes. No están en ese plan: el check lo avisa y
dice en qué carpetas. Si falta `npm ci`, quedan pendientes y la salida dice en qué paso hacerlo.

Con npm y las herramientas en la raíz, `upgrade --apply` fija la versión en `package.json` y su lock, y termina pidiendo
`npm ci`. Si van en [una carpeta aparte](ISOLATED_TOOLCHAIN.md#actualizar), o la raíz usa pnpm, yarn o bun, y falta
alguna, se detiene antes de escribir y da el comando. Hasta que instales la versión nueva, `hooks`, `status` y `gate`
fallan con el comando que falta y ningún commit se revisa: si ya habías ejecutado `hooks`, cada commit lo avisa;
viniendo de 1.0.0, que no lo traía, pasa en silencio. Después de `rollback` hay que volver a instalar: también lo dice.

Desde 0.1.x los pasos son los mismos. Si a tus agentes les faltan archivos de OpenSpec, la salida pide además
`npm run openspec:init`.

`upgrade` retira `OPENCODE.md`, `.opencode/project-os.md`, `.cursor/rules/project-os.mdc`,
`.claude/rules/project-os.md` y `.github/instructions/project-os.instructions.md` si nadie los editó. Si
alguno tiene cambios, se detiene sin escribir nada y lo nombra. Pasa tu texto a `.project-os/instructions.md`,
borra ese archivo y repite. Vale también para `AGENTS.md` y `CLAUDE.md`.

`README.md` se renueva si sigue como lo sembró PEOS. Si lo editaste, no se toca, igual que las demás semillas que ya son
tuyas, salvo las dos que se nombran abajo. Si todavía dicen que el proyecto está en arranque, corrígelas a mano.

`.project-os/instructions.md` no se modifica. `AGENTS.md` toma de ahí solo lo que agregaste o cambiaste
respecto de la guía de 1.0.0, y para reconocerla necesita que quede al menos la mitad: con menos, pasa el
archivo entero. Puedes borrar de ese archivo el texto original cuando quieras.

1.0.0 sembraba 90 archivos y ahora son 45 como máximo. `upgrade` se lleva los que ya no hacen falta: esquemas,
copias del manifiesto y de la matriz, guías de `docs/engineering/`, plantillas, las reglas de ejemplo y la skill inactiva.
Lo que hayas editado se queda y pasa a ser tuyo. También lo que nombra un archivo tuyo, como una prueba, un script o un
enlace: la salida dice cuál, y puedes borrarlo si ya no te sirve. No ve un comodín como `docs/engineering/*.md` ni un archivo
que Git ignora. Las instrucciones viejas para un agente y el workflow que sigue se van siempre; si algo tuyo los nombra, la
salida da la orden que los recupera.

**Si exiges controles en GitHub, mira esto antes de aplicar.** `.github/workflows/project-constructor.yml` también se va y
lo que revisaba lo hace «Compuerta». Un control obligatorio que ya no corre deja tus PR esperando para siempre: en
**Settings**, en **Branches** o en **Rules**, quita «Constructor advisory» y «Advisory signal contract» de los obligatorios y
marca «Compuerta». El check te lo recuerda.

También retira los esquemas, los ejemplos y la guía de readiness. `.project-os/readiness-policy.json` se queda,
pero ya no se lee. Si lo borras, ejecuta después `node .project-constructor/project-os.mjs sync --target .`;
sin eso, `sync --check` falla.

También se va lo que usaban los comandos que dejaron de existir en la 2.0.0 (`onboarding-plan`, `tracker`, `github-plan`,
`tool-catalog` y `freshness`), con la misma regla: lo editado se queda. La salida dice en una línea qué órdenes de
`package.json` ya no llaman a nada y qué archivos tuyos nadie lee, como `.project-os/onboarding-state.json`; PEOS no los
borra. Las historias para empezar solo vienen en proyectos nuevos. Si habías borrado `.project-os/github/product-os.json`
para no enviar la deuda a GitHub, sigue apagada: `debt sync` lo dice y explica cómo encenderla.

`openspec/config.yaml` y `.project-os/openspec-ownership.json` pedían `TLDR.md`, `brownfield-baseline.md` y
`readiness.json`, que ya no hacen falta. Si no los editaste, `upgrade` los renueva junto con los comandos de
OpenSpec de tus agentes. Si los editaste, no los toca: al final dice qué líneas quitar. `rollback` lo devuelve todo. Si
después cambiaste alguno de esos comandos, se queda como lo dejaste y la salida lo nombra.

### Avisos de seguridad al actualizar

OpenSpec 1.6.0 usa `cross-spawn` y `zod`, y las versiones que instalaba PEOS 1.0.0 tienen avisos de seguridad: `npm audit`
da 1 alto y 2 críticos. Un proyecto nuevo recibe las corregidas, y con `upgrade --apply` el tuyo también. No hay que
ejecutar `npm audit fix`, y PEOS no consulta ningún servicio de avisos: las versiones vienen dentro del paquete.

- **Con npm**, `upgrade` cambia esas dos entradas en `package-lock.json` y agrega a `package.json` un `overrides` que solo
  vale dentro de OpenSpec. Lo hace donde estén las herramientas: en la raíz o en su carpeta aparte. Las instala el
  `npm ci` que pide al final. Si otro paquete instalado, como ESLint, comparte la copia y la acepta, también usa la nueva.
- **Lo que tú fijaste no cambia.** Si tu `package.json`, o el de un workspace, pide una de las dos, conservas la tuya y
  OpenSpec recibe su propia copia. Si tu `overrides` se la fija a OpenSpec, tampoco se toca. En los dos casos la salida
  dice cuál queda y el comando que la corrige. Ejecútalo con la actualización ya guardada en un commit: cambia los mismos
  archivos, y después `rollback` se niega a deshacerla.
- **Con pnpm, yarn o bun** en la raíz, PEOS no edita su configuración. Si OpenSpec tiene instalada una versión con avisos,
  la salida trae las líneas que faltan y el archivo donde van: con pnpm depende de la versión, porque la 9 solo las lee en
  `package.json` y la 11 solo en `pnpm-workspace.yaml`. Si ya tienes ese bloque, suma solo las líneas de dentro.
  Con bun, comprueba después la versión instalada: la 1.3.5 ignora esas líneas con un aviso; la 1.4.5 las aplica.

`rollback` devuelve los dos archivos. Después, el comando que imprime reinstala lo de antes, con sus avisos.

La skill se instala **dos veces, no cinco**: `.claude/skills/project-os/SKILL.md` para Claude Code y
`.agents/skills/project-os/SKILL.md` para Codex, Cursor, Copilot y OpenCode, que documentan esa ubicación
compartida. Instalar una copia por proveedor duplicaría el mismo contenido en agentes que leen varias rutas.

Los permisos permanecen `documented` en los cinco. El vocabulario canónico de `.project-os/permissions.json`
son tokens abstractos de capacidad como `git:push-force`, no nombres de herramienta ni patrones de shell.
Traducirlos a la sintaxis de cada agente inventaría semántica y afirmaría un enforcement que el repositorio
no ha decidido.

## Antigravity

Soporte parcial: lee `AGENTS.md` y recibe el pedido al empezar una conversación, mediante `.agents/hooks.json`. No está
en la matriz de capacidades. Entrará a la matriz solo cuando cumpla el mismo contrato que el resto:
renderer con destino declarado, fuente oficial fechada, versión mínima, fixture, fallback y degradación por
cada una de las seis capacidades. Parecerse a otra superficie no promueve una celda.

Vuelve a la [guía CLI](CLI_GUIDE.md) para continuar con el setup del núcleo.
