## Qué puede salir mal
- **Borrar algo editado.** El hash del registro de una semilla del proyecto cambia con cada edición, así que no dice si alguien la tocó. Se compara con el contenido que publicó npm. Ante la duda se conserva.
- **Dejar de enviar la deuda en silencio.** `mode: auto` miraba si existía `product-os.json`. Ahora mira también si PEOS está instalado. Quien había borrado ese archivo para no enviarla debe poner `mode: off`; el CHANGELOG lo dice.
- **Que un corte deje el borrado a medias.** Repetir `upgrade` lo termina con el mismo registro de transacción.
- **Que caduque el recibo del Project sin aviso previo.** `freshness` avisaba 30 días antes; `check:upstream-doctor` solo falla al vencer (23 de marzo de 2027). La guía de operación lo dice.

## Cómo se deshace
`project-os rollback` devuelve los archivos byte a byte. En este repositorio, revertir el PR.
