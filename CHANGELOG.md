# Changelog

## Unreleased

- Tu agente trabaja en breve, sin instalar nada (#295): no saluda, no narra y no repite lo que ya se ve. Escribe en frases
  completas cuando pregunta, pide permiso, avisa de un riesgo y al terminar. Se lo quitas con «explícame más», o para
  siempre en `.project-os/instructions.md`. Llega a un proyecto existente con `upgrade`.
- Con todo en verde, cada control de PEOS dice una línea: `doctor` pasa de 176 a 13 en un proyecto nuevo, y son sus dos
  avisos. Un aviso o un fallo sale entero, y `--json` y los códigos de salida no cambian. **Si un script tuyo lee las
  líneas `[PASS]` del texto, pásalo a `--json`** (#295).
- `AGENTS.md` pide evidencia de perfiles solo cuando activaste alguno (#295).

## 2.0.0 - 2026-12-27

- **BREAKING:** se retiran cinco comandos que no hacían falta para trabajar: `onboarding-plan`, `tracker`, `github-plan`,
  `tool-catalog` y `freshness` (#286). Quien los escriba, también desde un script viejo de `package.json`, lee qué usar en
  su lugar y recibe código 2. Desaparecen de la API `runGithubPlan`, `runOnboardingPlan` y todo lo de onboarding, y
  `planTracker`, `applyTracker`, `verifyTracker` y `rollbackTracker`. También los esquemas de catálogo y de onboarding.
- Un proyecto vacío empieza por sus historias (#286): `.project-os/historias.md` trae diez, en palabras sencillas, y
  `AGENTS.md` le pide al agente que proponga dos o tres, reescritas para tu caso. Lo que se decide queda en
  `DECISIONES.md`; lo que se construye sigue el flujo. Reemplaza a `.project-os/github/discovery-issues.json`, que nadie
  leía. No aparece al adoptar ni al actualizar un proyecto, y ahí `AGENTS.md` no lo nombra.
- `upgrade` se lleva también lo que usaban esos comandos: el catálogo, los dos archivos de `.project-os/github/`, el prompt
  router y las plantillas de issue `discovery.yml` y `epic.yml`. Lo editado se queda, y una línea dice qué órdenes de
  `package.json` ya no llaman a nada y qué archivos tuyos ya nadie lee (#286).
- `debt sync` ya no depende de `product-os.json` para enviar la deuda. Si lo habías borrado para no enviarla, sigue
  apagada al actualizar hasta que pongas `"mode": "required"` dentro de `github` en `.project-os/debt/config.json`.
  `doctor` no pide un tablero a quien no lo tiene (#286).
- Un proyecto nuevo recibe 45 archivos como máximo, en vez de los 90 de 1.0.0, y un tercio de los KB: solo lo que lee la
  persona, el agente o una herramienta en el camino normal. No trae reglas de ejemplo ni una skill inactiva; llegan
  cuando el proyecto escribe o activa una (#287).
- La CI sembrada es un solo trabajo. `project-constructor.yml` desaparece y «Compuerta» revisa también los archivos de
  PEOS. **Si lo tienes como control obligatorio en GitHub, cámbialo por «Compuerta»**: `upgrade --check` lo avisa (#287).
- `upgrade` se lleva lo retirado que nadie editó y deja lo que editaste, que pasa a ser tuyo. Renueva el README sembrado
  si está intacto. Lo que nombra un archivo tuyo, como una prueba o un enlace, también se queda, y dice quién lo nombra. Consulta
  [cómo actualizar](docs/COMPATIBILITY.md#actualizar-un-proyecto-creado-con-100) (#287, #307).
- Si tu `.gitignore` excluye carpetas de PEOS, como `.claude/`, los controles ya no fallan en otra copia del proyecto ni en
  la CI: lo dicen en una línea, y `sync` crea esos archivos. Si falta un ajuste de `.project-os/` que habías cambiado, `sync`
  se detiene en vez de quitárselo a tus agentes (#287).
- `sync` y `upgrade` se detienen si `.project-os/mcp.json` lleva una clave escrita en cualquier parte, como ya hacían con `env`.
  Antes la copiaban a la configuración de cada agente (#287).
- Un ajuste de hasta 80 líneas sin riesgo se hace sin papeleo, también un campo más que se guarda donde ya se guardaban
  los otros. Es riesgo lo que no se arregla devolviendo el código, y la guía sembrada lo dice una sola vez. El cierre ya
  no exige `tasks.md`; si existe, frena con cualquier tarea sin marcar o que no sepa leer, y `design.md` solo se pide
  con riesgo. Las zonas sensibles frenan igual que antes (#272).
- `status` y el inicio de sesión dicen también qué no se hará y qué fue lo último terminado, en los mismos 2 KB, sin
  atascarse con un archivo enorme. Un pendiente menor es una línea en `## Pendientes` de `DECISIONES.md`. La línea
  `/goal` baja a la mitad, y el aviso de trabajar en `main` sin remoto sale solo cuando importa y dice qué orden usar
  (#272).
- `bootstrap`, `sync` y `upgrade` ya no imprimen el contenido de cada archivo: dicen cuáles crean, cambian, borran,
  chocan y conservan, cómo deshacerlo y qué falta, en unos 3 KB en vez de más de 200. `--diff` muestra también el
  contenido, y `--json` no cambia (#257).
- La compuerta, `status` y el cierre tardan menos, sobre todo en Windows: en cada revisión le hacen a Git cada pregunta
  una sola vez y leen juntos los textos de los commits. No se guarda nada para la siguiente (#302).
- `AGENTS.md` baja de 18,8 KB a menos de 5 KB y pasa a ser el único archivo con instrucciones. `CLAUDE.md` solo
  lo importa. Las instrucciones ya
  no prohíben elegir framework. `.project-os/permissions.json` manda sobre ellas, y lo que tu proyecto prohíbe
  aparece nombrado (#237).
- `upgrade` desde 1.0.0 retira las copias intactas para Cursor, OpenCode, Copilot y Claude Code, conserva las
  reglas propias de `.project-os/instructions.md` y se detiene si alguien editó una copia. Consulta
  [cómo actualizar](docs/COMPATIBILITY.md#actualizar-un-proyecto-creado-con-100).
- Limita el tarball npm a la CLI, el blueprint y documentación del núcleo. La guía del Companion,
  diseños de Stitch, estado/release upstream e imágenes siguen en el repositorio, pero ya no se copian a
  instalaciones npm; consulta el [índice de documentación del núcleo](docs/README.md) y el
  [árbol público de documentación](https://github.com/IgnacioBarEsp/project-engineering-os/tree/main/docs).
- Las nuevas evidencias de release incluyen cantidad de archivos y bytes sin comprimir del tarball,
  además de su tamaño comprimido existente.
- `sync --check` y `doctor` ya no fallan por instalar una dependencia, editar el README o clonar en Windows
  con `core.autocrlf=true`. Siguen avisando al editar un archivo gobernado como `AGENTS.md`, borrar uno
  sembrado o cambiar la configuración de PEOS. No hace falta un `.gitattributes` (#232). Los recibos de
  perfiles técnicos aún comparan bytes exactos y fallan en un clon con CRLF.
- Los proyectos nuevos reciben `cross-spawn` 7.1.2 mediante `overrides`: OpenSpec 1.6.0 fija 7.0.6, que tiene
  un aviso crítico y dos altos (#228).
- `upgrade` deja a los proyectos existentes con esas mismas versiones: `cross-spawn` 7.1.2 y `zod` 4.6.6, que usa
  OpenSpec, en la raíz o en su carpeta aparte (#276). Con npm basta el `npm ci` que ya pedía, y `rollback` lo devuelve.
  Lo que tú fijaste no cambia, y la salida lo nombra y da el comando. Con pnpm, yarn o bun dice qué agregar y dónde. Consulta
  [los avisos de seguridad al actualizar](docs/COMPATIBILITY.md#avisos-de-seguridad-al-actualizar).
- Nuevo comando `project-os gate`: falla si el código que ningún cambio cubre pasa de 80 líneas cambiadas o
  está en un archivo con nombre sensible, como `auth`, `db` o `pagos`, y con `--cierre` si un pedido no llega a
  una prueba (#241). Consulta
  [qué revisa y qué no puede ver](docs/CLI_GUIDE.md#compuerta-de-cambios). Los proyectos nuevos reciben
  `.project-os/gate.json` y las reglas que piden `## Pedido` y `## Alcance`. En uno existente `upgrade` agrega
  `gate.json`. Si editaste tu `openspec/config.yaml`, no lo cambia: copia allí, desde
  [la semilla](blueprint/core/openspec/config.yaml), las dos reglas de `proposal` que nombran `## Pedido` y
  `## Alcance` y las dos de `specs` que nombran `(P1)` y `**PRUEBA**`.
- La compuerta respeta lo que el alcance prohíbe: con ``- No tocar: `src/legado/**` ``, un cambio ahí, o quitar esa línea,
  lo decide la persona. Una línea que niega de otra forma, como ``- `src/legado/**`: no modificar``, no permite ni prohíbe:
  `readiness-check --phase propose --change <id>` pide reescribirla y la compuerta la cita. También avisa si la ruta
  prohibida no existe o si Git la ignora (#256). Consulta [las rutas prohibidas](docs/CLI_GUIDE.md#compuerta-de-cambios).
- La compuerta no da por bueno lo que no comprobó (#264). `--run` corre también las pruebas de la subcarpeta que cambió, y
  la que cita un cambio tiene que correr en su paquete: si ahí solo hay `test:unit` o un `test` vacío, falla y dice qué
  línea falta; si no hay ningún comando de pruebas, vale el `test` de la raíz. La CI sembrada instala cada subcarpeta
  con su propio lock. Lo que un cambio abierto dice que no se toca rige para todo trabajo desde que está escrito,
  también en el commit, la CI y el cierre: se devuelve o, si la persona acepta, esa ruta se suma al alcance.
  `gate.json` acepta `noSensible` para un archivo cuyo nombre engaña; quitar una zona sensible lo ve la persona.
  `.prettierignore` ya no cuenta como código.
- Nuevo comando `project-os status`: muestra en 2 KB qué se pidió y qué se decidió, como está escrito, y qué falta. Las
  decisiones van en el nuevo `DECISIONES.md`, donde el agente anota también las reglas dichas de pasada. Claude Code,
  Codex, Cursor, Copilot CLI y Antigravity lo reciben al empezar una sesión; Claude Code y Codex, también después de
  compactar (#233).
- La CI sembrada corre la compuerta en todo PR y en cada push a la rama principal, y `project-os hooks` la activa en
  cada commit. Si ya usas otros hooks, como husky o lefthook, no los reemplaza: dice qué línea agregar. Consulta
  [estado y hooks](docs/CLI_GUIDE.md#estado-y-hooks).
- `upgrade` ya no se detiene si tu proyecto tiene un archivo propio donde PEOS estrena una semilla: conserva el tuyo y lo
  dice (#233).
- **BREAKING:** `readiness-check` deja de aceptar lo que alguien declara como evidencia (#231). Antes de proponer
  pide cuatro datos (pedido, alcance, criterios y qué no), en un issue o en `proposal.md` con `--change`, sin
  GitHub. Al cerrar corre `project-os gate --cambio <id> --run` y revisa OpenSpec, tareas y deuda
  grave. Ya no pide `TLDR.md`, `brownfield-baseline.md`, `readiness.json` ni un assessment vacío, y `design.md`
  solo si, según el nombre de la ruta, el cambio toca datos, acceso o dinero. En la rama principal compara desde
  antes del cambio, y siempre dice contra qué. Falla si algún texto del cambio o del issue contiene una clave. En
  `--json`, `WARN` reemplaza a `EXCEPTION`.
- Antes de aprobar el cierre, OpenSpec ensaya el archivo sin escribir: si lo va a rechazar, `readiness-check` falla y
  dice por qué (#260).
- Un cambio abierto con el formato anterior se cierra al añadir `## Pedido` y `## Alcance` a `proposal.md`, y a
  cada escenario su pedido y una línea `PRUEBA`. Los issues con los 16 campos siguen sirviendo. `upgrade`
  renueva `openspec/config.yaml` y `.project-os/openspec-ownership.json` si no los editaste. Consulta
  [qué queda de tu proyecto 1.0.0](docs/COMPATIBILITY.md#actualizar-un-proyecto-creado-con-100).
- `bootstrap --adopt` agrega PEOS a una web existente en un paso: suma a `package.json` lo que falta, conserva
  tu lock y el texto de tu `AGENTS.md`, y muestra cómo deshacerlo. Un proyecto con su propio `package.json`
  ya no recibe un `package-lock.json` ajeno por ninguna vía. Con pnpm, yarn o bun instala las herramientas en
  `.project-os/toolchain/`; ahí no se agrega el workflow `project-constructor`, porque espera
  `package-lock.json` en la raíz (#234). Consulta la [guía](docs/EXISTING_PROJECTS.md).
- Actualizar un proyecto que ya tenía PEOS lo deja funcionando, o se detiene antes de escribir y dice el comando exacto
  (#263). Con las herramientas en una carpeta aparte, `upgrade` sembraba comandos que la versión instalada no conocía y
  terminaba en verde; `bootstrap --adopt` conservaba una versión vieja fijada. `sync --check` ya no aprueba un proyecto
  con herramientas más viejas, `^x.y.z` de la misma versión no choca, `upgrade` no reordena `package.json` ni su lock,
  `rollback` dice qué reinstalar, y `doctor` avisa, sin fallar, por un recibo de CI de otro workflow. Vale desde 0.1.x,
  con pnpm, yarn o bun en la raíz y con un lock dañado; un comando más viejo que el proyecto ya no lo baja de versión.
- Las órdenes que imprime PEOS se pueden copiar y pegar (#283). Muchos mensajes mandaban ejecutar `project-os …`, que fuera de
  los scripts de npm no existe, también el que dice cómo deshacer una actualización. Ahora dan
  `node .project-constructor/project-os.mjs …` o, si el proyecto está en otra carpeta o ese lanzador falta, quedó a medias
  o correría otra versión, `npx --yes create-project-engineering-os@<versión> …`, que necesita internet. `--json` lleva las
  mismas: `bootstrap` y `sync` suman ahí `rollback`, y `profile enable`, `next`. Lo que viene del proyecto se valida antes
  de entrar en una orden.
- Antes de los pasos que faltan, `bootstrap --adopt` nombra cada archivo tuyo que van a reescribir o borrar, como tus
  comandos de OpenSpec o tus hooks, y da las órdenes de Git que los devuelven. También avisa si `CLAUDE.md` repite
  `AGENTS.md` (#265).
- `openspec:init` termina aunque el proyecto traiga comandos de otra versión de OpenSpec. Antes podía dejar sin crear los
  que PEOS completa, y `project-os:opsx:adapt` pedía repetirlo sin fin (#265).
- Las specs que ya estaban sin `## Purpose` al adoptar PEOS son un solo aviso de `opsx-check`, no un fallo cada una. Las
  demás siguen fallando. En un clon superficial fallan todas, y dice cómo traer la historia. El workflow
  `project-constructor` valida solo los cambios de OpenSpec, para no fallar por esas specs (#265).
- En `DECISIONES.md`, «Vigentes» es la última sección: lo que se agrega al final del archivo ya no llega al agente como
  rechazado. Si el tuyo tiene el orden anterior, cámbialo a mano: es tuyo y PEOS no lo reescribe (#265).
- Archivar un cambio es cerrarlo: `node .project-constructor/openspec.mjs archive <id>` corre el cierre y, si algo falla, no
  archiva ni cambia nada. No hace falta `--yes`. Las skills y los comandos de OpenSpec de tus agentes enseñan esa orden en vez de
  mover la carpeta, y la compuerta falla si alguien la mueve a mano. En proyectos existentes, después de `upgrade` corre
  `npm run project-os:opsx:adapt` si `opsx-check` lo pide: conserva las notas que escribiste en ellas, y si cambiaste esos pasos
  no los toca y te lo dice. `rollback` de la actualización los devuelve byte a byte, salvo los que cambiaste después: los nombra.
  Lo que ya archivaste con la orden anterior no se vuelve a pedir (#271).
- El cierre pide el `## Purpose` de cada capability nueva al principio de su spec en el cambio, y archivar lo publica: ya no queda
  un relleno que corregir después. Un cambio que se llama igual que una capability publicada ya se puede cerrar (#271).
- `rollback` ya no se detiene porque Git convirtió los fines de línea o ya devolvió el original, termina aunque
  se haya cortado y conserva las carpetas vacías que ya tenías. Sin `--transaction`, dice el id de la última. `doctor` deja de recomendar `npm ci` en proyectos con otro gestor (#234).
- `gate`, `doctor` y `sync --check` dan el mismo resultado dentro del entorno cerrado de Codex en Windows que
  fuera. Antes no podían leer la salida de Git y mostraban fallos falsos (#254). Consulta
  [qué queda fuera](docs/CLI_GUIDE.md#dentro-de-codex-en-windows).
- Si el proceso se corta antes de guardar el journal, `sync`, `upgrade` y `profile enable` siguen funcionando.
  Con un journal ilegible, o respaldos sin journal, se detienen y dicen cómo seguir; `rollback` y `doctor`
  también (#247).
- `project-os profile enable ui` activa el perfil web con un comando y `profile disable ui` lo revierte. Antes
  había que editar dos JSON a mano y `doctor` quedaba en `FAIL` (#235).
- Con un perfil técnico activo, `doctor` ya no falla de forma permanente: con `ui` avisa qué comando falta
  (`lint`, `typecheck`, `test` o `build`) y los demás perfiles quedan en `SKIP`, porque no puede comprobarlos.
  Falla si `.project-os/profiles.json` no se puede leer.
- El perfil web agrega `.project-os/web-check.mjs`, opcional: recibe la dirección de tu web, busca desborde
  horizontal a 360 y 1280 px, errores de consola y fallos serios de accesibilidad, y guarda una captura de cada
  ruta. Usa Playwright y axe si tu proyecto los tiene.
- Acepta Node 26 LTS desde 26.13.0; el rango pasa a `^22.22.0 || ^24.18.0 || ^26.13.0` y Node 24 sigue
  recomendado (#240). La 1.0.0 publicada conserva su rango. En un proyecto existente `upgrade` no cambia
  `engines.node` y npm avisa con Node 26: edítalo en tu `package.json` para quitar el aviso.
- `debt capture` reabre un hallazgo cerrado que reaparece, y un menor aceptado que se confirma como más grave.
  Antes el bloqueador pasaba `debt check`. Lo capturado con versiones anteriores no se reabre solo (#219).
- `debt check` ya no da FAIL por «captura interrumpida» cuando un flujo posterior resuelve una excepción. Si la
  renueva, vale para lo capturado desde esta versión (#219).
- `project-os debt` acepta `--target` igual que `--root`. Una opción desconocida, un valor vacío (salvo en
  `--labels`) o una carpeta que no existe termina con código 2; antes parecía sano (#219).
- `opsx-adapt` ya no queda bloqueado si se corta antes de guardar su journal, y retira los temporales del corte.
  Si no puede revertir, no cambia nada y dice qué carpeta mover antes de repetir la orden. `opsx-check` y
  `doctor` ya no recomiendan `project-constructor`, que no existe (#251).
- `upgrade --apply --open-pr` vuelve a abrir el PR desde 1.0.0: confundía una carpeta nueva, como `.githooks/`, con un
  cambio ajeno al plan. Ahora lo prepara en una copia temporal, a partir de lo que hay en GitHub: tu carpeta, tus ramas y
  tu trabajo a medias no cambian, termine bien o mal, y basta con repetir el comando. Si tu proyecto necesita pasos a
  mano (pnpm, yarn, bun o herramientas aparte), da una sola orden que los hace (#269). Consulta
  [qué hacer si falla](docs/RECOVERY.md#fallo-de---open-pr).
- Cuatro cortes que dejaban el proyecto a medias (#253): repetir `bootstrap --adopt` ya no pide un commit por un temporal
  de PEOS; con un `rollback` cortado, `sync`, `upgrade` y `bootstrap` se detienen y dan el comando que lo termina, en vez
  de volver a aplicar lo que se revertía; si otra operación ya escribió encima de ese corte, `doctor` no pide deshacerlo y
  `rollback` no toca la operación nueva; y si `.claude/skills` es un enlace donde Windows no deja crear nada, la orden se
  detiene antes de escribir y da el comando que lo resuelve.
- Los documentos describen el producto de hoy. Los prompts preparan un proyecto con contenido mediante `bootstrap --adopt`, en
  vez de terminar en `PLAN_CONFLICT`. La copia sembrada del Prompt 00
  instala antes de usar los comandos, también con pnpm, yarn o bun. Dentro de un proyecto, los comandos usan
  `node .project-constructor/project-os.mjs`: `project-os` a secas da «command not found», y con `npx` npm puede buscar
  ese nombre en su registro, donde no es de este proyecto. `check:docs` falla si un documento lo pide así, con o sin
  versión, o si manda ejecutar `project-os` a secas. En un proyecto ya creado, `upgrade` trae las copias nuevas de los
  prompts; si editaste alguna, se detiene sin escribir nada y dice cuál (#270).
- Las pruebas de la compuerta y del cierre se reparten por temas en `test/gate/` y `test/readiness/`, para que corran a la
  vez y la suite tarde menos. Son las mismas (#278).
- PEOS y los scripts que deja en tu proyecto toman `git`, `gh`, `npm` y `node` solo de las carpetas del sistema: nunca de la
  carpeta actual, de `node_modules/.bin` ni de una entrada relativa del `PATH`. En Windows, `gate --run` pasa esa regla a tus
  comandos: uno que llame a un programa de su propia carpeta necesita `.\`, como `.\build.cmd`, y si falla por eso lo dice.
  Para `npm run`, `npx` y el hook de sesión de un agente que use `cmd`, consulta
  [cómo extenderla a la terminal](docs/INSTALL_HARDENING.md#en-windows-dentro-de-un-proyecto-ajeno).
- Un registro de operación solo se usa si todo lo que nombra queda dentro del proyecto y fuera de `.git`, también a través de
  enlaces. Si no, ninguna orden lo reanuda ni aconseja un `rollback`: no cambia nada y dice qué carpeta mover. Los cortes de
  verdad se recuperan igual que antes, y uno ya terminado solo se revisa al pedir su `rollback`.
- `doctor` y `sync` no abren lo que `state.json` nombre fuera del proyecto, y `hooks` no escribe a través de un enlace que sale
  de él: dice qué agregar.
- `sync` y `upgrade` solo borran archivos que alguna versión de PEOS puso y nadie editó. Cualquier otro que figure en
  `state.json` se conserva y sale de esa lista. También se conserva lo que retire un blueprint propio (`--blueprint`): bórralo tú.

## 1.0.0 - 2026-09-23

- **BREAKING:** require maintained Node LTS lines `^22.22.0 || ^24.18.0`; Node 24 is recommended. Node 20
  reached EOL on 2026-04-30. The active compatibility policy now advances the minimum at upstream EOL,
  excludes Node 26 while it is Current, and schedules a support review for 2026-10-28. See the migration
  guidance in [compatibility](docs/COMPATIBILITY.md).
- Replace the EOL Node 20 CI leg with Node 24.x across the core and generated consumer matrices, and make
  the CLI, doctor, seed metadata and compatibility guidance enforce the same contract. Companion's app
  runtime and package-manager policy are unchanged.

## 0.5.0 - 2026-09-10

- Support an explicitly selected local engineering toolchain with a shared bounded resolver for the
  OpenSpec wrapper, OPSX and doctor. Preserve product manifests and the default root layout; reject
  incorrect package identities, unsafe locations and absent entries without a global fallback (#89).
- Verify official generation and read-only diagnostics in both layouts through packed consumer fixtures.

## 0.4.0 - 2026-09-09

- Add explicit target/hash adoption of existing project-owned seed files without rewriting originals,
  with bounded CLI consent, transaction guards and original-preserving rollback (#85).
- Upstream release verification waits up to ten minutes for npm propagation and provides a read-only
  recovery workflow that checks canonical bytes, registry signatures and signed provenance. Published
  0.3.0 artifacts remain unchanged.

All notable changes follow [Semantic Versioning](https://semver.org/).

## 0.3.0 - 2026-09-05

- Add offline tracker plans, exact per-operation approvals, conditional GitHub/Azure/Jira adapters,
  durable receipts, remote verification and ownership-aware rollback (#33).

- Publish optional AI opportunity guidance and a greenfield design grounded in upstream evidence,
  with explicit automation limits and consumer ownership; defer automatic bootstrap adoption (#14, #15).

- Preserve path selectors in individual Claude, Cursor and Copilot rule files, with validated portable
  globs, lifecycle conflict handling and explicit fallback for other agents (#65).

- Pin upstream npm 11.19.1 for CI and release; add a seven-day resolution quarantine, a reproducible
  exception probe and dated consumer guidance for npm, pnpm, Yarn and Bun (#58–#60).

### Operational upstream controls

- Adopt upstream-owned readiness and captured debt; require an assessment at archive and configured debt
  during upstream validation. Keep historical evidence and resolve previously fixed Purpose findings.
- Classify doctor results by applicability, support bounded independent structural receipts, accept approved
  conditional profiles, and diagnose placeholders without rejecting ordinary Spanish prose.
- Remove the misleading upstream-only opsx-check script while retaining the explicit-target CLI.
- Isolate official OpenSpec generation from host delivery preferences and global Codex prompt output;
  exercise the complete wrapper fixture in CI.
- Archive the integrated tool catalogue and publish its canonical requirements.

### Package manager decision

- Add `docs/adr/0002-package-manager-supply-chain.md`: npm is kept on all three surfaces — upstream
  development and release, generated repositories, and how a consumer invokes the CLI — with a dated review
  condition of 2027-03-01.
- Measure the comparison instead of assuming it. The controls that motivated moving to pnpm already exist
  in npm: install scripts and exotic sources become off by default in npm 12, and the release-age quarantine
  shipped in npm 11.10.0. The difference is the default, not the capability.
- Record the disqualifying constraint: pnpm 11 requires Node 22 or newer, while this package declares
  `^20.20.0 || >=22.22.0` and its CI matrix runs Node 20.20.0 across three operating systems.
- List the vectors no package manager change mitigates, and check the nine signals of the 2026-08-18
  supply-chain triage against the question: none of them would have been avoided by another manager.

The decision changes no runtime, workflow or blueprint file. The hardening it identifies lives in separate
issues.
### Self-application decision

- Add `docs/SELF_APPLICATION.md`: a measured verdict for each of the 47 mechanisms this repository
  distributes, saying which the upstream must apply to itself, which it must never apply, and why.
- Define the criterion that separates a check measuring the shape the constructor seeds from a check
  measuring a published promise the repository breaks, and classify the six current doctor failures with
  it.
- Resolve the ownership recursion with measurement: `sync --check` reports nine conflicts and zero writes,
  and the neutrality allowlist already rejects 26 of the files a bootstrap would create, so an accidental
  bootstrap breaks `npm run check` before it can merge.
- Record that running the debt engine this repository ships over the assessments it had already written by hand
  produces exactly the recurring missing-Purpose debt, classified since 2026-08-18 and rediscovered twice
  by human reading.

No adoption is executed and no runtime changes: the deliverable is the decision and its issue breakdown.

### Spec Purpose gate reaches every repository

- Publish the spec Purpose inspection as `src/spec-purpose.mjs`. It previously lived under `scripts/`, which
  `files` does not distribute, so the gate protected only this repository.
- Wire it into the read-only `opsx-check`, the command a bootstrapped repository already runs on every
  `project-os:check`. A published capability that keeps the text `openspec archive` seeds under
  `## Purpose`, leaves it empty or omits the section now fails, and the recovery names the spec file and
  what to write in it.
- Keep the upstream documentation gate and `opsx-check` on the same module, so a consumer never receives a
  divergent copy of the rule.
- Report `SKIP` while a repository has published no capability, and fail closed when the specs tree exists
  and cannot be read. A `SKIP` is not a `PASS`.
- Export `inspectSpecPurposes`, `classifySpecPurpose`, `specPurposePath`, `specPurposeRecovery`,
  `SPEC_PURPOSE_FAILURE_KINDS` and `SPECS_ROOT` from the package entry point.

**Migration.** A repository whose published specs already carry the seeded text will see a new failure after
the upgrade. It is pre-existing debt made observable, not a false positive. Redact the Purpose of every
capability the command names; there is no state migration and no configuration change, and the command stays
read-only. See [docs/SPEC_PURPOSE.md](docs/SPEC_PURPOSE.md).

### Curated tool catalogue

- Add `schema/tool-catalog.schema.json` and the seeded `.project-os/tool-catalog.json` registry, turning the
  tool catalogue and the safe-research procedure from prose into a versioned contract.
- Model four states where a declared unknown license, cost or authentication can never resolve as
  `universal` or `conditional`. An absent field stays a contract error: absence and declared unknown do not
  mean the same thing.
- Require pinned, dated provenance. A reference must be an exact commit, tag or version, so a floating
  reference such as `latest` fails validation and a stale verification is reported rather than presented as
  current.
- Add the read-only `project-os tool-catalog list|evaluate` command. Its output is its only surface: it
  writes no configuration, downloads nothing, and refuses a URL so investigated material is brought in by a
  person and treated as data.
- Keep describing separate from activating: registering an entry leaves `servers` empty, skills disabled and
  every MCP entry `disabled`, with configuration, startup, tool listing and authenticated smoke recorded as
  independent signals.
- Record `allowed-tools` as an experimental signal only, and reject a literal secret in any field without
  echoing the value.

### Release recovery

- Document the `v0.2.0` npm recovery in `docs/RELEASES.md`: the protected-tag rebuild uses a
  repository-compatible workspace and only the canonical GitHub Release tarball reaches `npm publish`.

## 0.2.0 - 2026-08-20

### Adaptive onboarding

- Add the read-only `onboarding-plan` classifier with five canonical answers and deterministic
  `beginner`, `experienced-new` or `brownfield` routes.
- Add versioned onboarding answers/state schemas, in-memory v0 migration and privacy-preserving evidence.
- Add the router prompt that records the classified route under an explicit human gate and orchestrates
  Prompt 00 and Prompt 01 per route, including handoff between chats and recovery.
- Make Prompt 00 and Prompt 01 consume the recorded route: Stage A still never asks for stack or the
  complete product, and discovery reuses confirmed facts instead of restarting the interview.
- Verify root and blueprint prompt parity through a shared, executable prompt contract.

### Per-agent compatibility

- Separate what the constructor renders from what has been proven about consumption. `support` now
  describes only the rendering; a new `verification` block records minimum version, the dated official
  source, the fixture, and startup, tool listing and smoke as independent signals that accept only
  `not-verified` or an opt-in receipt. A configuration reference can no longer read as a smoke.
- Fail the rendering when a `native` or `generated` capability lacks a dated official source, a minimum
  version, a fixture, a consuming surface, a visible fallback or a written degradation.
- Stop a `native` capability from excluding official surfaces of its own harness. GitHub Copilot MCP is
  now `generated` and names the surfaces configured only outside the repository.
- Move the Codex skill adapter to `.agents/skills`, the location its official documentation lists;
  `.codex/skills` was a legacy convention. The project skill now installs in two official locations
  instead of one copy per vendor, so each harness receives it exactly once.
- Promote Cursor, GitHub Copilot and OpenCode skills to the shared documented location, and correct
  GitHub Copilot permissions from `unsupported` to `documented`.
- Keep a seed-once capability matrix readable when it still names a retired target: the capability is
  delivered through the installed replacement and the stale target is published as a declared
  degradation, without rewriting the file the consumer owns.
- Evaluate Antigravity in a separate candidate fixture; it stays unsupported until it meets the same
  promotion contract.

### Scope

- Remote tracker operations and the curated skills/MCP catalogue remain outside this release.
- Rules by path stay `documented` on every harness: the renderer emits one aggregate file with a
  universal scope and does not preserve per-glob selection.

## 0.1.6 - 2026-08-04

- Fix the seeded `package-lock.json`, left at `0.1.4` while the seeded `package.json` moved to `0.1.5`.
  Every repository bootstrapped with `0.1.5` aborted the documented `npm ci` with `EUSAGE`, and the
  `openspec init`, `opsx-adapt`, `check` and `doctor` steps then failed for want of `node_modules`.
- Guard the seeded pair offline. `check:package` now reproduces the rule `npm ci` applies, both over the
  blueprint source and over the tree a bootstrap writes, so a desynchronized pin cannot reach a release.
- `0.1.5` is published and immutable. Move to `0.1.6`; reinstalling `0.1.5` reproduces the failure.

## 0.1.5 - 2026-08-04

- Migrate project ownership metadata from the former GitHub handle to `IgnacioBarEsp`.
- Point `repository`, `bugs` and `homepage` at the current owner so the npm listing resolves.
- Restore code ownership rules and the release owner guard, which no longer matched after the rename.
- Record authorship in `LICENSE` and `author` under the maintainer's legal name.

## 0.1.4 - 2026-07-23

- Allow a feature to archive after it captures pre-existing minor debt; the resulting pause governs
  subsequent work in the owner plan.
- Keep `NO GENERAR MAS DEUDA TECNICA` strict for remediation flows.
- Persist a newly created GitHub remediation-issue backreference from the `gh` URL even when issue
  listing is eventually consistent, so the immediate handoff is accurate.

## 0.1.3 - 2026-07-23

- Correct state metadata drift immediately after an upgrade.
- Require normal `sync --check` and `upgrade --check` to converge without a second state mutation.

## 0.1.2 - 2026-07-23

- Fail release packing when a legacy checkout violates the canonical LF policy.
- Name offending paths and recover through a fresh worktree/clone instead of reporting a false PASS.

## 0.1.1 - 2026-07-23

- First stable npm/npx release through Trusted Publishing OIDC.
- Correct relative tarball publication and make GitHub Release recovery idempotent.
- Enforce canonical LF export identity across Windows, macOS and Linux.
- Move public workflows to current Node 24-based immutable action releases.

## 0.1.0 - 2026-07-23

- Partial GitHub-only release candidate; npm promotion failed before publishing and this version must not
  be consumed.
- Reproducible environment bootstrap, harness parity, OpenSpec SDD and read-only doctor.
- Integrated `project-os debt` control loop with immutable assessments and per-plan budgets.
- Deterministic consumer upgrades, transactional recovery and optional pull-request handoff.

No version is considered released until its Git tag, GitHub Release tarball, checksum, npm artifact and
provenance have the same verified identity.
