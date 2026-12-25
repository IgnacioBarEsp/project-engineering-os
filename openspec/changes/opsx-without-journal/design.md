## Decisions

**Las copias no prueban un cambio.** `opsx-adapt` escribe primero las copias, luego el journal y al final los archivos del proyecto. Sin journal no tocó ninguno. En #247 es al revés: allí un respaldo sin journal sí detiene la orden.

**Mover la carpeta y repetir basta.** `opsx-adapt` calcula sus cambios sobre lo que haya en disco y cada archivo se escribe entero. Tras un corte a mitad, el resultado es el mismo que sin corte, y una edición propia se conserva.

**Una sola regla.** `opsx-adapt` y `opsx-check` leen el journal con la misma función, y `opsx-adapt` los lee todos antes de revertir. El consejo no promete las copias: se llaman por hash y sin journal no se sabe de qué archivo son.

## Rollback

Revertir el commit. Vuelve el bloqueo; no hay datos que migrar.
