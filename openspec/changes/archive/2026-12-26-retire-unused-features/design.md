## Qué puede salir mal
- **Borrar algo editado.** Se borra solo si el archivo coincide, salvo el fin de línea, con lo que el registro dice que PEOS sembró. Ante la duda se conserva.
- **Dejar de enviar la deuda en silencio.** `mode: auto` miraba si existía `product-os.json`. Ahora mira también si PEOS está instalado.
- **Encender un envío apagado.** Quien borró ese archivo para no enviar la deuda la vería publicada en su GitHub. El registro de PEOS conserva que lo quitó, también después de `upgrade`, y `debt sync` queda apagado hasta que la persona escriba el modo.
- **Que un corte deje el borrado a medias.** Repetir `upgrade` lo termina con el mismo registro de transacción.
- **Que caduque el recibo del Project sin aviso previo.** `freshness` avisaba 30 días antes; `check:upstream-doctor` solo falla al vencer (23 de marzo de 2027). La guía de operación lo dice.

## Cómo se deshace
`project-os rollback` devuelve los archivos byte a byte. En este repositorio, revertir el PR.
