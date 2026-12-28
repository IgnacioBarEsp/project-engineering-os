# Usar el núcleo desde la terminal

Prepara el proyecto desde tu terminal o automatiza el proceso con un agente.

## Carpeta nueva

Requisitos: Git, npm y Node `^22.22.0 || ^24.18.0 || ^26.13.0`; se recomienda Node 24 LTS. La versión 1.0.0
no acepta Node 26; las posteriores sí. Para migrar desde Node 20, consulta la
[guía de compatibilidad](COMPATIBILITY.md#migrar-desde-node-20).

```sh
mkdir mi-proyecto
cd mi-proyecto
git init
npx --yes create-project-engineering-os@2.0.0 bootstrap --target .
npm ci
npm run openspec:init
npm run project-os:opsx:adapt
npm run project-os:check
npm run project-os:doctor
```

Desde la 2.0.0, ejecuta además `node .project-constructor/project-os.mjs hooks` una vez por clon para que cada commit se
revise: consulta [estado y hooks](#estado-y-hooks).

El bootstrap prepara el método de ingeniería; la elección de producto y tecnología viene después.
Los wrappers `openspec:*` usan telemetría apagada por defecto, salvo una elección explícita mediante
`OPENSPEC_TELEMETRY`. No cambian tu configuración global. Una invocación directa de OpenSpec tiene el
contrato upstream. Consulta [política de instalación](INSTALL_HARDENING.md).

## Carpeta existente

Haz un commit con tu trabajo. Mira el plan y después aplícalo:

```sh
npx --yes create-project-engineering-os@2.0.0 bootstrap --adopt --dry-run
npx --yes create-project-engineering-os@2.0.0 bootstrap --adopt
```

Existe desde la versión 2.0.0. Conserva tu `package.json`, tu lock y tu `AGENTS.md`, y al final imprime los
pasos que faltan y cómo deshacerlo. Con pnpm, yarn o bun instala sus herramientas en una carpeta aparte. La
[guía](EXISTING_PROJECTS.md) explica qué hace con cada archivo y sus límites.

## Del entorno al primer cambio

1. Si ya ejecutaste los comandos de arriba, ve al paso 2. Si prefieres que lo haga tu agente, no los ejecutes y usa el
   [Prompt 00](prompts/PROMPT_00_BOOTSTRAP_ENTORNO.md), que prepara y comprueba el entorno.
2. Comprueba segunda ejecución sin diferencias, workflows oficiales de OpenSpec y controles del núcleo.
3. Resuelve las [decisiones manuales](GUIA_MANUAL_USUARIO.md) y aprueba el cierre del entorno.
4. Continúa con [Prompt 01](prompts/PROMPT_01_DISCOVERY_PROYECTO.md): problema, usuarios y restricciones.
5. Decide tecnología y activa solo los perfiles necesarios mediante su spec. Después implementa el
   primer cambio con evidencia y recuperación.

## Operación habitual

Ejecútalos en la raíz de un proyecto que ya tiene PEOS. Ese archivo existe desde la 2.0.0, igual que `profile`,
`status` y `gate`. Para los demás, en un proyecto de la 1.0.0, pon en su lugar
`npx --yes create-project-engineering-os@<VERSION>`, con esa versión; ahí `readiness-check --phase propose` lleva
`--issue <número>` en vez de `--change`:

```sh
node .project-constructor/project-os.mjs sync --target . --check
node .project-constructor/project-os.mjs doctor --target . --json
node .project-constructor/project-os.mjs profile enable ui --target .
node .project-constructor/project-os.mjs readiness-check --phase propose --change mi-change --target .
node .project-constructor/project-os.mjs readiness-check --phase archive --change mi-change --target .
node .project-constructor/project-os.mjs status --target .
node .project-constructor/project-os.mjs gate --target .
node .project-constructor/project-os.mjs debt check --root .
node .project-constructor/project-os.mjs upgrade --target . --check
node .project-constructor/project-os.mjs rollback --target . --transaction <id>
```

Sustituye issue, change e identificador de transacción por los de tu proyecto. Los checks no reparan,
instalan ni autentican. Rollback sí modifica archivos propios tras comparar hashes.
[Recuperación](RECOVERY.md) conserva el detalle de reanudación, reversión y conflictos.

`readiness-check` tiene dos momentos. Antes de proponer exige pedido, alcance, criterios y qué no, en
`proposal.md` o en un issue (`--issue 123`). Al cerrar corre la [compuerta](#compuerta-de-cambios) con
`--cambio <id> --run` y además revisa OpenSpec, la deuda grave, que no haya claves escritas, que en `tasks.md`, si tiene
texto, haya casillas y estén todas marcadas y, si el cambio toca un archivo sensible por su nombre, que `design.md` esté
escrito. Un cambio sin riesgo se cierra con `proposal.md` y su spec. Otro cambio abierto en la misma rama no estorba
mientras no traiga código.

En un proyecto sembrado no hace falta correrlo aparte: `node .project-constructor/openspec.mjs archive <id>` hace el
cierre y, solo si pasa, archiva el cambio, publica sus specs y escribe el propósito de cada capability nueva. Si algo
falla, no cambia ningún archivo y dice qué corregir. Si las specs del cambio ya estaban publicadas a mano, OpenSpec no puede
aplicarlas otra vez: revisa que digan lo mismo y agrega `--skip-specs`. Si falta publicar un requisito nuevo, se detiene y dice
cuál; si un requisito que el cambio modifica quedó sin actualizar, no lo sabe: compáralo tú.

OpenSpec trabaja sobre una copia temporal y tu carpeta cambia al final. Si algo la tiene abierta, como una terminal parada en
ella, deshace lo hecho y te lo dice. Si no tienes permiso para escribir, nombra la carpeta o el archivo y da la orden que lo
arregla. Si alguien edita algo mientras tanto, no lo pisa. Y si no puede deshacerlo, dice dónde está la copia de lo de
antes, qué traer de ahí y qué borrar. Si el proceso se corta, repite la orden: dice cómo terminarlo.

Mover la carpeta a mano no sirve: la compuerta falla con «se archivó sin pasar el cierre», al hacer commit y en la CI, y dice
cómo devolverla. Mira solo lo que se archiva en ese trabajo, y no lo que se archivó con una versión de PEOS que aún no dejaba
la marca. Si reabres un cambio cerrado, avisa para que borres esa línea. No es una defensa contra quien quiera falsear la marca
que deja el cierre.

El informe dice contra qué comparó, y eso no se elige: en una rama, desde donde salió de la principal; en la
principal, desde antes del commit que trajo la propuesta. Ahí solo cuenta lo que ya tiene commit.

Un pedido que desaparece impide cerrar: devuelve la línea y, si ya no lo quieres, márcala `(descartado: motivo)`.
Si cambió o se descartó un pedido, se quitó una prueba o cambió un comando de comprobación, no cierra hasta el
commit; después cierra con un aviso que muestra qué había y qué hay.

### Proyectos web

`profile enable ui` activa el perfil web en un solo paso. Desde entonces `doctor` avisa si tu `package.json` no
declara `lint`, `typecheck`, `test` o `build`; no los ejecuta. Si tu proyecto no usa alguno, deja en
`projectScripts` de `.project-os/profiles.json` solo los que sí usa. `profile disable ui` lo revierte; `rollback` por sí solo no, porque el perfil sigue
declarado, y te dice qué comando falta.

También crea `.project-os/web-check.mjs`, una comprobación opcional que es tuya para editar. Declara tus rutas
en `ROUTES` y, con la web en marcha, ejecútala con su dirección:

```sh
node .project-os/web-check.mjs http://localhost:3000
```

Abre cada ruta a 360 y 1280 px y falla si hay desborde horizontal, errores de consola o problemas de
accesibilidad serios o críticos según axe. Si la dirección trae ruta, comprueba solo esa. Cada línea muestra la
URL final y el título, para que confirmes que miró la página correcta. Lo que puede quedar cortado y lo que axe
no pudo decidir salen como aviso y no fallan.

Sale con `2` si no pudo comprobar: falta la dirección, la web no responde, la página está vacía o faltan
`playwright` y `@axe-core/playwright` en tu proyecto. En ese caso imprime el comando para instalarlos. No prueba
clics, contenido que aparece más tarde ni páginas tras iniciar sesión, y no reemplaza una revisión con teclado,
con lector de pantalla ni en un teléfono real.

También guarda las capturas en `.project-os/web-check/`, que Git ignora. Sirven para una lectura en frío de una
pantalla nueva; no para juzgar colores o espacios:

1. Da solo la imagen a alguien sin contexto: una persona, o un agente abierto en una carpeta vacía.
2. Pregunta para qué sirve la página, qué haría después y qué no le queda claro.
3. Repítelo con tres lectores que no vean las respuestas de los demás.
4. Compara con lo que se pidió y mira primero las dudas que se repiten.

Es una pista, no un control. No mandes a un servicio externo capturas con datos reales de personas.

## Compuerta de cambios

`project-os gate` compara tu trabajo con la rama principal. Falla si el código que ningún cambio de
`openspec/changes` cubre pasa de 80 líneas cambiadas, o si está en un archivo sensible. La documentación, las
pruebas y las imágenes no cuentan. No escribe nada. La ejecutan el pre-commit, si lo activas, y la CI.

Un ajuste que cabe ahí no necesita papeleo, tampoco un campo más que se guarda donde ya se guardaban los otros. La compuerta solo conoce los
nombres de los archivos: si algo no se arregla devolviendo el código (borrar datos guardados, mandar fuera datos de
personas, cuentas, pagos), tu agente abre un cambio aunque ella lo deje pasar. Se lo pide `AGENTS.md`.

En la rama principal, sin remoto, solo mira lo que no tiene commit. Para revisar el último: `gate --base HEAD~1`.

| Opción | Qué hace |
| --- | --- |
| `--staged` | Revisa solo lo que va a entrar en el commit. Avisa si la rama ya suma más de 80 líneas sin anotar. |
| `--base <ref>` | Revisa todos los commits desde esa rama. Es el modo para la CI y necesita el historial completo (`fetch-depth: 0`). |
| `--cierre` | Exige que cada punto de `## Pedido` tenga un escenario y que cada escenario cite una prueba que exista y corra. |
| `--cambio <id>` | Lo mismo para un cambio concreto. Si nadie trabajó en él, falla. |
| `--run` | Corre `typecheck`, `lint`, `test` y `build` si están en `package.json`, y el `test` de cada subcarpeta con `package.json` donde algo cambió o donde está una prueba citada. Con `yarn` si hay un `.pnp.cjs`. |

Sale con `0` si pasa, `1` si lo puede arreglar el agente, `2` si no pudo comparar y `3` si hace falta que
una persona mire:

- Cambió algo que un cambio abierto dice que no se toca, lo actualice o no tu trabajo. Vale también en el commit, la CI y
  el cierre. O se devuelve o, si lo aceptas, esa línea se queda y la ruta se suma al alcance.
- Se quitó una prueba, se descartó un pedido, cambió un comando de comprobación o una ruta dejó de ser sensible. Dura
  hasta el commit; con `--cambio`, hasta que lo unas a la rama principal, porque ahí el commit lo hace el agente.
- Se borró o se reescribió un pedido ya anotado, o se quitó o aflojó un «No tocar», aunque tenga commit. El mensaje
  muestra qué decía y qué dice.
- Con `--run`, un cambio en un proyecto sin pruebas no dice qué se mira a mano.

Con `--staged` y `--base` el segundo y el tercero son solo un aviso. Para un agente que trabaja en bucle, solo `0` con
`--cambio <id>`, sin `--staged` ni `--base`, significa «terminado». Si sale `3`, míralo tú: si está bien, únelo.
Una `huella` igual dos veces en `--json` significa que no avanzó; no depende de la carpeta ni de los tiempos.

**Qué cubre un cambio.** Las rutas de su `## Alcance`, si tiene al menos un pedido y un escenario nuevo con
título, y si tu trabajo actualizó algo en su carpeta. Un cambio viejo que nadie tocó no cubre código nuevo. Al
copiar un requisito ya publicado, solo piden prueba los escenarios nuevos o distintos; no cambies el título de los
demás ni les pongas `(P1)`, porque OpenSpec los reconoce por él y no archivaría. Si un cambio solo quita
algo, nombra el pedido (`P1`) bajo el requisito de `## REMOVED Requirements`.

**Rutas prohibidas.** En `## Alcance` van rutas. Para prohibir una: ``- No tocar: `src/legado/**` ``. Cuenta crear, editar,
borrar y mover, y el mensaje cita la línea.

- Prohíbe la línea que empieza por «No tocar», «No se toca», «Prohibido», «Rutas prohibidas», «Fuera», «Fuera de alcance»,
  «Do not touch», «Don't touch», «Forbidden» u «Out of scope». Un título con solo esas palabras prohíbe su lista,
  dentro de `## Alcance` o a su misma altura, como `## No tocar`.
- Una viñeta «No tocar» con su ruta puede colgar de otra: la de arriba se permite y la de abajo no.
- Gana la ruta más específica. Para abrir una parte, ponla en su propia línea: ``- `src/legado/nuevo/**` ``. Sale un aviso
  con lo que decía. Si lo prohibido es justo ese archivo, hay que quitar la línea. Si lo prohíbe un cambio de otro trabajo,
  súmala en la rama principal y tráela: tocarlo en tu rama obliga a cerrarlo.
- Rige desde que está escrito. Lo que ya tenía commit antes, o llega al unir otra rama que no lo tenía, no cuenta; volver a
  tocarlo, sí. Quitar la línea para tocar el archivo y devolverla después también cuenta.
- Si una línea con ruta niega o exceptúa de otra forma, como ``- `src/a/**` sin `src/b/**` `` o ``- `!src/b/**` ``, no
  permite ni prohíbe. `readiness-check --phase propose --change <id>` la rechaza y la compuerta avisa.
- También duda con descripciones normales: ``- `src/ui/**`: el menú ya no se corta``. Si eso deja código sin anotar, la falla
  cita la línea. Quita la frase que niega o escríbela en otra sección. Si la línea ya tenía commit, sale un aviso con el
  texto anterior.
- Avisa si la ruta prohibida no coincide con ningún archivo o si Git la ignora, como `.env`: ahí no puede vigilar.
  No lee `## Qué no` ni `DECISIONES.md`.
- Otro cambio que ya pedía esa ruta en la rama principal la abre, con un aviso. Uno creado en tu rama no.

No entiende una frase sin negación: ``- `src/legado/**` es de mi hermano `` permite esa carpeta.
Tampoco entiende una nota al pie, ni una frase con punto puesta como título.

**Qué es sensible.** Se decide por palabras del nombre del archivo, no por lo que hace: `auth`, `login`,
`password`, `db`, `sql`, `pagos`, `factura`, `.env` y similares. Los estilos, las traducciones y `.env.example`
quedan fuera. En una pantalla (`.tsx`, `.jsx`, `.vue`, `.svelte`, `.astro`, `.html`), hasta 10 líneas es un
aviso, y mover o reindentar un archivo también. Si el alcance de un cambio incluye alguno, lo dice. Palabras
como «precio», «carrito», «tarjeta», «usuarios», «admin» o «clave» no están porque son ambiguas: si en tu
proyecto importan, agrega sus rutas a `sensible`. Si un nombre engaña, como `paymentCardStyle.ts`, agrega su ruta a
`noSensible`: un archivo o una carpeta de dos niveles o más, como `src/ui`, sin asteriscos. `src` no vale, porque
apagaría casi todo, y si está en las dos listas es sensible. Para datos, migraciones y claves la compuerta no ofrece esa
salida. Sumar ahí o quitar de `sensible` sale con `3` hasta el commit, y en la CI es un aviso.

**Sin pruebas automáticas.** Un ajuste suelto solo avisa. Un cambio declarado sale con `3` con `--run`, salvo que
todos sus escenarios digan qué se mira a mano. Un comando que no comprueba nada (`exit 0`) o esconde los fallos
(`|| true`) no vale. Si solo hay `test:unit` o parecido, dice la línea que falta para poder correrlo todo.

**Pruebas en subcarpetas.** Con `--run`, si cambió algo en `site/` que no sea un documento o una imagen, y
`site/package.json` tiene un `test`, lo corre dentro de `site`. No corre el de carpetas que nadie tocó, ni su `lint`,
tipos o `build`, ni lo que esté en `node_modules` o `fixtures`.

- Sale como `test (site)`. El límite de `minutos` es por comando.
- **La prueba que cita un cambio** tiene que correr en su paquete: el `package.json` más cercano hacia arriba que tenga
  nombre o comandos. Corre aunque el cambio no toque esa carpeta. Si ahí solo hay `test:unit` o un `test` que no comprueba
  nada, falla y da la línea que falta, aunque la raíz tenga el suyo.
- Si ese paquete no tiene ningún comando de pruebas, como en un monorepo con vitest o jest en la raíz, vale el `test` de la
  raíz. No sabe si ese incluye la prueba citada.
- **La CI sembrada** instala la raíz y cada subcarpeta con su propio lock en Git, salvo en `node_modules` y `fixtures`. Si tu
  proyecto es anterior, agrégalo al paso «Instalar»: `npm ci --prefix site`.
- Si el `test` de la raíz ya nombra esa carpeta, como `npm test --prefix site`, no se repite. Con `--workspaces`,
  `pnpm -r`, turbo, `yarn workspace` o `cd site`, corren dos veces: no sabe qué carpetas recorren.
- Si un comando propio de la raíz prepara lo que esas pruebas necesitan, como `DATABASE_URL` o docker, el paquete que
  cambió corre también suelto y puede fallar por eso: haz que la carpeta prepare lo suyo.

`.project-os/gate.json` guarda el límite (`lineas`), los minutos por comando (`minutos`), tus rutas sensibles
(`sensible`), las que solo lo parecen por su nombre (`noSensible`) y, si no se llama `main` o `master`, tu rama
principal (`rama`). Se lee de la rama principal: subir el límite o los minutos, o quitar una ruta sensible, en la
misma propuesta no sirve para pasar. La compuerta mira el repositorio entero: si PEOS está en una subcarpeta de uno
mayor, no ve sus cambios y lo avisa.

**Lo que no puede ver:** un alcance escrito después de programar, una prueba que pasa sin comprobar nada útil (avisa
si no ve ninguna comprobación), si tu comando `test` incluye de verdad la prueba citada, si la raíz corre todas las de una
carpeta, una web dentro de `docs/`, que cuenta como documentación, un pedido que nadie anotó, un archivo sensible con
nombre inocente o código que hace otra cosa. Si alguien falsea a propósito `.project-constructor/state.json`, puede
esconder un archivo prohibido o sensible: solo sale «CONTROL MODIFICADO». Si un pedido se marca como descartado o una
prueba como manual, en el commit y en la CI solo avisa. Por eso no reemplaza la revisión.

## Estado y hooks

`project-os status` dice en 2 KB como máximo qué cambio está en vuelo, qué se pidió, qué no se hará, qué falta, qué se
terminó y qué se decidió o rechazó. Siempre sale con `0`.

- **`## Pedido`, `## Alcance`, `## Qué no` y `DECISIONES.md` salen como están escritos**, con sus sublistas, títulos y
  código. Solo se quitan los comentarios `<!-- -->` y los caracteres que no se ven. Si un renglón copiado se parece a
  uno de `status`, como «Falta:», esa parte sale con sangría.
- **Lo último terminado** es el cambio archivado con la fecha más nueva: qué se pidió y qué no se hizo. Entre dos del mismo
  día, el del commit más nuevo. Un ajuste directo no sale ahí: está en `git log`.
- **Un pendiente menor** es una línea en `## Pendientes` de `DECISIONES.md`. Si tu archivo no tiene ese título, agrégalo antes de `## Vigentes`.
  Para lo grave, y con el control de deuda activado, está `debt capture`.
- **Si no cabe**, cede primero lo terminado; después el alcance, «Qué no», lo que falta y los pendientes. Lo terminado
  sale entero antes de tocar un pedido o una regla. Luego se acortan los pedidos largos. Deja fuera bloques enteros,
  nunca media sublista, y dice cuánto falta y qué archivo leer. Las reglas de `DECISIONES.md` son lo último: solo si
  pasan de 700 letras pierden antes las más viejas de cada lista.
- **«Falta»** junta lo que pide la compuerta, lo que solo puede mirar una persona y las tareas sin marcar de `tasks.md`.

Termina con una línea `/goal` que puedes pegar para que tu agente repita. Para cuando la compuerta sale con `0`, o con `3`
si tienes que decidir algo, y te lo dice. Con `1` corrige y sigue, hasta 5 rondas; con `2` se detiene. Si trabajas directo
en la rama principal, esa línea solo cuenta lo que ya tiene commit.

En tu proyecto, corre cualquier comando de esta guía con `node .project-constructor/project-os.mjs <comando>`: encuentra
PEOS también si sus herramientas están en otra carpeta.

El agente recibe solo ese texto, sin la línea `/goal`, si admite un hook de inicio de sesión:

| Agente | Archivo sembrado | Cuándo llega | Límite del agente | Fuente |
| --- | --- | --- | --- | --- |
| Claude Code | `.claude/settings.json` | Al empezar, reanudar, limpiar y compactar | 10 000 caracteres | [hooks](https://code.claude.com/docs/en/hooks) |
| Codex | `.codex/hooks.json` | Al empezar, reanudar, limpiar y compactar. Apruébalo una vez con `/hooks` | Unos 2500 tokens | [hooks](https://learn.chatgpt.com/docs/hooks) |
| Cursor | Lee el de Claude Code | Al empezar una conversación | No publicado | [hooks de terceros](https://docs.grok.com/build/agents-window/reference/third-party-hooks) |
| Copilot CLI | Lee el de Claude Code | Al empezar y reanudar | 10 MiB | [hooks](https://docs.github.com/en/copilot/reference/hooks-reference) |
| Antigravity | `.agents/hooks.json` | Al empezar una conversación | No publicado | [hooks](https://antigravity.google/docs/hooks) |
| OpenCode | Ninguno: solo admite plugins con código | Lo pide `AGENTS.md` | — | [plugins](https://opencode.ai/docs/plugins) |

Leído en la documentación oficial el 24 de diciembre de 2026. Solo Claude Code y Codex avisan después de compactar;
en los demás, y en Copilot en la nube, `AGENTS.md` pide ejecutar `status`. Si PEOS no está instalado, falla o tarda
más de 8 segundos, el hook muestra lo mismo menos lo que falta, y dice por qué no pudo calcularlo. Nunca detiene al agente.
Antigravity no dice desde qué carpeta corre sus hooks: el comando pasa por Git, que lo lleva a la raíz, y fuera de un
proyecto con PEOS no escribe nada. Para apagarlo en tu copia: `git config project-os.sesion false`.

`project-os hooks` hace dos cosas en tu copia, una sola vez por clon:

- Activa `.githooks/pre-commit`, que corre `gate --staged`. Para ello cambia `core.hooksPath`. Si ya usas otros hooks, como
  husky o lefthook, no los toca: muestra la línea que tienes que agregar a tu pre-commit y sale con `1`. Para quitarlo:
  `git config --unset core.hooksPath`; `rollback` lo hace solo.
- Si alguno de los tres archivos de la tabla es tuyo y no tiene el hook de sesión, se lo suma y conserva lo demás. Si no
  puede leerlo, muestra qué agregar.

Mientras falte, `status` y el aviso de sesión lo recuerdan en una línea. Si borras `.githooks/pre-commit`, dejan de hacerlo.

El commit se detiene solo si la compuerta lo rechaza. Si no pudo revisarlo, pasa con un aviso que dice qué arreglar y lo
revisa la CI: falta `node`, PEOS no está instalado o es una versión anterior, o no se sabe cuál es tu rama principal.

La CI sembrada, `.github/workflows/project-os-gate.yml`, corre `gate --run` en todo PR y en cada push a la rama
principal. Con `--cierre`, que exige terminar, solo en un PR listo para revisar. Un push forzado no tiene con qué
compararse: avisa y no se revisa. Instala con npm, pnpm o yarn, según tu lock, y también donde PEOS tenga sus
herramientas. Si usas bun, agrega los pasos que lo preparan e instalan tus dependencias. El archivo es tuyo: suma
también los servicios o variables que necesiten tus pruebas. Para que un fallo impida fusionar, marca «Compuerta» como
check obligatorio en la protección de la rama; eso solo lo puedes hacer tú en GitHub.

## Dentro de Codex en Windows

Codex puede correr los comandos en un entorno cerrado que no deja a Node leer la salida de otros programas. PEOS lo
nota y usa archivos temporales, que borra al terminar: el resultado es el mismo que fuera.

Lo que PEOS no puede resolver es lo que hagan tus propias pruebas. `node --test` abre un proceso por archivo y ahí
falla, así que `gate --run` sale con `2`, «no evaluada», y pide permiso para correr el mismo comando fuera. No es un
fallo de tu código. Si tu corredor calla ese error y termina bien, la compuerta no lo nota y aprueba; lo cubre la CI. Si
un comando se cuelga dentro, puede quedar un programa corriendo; el mensaje lo avisa.

Codex tampoco deja escribir en `.git`. Por eso `git commit` y `project-os hooks` corren fuera, cuando le das permiso, y
ahí el commit se revisa como siempre. Si abres `.git` en la configuración de Codex, los commits de dentro entran sin
revisar, porque ningún hook de Git arranca ahí; los revisa la CI.

## Resultados y códigos de salida

Con todo en verde, cada control dice una línea. Un aviso o un fallo sale entero, con qué hacer. Lo que un control dio
por bueno, uno por uno, está en `--json`.

`bootstrap`, `sync` y `upgrade` dicen qué archivos crean, cambian, borran y conservan, cuáles chocan y por qué,
cómo deshacerlo y qué falta. Tras un corte dicen también qué comando se cortó, qué alcanzó a hacer y
[cómo salir](RECOVERY.md#ejecución-interrumpida). No imprimen el contenido: para verlo antes de escribir, agrega
`--diff`; después, usa `git diff`. Con `--adopt` muestra solo los archivos tuyos que cambian. Desde un script de npm va
después de `--`: `npm run project-os:sync:check -- --diff`. `--json` siempre trae el contenido.

`sync --check` distingue tres resultados:

- `IN_SYNC` (`0`): el estado administrado coincide.
- `PROVENANCE_MISMATCH` (`0`): solo difiere `packageHash`; la versión, blueprint, configuración,
  perfiles activos y formato del estado coinciden. El CLI explica el origen distinto, informa el hash
  guardado y el observado, no propone operaciones y no escribe en el destino. No requiere reparación.
- `DRIFT` (`1`): existe deriva real en archivos, configuración u otro campo del estado. Revisa las
  operaciones y diferencias antes de decidir si aplicas `sync`. Si alguien editó un archivo de PEOS, la salida
  dice cuál y cómo recuperarlo.

Si los archivos coinciden pero el PEOS instalado es de una versión anterior, sale con `2` (`TOOLCHAIN_OUTDATED`) y el
comando que lo pone al día: esas herramientas no conocen los comandos sembrados. Si es al revés, y el comando que
ejecutaste es más viejo que el proyecto, `upgrade`, `sync` y `bootstrap` salen con `2` (`CLI_OUTDATED`), no escriben
nada y dan el mismo comando con la versión que corresponde.

La salida `--json` incluye `plan.stateChanges`, una lista con `field`, `saved` y `observed` para cada
campo de estado cambiado. La salida humana nombra los mismos campos y valores; no deja un `state=update`
sin explicar qué cambió.

Los códigos de salida del CLI, salvo los de `gate` y `hooks`, son:

| Código | Significado |
| --- | --- |
| `0` | Éxito. Incluye `IN_SYNC` y el aviso no bloqueante `PROVENANCE_MISMATCH`. |
| `1` | Deriva real detectada por un check. |
| `2` | Argumentos, entrada o estado inválidos/incompatibles. |
| `3` | Fallo transaccional; inspecciona el journal y sigue [recuperación](RECOVERY.md). |

Por ello, `npm run project-os:check` continúa con sus otros checks ante un desajuste de procedencia y
sigue fallando cuando hay deriva real.

El upstream no debe bootstraperse sobre sí mismo: quien mantiene este repositorio sigue
[operación upstream](UPSTREAM_OPERATIONS.md) y [CONTRIBUTING en GitHub](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/CONTRIBUTING.md).

## Siguiente paso

Con el entorno comprobado, continúa con el prompt que corresponda a tu etapa.
La [matriz de compatibilidad](COMPATIBILITY.md) explica qué prepara cada agente y qué aún necesita
verificación en su entorno.

## Arranque acordado por el proyecto

Si eliges usar esta lista al iniciar un proyecto, conserva el marcador en los primeros 512 bytes y los nombres exactos en `ARRANQUE.md`.
El archivo y las decisiones pertenecen al proyecto. El constructor no modifica originales ni aplica este recorrido
a documentos que carezcan del marcador.

```md
<!-- peos-intake:v1 -->
- [ ] Fuentes
- [ ] Intención
- [ ] Alcance
- [ ] Prototipo
- [ ] Datos y funciones
```

Marca cada paso resuelto con `[x]`. `status` informa de los pendientes. Los tres primeros pasos son necesarios
para `readiness-check --phase propose`. La primera línea de `ALCANCE.md` identifica la versión, por ejemplo
`# Alcance v1`. Bajo `## Entra` identifica cada punto con `- [dicho]` o `- [decidido por el agente]`.
Mientras figure un supuesto, acláralo antes de aprobar. Conserva los originales en una carpeta excluida de Git.

Tras la aprobación explícita de la persona, registra en `DECISIONES.md` una línea como
`- 2026-12-01 | Alcance | v1 | aprobado | <sha256>`. Calcula la huella del documento en UTF-8 con saltos LF
y sin espacios ni saltos finales. Solo si la persona omite el paso antes de redactar el alcance, registra `omitido` y el motivo en vez de la huella.
La última decisión manda. La comprobación vincula el documento y la decisión registrada. La persona y su agente
siguen siendo responsables de la autenticidad y de conservar el texto de la aprobación en el espacio privado.
