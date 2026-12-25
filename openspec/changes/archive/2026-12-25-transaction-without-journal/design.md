## Decisions

**Sin journal ni respaldos, la transacción no había escrito nada.** `createTransaction` guarda el journal antes de devolver el control; los respaldos y los demás archivos van después. `profile` pudo dejar declarado el perfil antes de empezarla: repetir la orden lo termina. Lo confirman dos pruebas que matan el proceso en ese punto.

**Una sola regla.** Los comandos, `rollback` y `doctor` leen las transacciones con las mismas funciones. El consejo usa Git: los respaldos se llaman por hash; sin journal no se sabe de qué archivo son. Mover la carpeta sin deshacer los archivos nuevos acaba en `PLAN_CONFLICT`.

**Ignorar, no borrar.** La carpeta no estorba, y borrar transacciones por cuenta propia queda fuera del pedido. Límite: si alguien borra a mano el journal de una transacción que solo creó archivos, no quedan respaldos que la delaten y también se ignora.

## Rollback

Revertir el commit. Vuelve el bloqueo; no hay datos que migrar.
