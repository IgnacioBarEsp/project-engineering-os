## Context

`debt check` detecta una captura interrumpida reaplicando cada assessment sobre una copia del registro: si algo cambiaría, faltó escribirlo. Eso supone que ningún flujo posterior cambia lo que otro decidió. Resolver una excepción ya rompía ese supuesto, y reabrir items lo rompería en cada regresión.

## Decisions

**La captura anota a quién dejó atrás.** Antes de escribir, `capture` busca los assessments que estaban reflejados y dejan de estarlo por este cambio, y agrega su flujo a `registry.superseded`. Al reaplicarlos se omiten sus cierres y excepciones; sus hallazgos se siguen exigiendo, así que borrar un item todavía se detecta. El campo aparece solo cuando hace falta.

Descartado: reaplicar por fecha, porque es del día y la declara el autor; dar por buena la historia vieja, porque ocultaría una interrupción real; y guardar el cierre en el item, porque no cubre lo que se cerró antes de existir como item.

**Reabrir usa la clasificación nueva.** Si no, un menor que vuelve como bloqueador contaría como menor. Un `duplicate` conserva la clasificación del item, porque no trae una propia. Por lo mismo, confirmar como bloqueador un menor abierto o exceptuado lo reabre: la excepción aceptó otra cosa.

**Dentro de un assessment, confirmar va antes que cerrar.** Así el orden de la lista no cambia el resultado.

**Una excepción vieja sobre un item ya cerrado se omite al reaplicar.** Repara los registros que una versión anterior dejó en FAIL tras resolver una excepción. En una captura nueva sigue siendo un error.

**`--target` y `--root` son la misma opción** y gana la última, para que se pueda agregar a un script que ya trae una ruta.

## Risks

Relajar la comprobación podría ocultar una interrupción. Las pruebas interrumpen un hallazgo, un cierre, una excepción y una reapertura, y borran un item.

Los demás registros en FAIL de versiones anteriores no guardan el orden de las decisiones. Recapturar el flujo señalado puede imponer su decisión vieja sobre una posterior, incluso cerrar un bloqueador. El mensaje pide repetir la decisión vigente en un flujo nuevo; no se puede deducir cuál es.

## Rollback

Revertir el commit. La versión anterior ignora `superseded` y volvería a marcar FAIL en esos flujos.
