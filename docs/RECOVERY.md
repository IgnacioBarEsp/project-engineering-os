# Recuperación

Esta guía responde una pregunta: **¿cómo vuelvo a un estado conocido sin perder trabajo?** Las operaciones
mutables dejan una transacción verificable; el rollback usa esa evidencia en lugar de borrar el historial.

**Úsala si:** un bootstrap, sync, upgrade o PR se interrumpió o encontró contenido inesperado.

Cada bootstrap, sync o upgrade crea una transacción antes de escribir. La salida incluye su ID.

## Interpretar `sync --check`

- `IN_SYNC` (código `0`): no hay diferencias administradas.
- `PROVENANCE_MISMATCH` (código `0`): solo difiere el `packageHash` del CLI; el resultado nombra el valor
  guardado y el observado, no propone operaciones y no cambia el repositorio. Es informativo y no
  requiere reparación. Si esperabas usar una release concreta, comprueba que el comando se ejecutó desde
  esa distribución y no desde un checkout distinto.
- `DRIFT` (código `1`): revisa cada operación y campo de estado informado. Conserva las ediciones del
  proyecto y ejecuta el `sync` mutante solo después de aceptar el plan.

Los códigos `2` y `3` indican entrada/estado inválidos o un fallo transaccional, respectivamente. Para
`3`, conserva el journal y usa la sección de ejecución interrumpida antes de reintentar o revertir. El
check es read-only en todos estos casos.

## Ejecución interrumpida

Repite exactamente el comando y versión originales. Si blueprint, configuración o contenido planeado no
cambiaron, el journal permite reanudar. `sync --check` y `upgrade --check` dicen qué comando se cortó y qué alcanzó a
hacer.

Si editaste algún archivo después del corte, no lo borres para repetir: la transacción se detiene. Guarda aparte lo tuyo,
devuelve el archivo con `git restore` (o bórralo si es nuevo) y cancela la transacción.

Si el corte ocurrió antes de guardar el journal, la transacción no había escrito nada; `profile` pudo dejar
declarado el perfil: repite la orden. La carpeta vacía puede quedarse donde está. Si hay respaldos sin journal,
o el journal no se puede leer, la orden se detiene y dice cómo seguir. Esos respaldos no llevan el nombre del
archivo original: para deshacer lo que quedó a medias usa Git.

## Cancelar la transacción

```sh
npx --yes create-project-engineering-os@<VERSION> rollback --target . --transaction <id>
```

`<VERSION>` es la que ejecutaste al cortarse. Va con `npx` porque tras un corte los archivos de PEOS pueden no estar.

El rollback verifica hashes antes de restaurar. Si detecta una edición posterior, se detiene sin aplicar
una restauración parcial. Conserva esa edición, revisa el journal y decide manualmente.

Los comandos de OpenSpec de tus agentes son la excepción: el rollback de una actualización conserva los que cambiaste
después, los nombra y devuelve los demás. Sus copias están en `.project-constructor/opsx-transactions`, que Git ignora. Si
la borraste, los adapta a la versión que volvió y nombra los que no pudo devolver.

Si el rollback se corta, `sync`, `upgrade` y `bootstrap` se detienen con `ROLLBACK_INCOMPLETE` y dan el comando que lo
termina: es el mismo `rollback`, con el mismo id. Si en vez de terminarlo restauras el proyecto con Git, no queda nada
pendiente y puedes seguir.

Si ves `TRANSACTION_JOURNAL_UNSAFE`, ese registro nombra una ruta fuera del proyecto o dentro de `.git`, y PEOS nunca escribe
registros así: puede haber llegado con el repositorio. No se usó ni se cambió nada. Mueve la carpeta que indica el mensaje
fuera de `.project-constructor/transactions` y repite la orden.

## Fallo de `--open-pr`

El PR se prepara en una copia temporal, a partir de lo que hay en GitHub. Tu carpeta, tus ramas y tus commits no cambian,
así que no hay nada que deshacer. Corrige la causa que dice la salida y repite el mismo comando: si la rama ya se había
publicado, sigue desde ella y abre su PR. Si esa rama tiene cambios que no hizo la orden, no la toca y los nombra. Cuando
el proyecto necesita pasos en tu carpeta, la salida da la orden exacta. El CLI nunca hace merge.

Si el proceso se cerró a la fuerza, puede quedar la copia. Búscala con `git worktree list`: su nombre empieza por
`project-os-copia-`. Bórrala con
`git -c core.longpaths=true worktree remove --force "<ruta>"`; no contiene trabajo tuyo.

Nunca borres el registro de deuda para reanudar un plan, no elimines journals como reparación y no uses
`git reset --hard`.

## Después de recuperar

Repite el check que falló y conserva su salida. Si el problema es de versión o plataforma, revisa
[compatibilidad](COMPATIBILITY.md); si dejó hallazgos residuales, clasifícalos con
[Debt Control Loop](DEBT_CONTROL.md).
