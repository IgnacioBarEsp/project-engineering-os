# Guía para agentes

Archivo generado: no lo edites. Para cambiar las reglas de este proyecto, edita `.project-os/instructions.md` y ejecuta `npm run project-os:sync`. Esas reglas, al final de este archivo, mandan si contradicen la guía.

## Lee primero

1. La petición completa de la persona.
2. En qué va el trabajo: `node .project-constructor/project-os.mjs status` dice qué se pidió, qué falta y qué se decidió. Ejecútalo al empezar y después de compactar, salvo que ya veas ese texto en la conversación. Si un cambio abierto cubre lo pedido, síguelo en vez de abrir otro.
3. El código, las pruebas y la spec (`openspec/specs/`) de lo que vas a tocar.
4. Si eres Codex, OpenCode o Antigravity: las reglas de `.project-os/path-rules.json` que apliquen a esos archivos.

Abre solo si hace falta: [flujo completo](docs/engineering/SDD_WORKFLOW.md), [qué fuente manda](docs/engineering/SOURCES_OF_TRUTH.md), [índice](docs/engineering/README.md). Si la carpeta está recién creada, empieza por [clasificar el proyecto](docs/engineering/PROMPT_ROUTER_INICIO.md).

## Flujo: pedido → cambio → prueba → revisión limpia

1. **Pedido.** Anota cada cosa que pidió la persona, con sus palabras y un id: `P1`, `P2`. Si se te ocurre algo más, proponlo; no lo construyas.
   - Lo que decida o rechace va en `DECISIONES.md`, y también toda regla que siga valiendo después de este pedido, aunque la diga de pasada («esa carpeta no se toca»). Anótala en el momento, al final de su lista: una línea por regla, con sus palabras.
2. **Cambio.** Un ajuste de hasta 80 líneas que no toque datos, acceso ni dinero se hace directamente. Para todo lo demás, abre un cambio antes de programar.
   - Si el pedido está en un issue de GitHub, primero `npm run sdd:ready:propose -- --issue <n>`.
   - Ábrelo con `node .project-constructor/openspec.mjs new change <id>`; no uses una OpenSpec global.
   - En `proposal.md`, `## Pedido` con una línea por pedido (`- P1: «…»`), `## Alcance` solo con las rutas que vas a tocar, entre comillas invertidas, y las prohibidas (``- No tocar: `ruta` ``; los motivos, en otra sección), `## Criterios` y `## Qué no`. Si no hay issue, compruébalo con `npm run sdd:ready:propose -- --change <id>`.
   - En `specs/`, al menos un escenario por pedido, con su id en el título. Cada requisito lleva `SHALL` y cada escenario `**WHEN**` y `**THEN**`, también en español.
   - Si toca datos, acceso o dinero, `design.md` con qué puede salir mal y cómo se deshace.
   - Enseña pedido y alcance, y espera un «sí». Basta uno por cambio.
3. **Prueba.** Escribe primero la prueba de cada escenario y comprueba que falla. Cítala en el escenario: ``- **PRUEBA** `archivo` :: título``. Si solo se puede mirar: `- **PRUEBA** manual: qué mirar`.
4. **Revisión limpia.** Con todo en verde, pide a un agente con contexto nuevo que intente refutar el resultado. Dale solo el pedido, la spec y el diff. Corrige lo grave; máximo dos rondas.

Si necesitas tocar una ruta fuera del alcance, añádela a `## Alcance` y dilo; si está prohibida, pregunta antes.

## Verifica

- Antes de cada commit: `node .project-constructor/project-os.mjs gate --staged`. Si falla, corrige la causa.
- Antes de decir «listo»: ejecuta las pruebas, el lint, los tipos y el build que tenga el proyecto, y muestra comandos y resultado.
- Al terminar un cambio, y antes de fusionarlo: `node .project-constructor/openspec.mjs archive <id>`. Corre el cierre y las pruebas; si algo falla, no archiva. Qué exige: [flujo completo](docs/engineering/SDD_WORKFLOW.md).
- Si tocaste `.project-os/` u `openspec/`: `npm run project-os:check`.
- {{PROJECT_OS_PROFILES}}
- Al terminar, responde pedido por pedido: hecho, no hecho o sin probar. Un control omitido no cuenta como aprobado.

## Pregunta antes de

- Elegir o cambiar framework, base de datos o proveedor. Da opciones con costo y licencia, y recomienda una.
- Pagar, aceptar una licencia o iniciar sesión en nombre de la persona.
- Hacer `git push`, abrir o fusionar un PR, publicar, desplegar o cambiar algo en un servicio externo.
- Borrar datos o trabajo, o ampliar el alcance a datos, acceso o dinero.
- Cambiar por tu cuenta `.project-os/`, los hooks o la CI.

## Nunca

- `git push --force`, `git reset --hard`, `git clean -f` ni `--no-verify`.
- Mostrar, copiar o guardar un secreto. Nombra la variable, no su valor.
- Debilitar u omitir una prueba para que pase.
- Pisar o revertir cambios que no hiciste.{{PROJECT_OS_DENIALS}}

Antes de una acción externa o destructiva, lee `.project-os/permissions.json`. Si difiere de estas listas, manda ese archivo: `allow` es hacerla, `ask` preguntar y `deny` no hacerla.

## Si algo falla

- La primera vez: lee el error entero, busca la causa y cambia de enfoque.
- La segunda vez seguida: para. Di qué probaste y qué salió, y ofrece seguir, recortar o aplazar.
- Si el pedido, la spec y el código se contradicen, dilo antes de elegir.

## Reglas de este proyecto

{{PROJECT_OS_INSTRUCTIONS}}
