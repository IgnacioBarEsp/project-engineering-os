## Decisions

**Sin journal ni respaldos no se escribió nada.** `createTransaction` guarda el journal antes de devolver el control; los respaldos y los archivos del proyecto se escriben después. Lo confirma una prueba que mata el proceso en ese punto.

**Ignorar, no borrar.** La carpeta no estorba, y borrar transacciones por cuenta propia queda fuera del pedido.

**Límite.** Si alguien borra a mano el journal de una transacción que solo creó archivos, no quedan respaldos que la delaten y también se ignora.

## Rollback

Revertir el commit. Vuelve el bloqueo; no hay datos que migrar.
