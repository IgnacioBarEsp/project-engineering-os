# Guía para agentes

Archivo generado: no lo edites. Para cambiar las reglas de este proyecto, edita `.project-os/instructions.md` y ejecuta `npm run project-os:sync`. Salen al final y mandan si contradicen la guía.

## Lee primero

1. La petición completa de la persona.
2. `node .project-constructor/project-os.mjs status`: qué se pidió, qué falta, qué no se hará y qué se decidió. Ejecútalo al empezar y tras compactar, salvo que ya veas ese texto. Si un cambio abierto cubre lo pedido, síguelo; no abras otro.
3. El código, las pruebas y la spec (`openspec/specs/`) de lo que vas a tocar.
4. Si eres Codex, OpenCode o Antigravity: las reglas de `.project-os/path-rules.json` para esos archivos.

Para más: [índice](docs/engineering/README.md).

Si solo hay archivos de PEOS, lee `.project-os/historias.md` antes de programar: propón las dos o tres que vengan al caso, reescritas con las palabras de la persona, y pregunta lo que falte. Lo que sea decidir termina en `DECISIONES.md`; construir sigue el flujo.

## Flujo

1. **Pedido.** Anota cada cosa que pidió la persona, con sus palabras y un id: `P1`, `P2`. Si se te ocurre algo más, proponlo; no lo construyas.
   - Lo que decida o rechace va en `DECISIONES.md`, y también toda regla que siga valiendo, aunque la diga de pasada. Anótala en el momento, al final de su lista: una línea por regla, con sus palabras. Un detalle menor pendiente, en `## Pendientes`; bórralo al hacerlo.
2. **Cambio.** Un ajuste de hasta 80 líneas sin riesgo se hace directamente, con su prueba: también un campo más que se guarda donde ya se guardaban los otros. Si una spec publicada deja de ser cierta, corrígela y dilo a la persona. Para lo demás, abre un cambio antes de programar.
   - Tiene riesgo lo que no se arregla devolviendo el código: borrar o transformar datos ya guardados, mandar fuera datos de personas, cuentas y permisos, pagos, y todo archivo sensible para la compuerta.
   - Ábrelo con `node .project-constructor/openspec.mjs new change <id>`; no uses una OpenSpec global.
   - En `proposal.md`, `## Pedido` con una línea por pedido (`- P1: «…»`), `## Alcance` solo con las rutas que vas a tocar, entre comillas invertidas, y las prohibidas (``- No tocar: `ruta` ``; los motivos, en otra sección), y `## Qué no`.
   - En `specs/`, al menos un escenario por pedido, con su id en el título. Cada requisito lleva `SHALL` y cada escenario `**WHEN**` y `**THEN**`, también en español.
   - Con riesgo, además `design.md`: qué puede salir mal y cómo se deshace. `tasks.md`, solo si son varios pasos.
   - Compruébalo con `npm run sdd:ready:propose -- --change <id>`, enseña pedido y alcance, y espera un «sí». Basta uno por cambio.
3. **Prueba.** Escribe primero la prueba de cada escenario y comprueba que falla. Cítala en él: ``- **PRUEBA** `archivo` :: título``. Si solo se puede mirar: `- **PRUEBA** manual: qué mirar`.
4. **Revisión limpia.** Si abriste un cambio, con todo en verde, pide a un agente con contexto nuevo que intente refutarlo. Dale solo el pedido, la spec y el diff. Corrige lo grave; máximo dos rondas.

Si necesitas una ruta fuera del alcance, añádela a `## Alcance` y dilo; si está prohibida, pregunta antes.

## Verifica

- Antes de cada commit: `node .project-constructor/project-os.mjs gate --staged`. Si falla, corrige la causa.
- Antes de decir «listo»: corre las pruebas, el lint, los tipos y el build que tenga el proyecto, y muestra el resultado.
- Antes de archivar un cambio, y de fusionarlo: `npm run sdd:ready:archive -- --change <id>`. Qué exige: [flujo completo](docs/engineering/SDD_WORKFLOW.md).
- Si tocaste `.project-os/` u `openspec/`: `npm run project-os:check`.
- {{PROJECT_OS_PROFILES}}
- Al terminar, responde pedido por pedido: hecho, no hecho o sin probar. Un control omitido no cuenta como aprobado.

## Pregunta antes de

- Elegir o cambiar framework, base de datos o proveedor. Da opciones con costo y licencia, y recomienda una.
- Pagar, aceptar una licencia o iniciar sesión en nombre de la persona.
- Hacer `git push`, abrir o fusionar un PR, publicar, desplegar o cambiar algo en un servicio externo.
- Borrar datos o trabajo, o sumar un riesgo que no pidió.
- Cambiar por tu cuenta `.project-os/`, los hooks o la CI.

## Nunca

- `git push --force`, `git reset --hard`, `git clean -f` ni `--no-verify`.
- Mostrar, copiar o guardar un secreto. Nombra la variable, no su valor.
- Debilitar u omitir una prueba para que pase.
- Pisar o revertir cambios que no hiciste.{{PROJECT_OS_DENIALS}}

Antes de una acción externa o destructiva, lee `.project-os/permissions.json`. Si difiere de estas listas, manda ese archivo: `allow` es hacerla, `ask` preguntar y `deny` no hacerla.

## Si algo falla

- Dos veces seguidas: para. Di qué probaste y qué salió, y ofrece seguir, recortar o aplazar.
- Si el pedido, la spec y el código se contradicen, dilo antes de elegir.

## Reglas de este proyecto

{{PROJECT_OS_INSTRUCTIONS}}
