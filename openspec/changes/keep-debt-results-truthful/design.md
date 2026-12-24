## Context

`debt check` detecta una captura interrumpida reaplicando cada assessment sobre una copia del registro: si algo cambiaría, faltó escribirlo. Eso supone que ningún flujo posterior cambia lo que otro decidió. Resolver una excepción ya rompía ese supuesto, y reabrir items lo rompería en cada regresión.

## Decisions

**La captura anota a quién dejó atrás.** Antes de escribir, `capture` busca los assessments que estaban reflejados y dejan de estarlo por este cambio, y agrega su flujo a `registry.superseded`. Al reaplicarlos se omiten sus cierres y excepciones; sus hallazgos se siguen exigiendo, así que borrar un item todavía se detecta. El campo aparece solo cuando hace falta.

Descartado: reaplicar por fecha, porque es del día y la declara el autor; dar por buena la historia vieja, porque ocultaría una interrupción real; y guardar el cierre en el item, porque no cubre lo que se cerró antes de existir como item.

**Reabrir usa la clasificación nueva.** Si no, un menor que vuelve como bloqueador contaría como menor. Un `duplicate` conserva la clasificación del item, porque no trae una propia.

**Una excepción vieja sobre un item ya cerrado se omite al reaplicar.** Repara los registros que quedaron en FAIL con versiones anteriores. En una captura nueva sigue siendo un error.

**`--target` y `--root` son la misma opción** y gana la última, para que se pueda agregar a un script que ya trae una ruta.

## Risks

Relajar la comprobación podría ocultar una interrupción. Las pruebas interrumpen un hallazgo, un cierre, una excepción y una reapertura, y borran un item.

## Rollback

Revertir el commit. La versión anterior ignora `superseded` y volvería a marcar FAIL en esos flujos.
