## Context

El estado instalado guarda un hash por archivo. Para los archivos gobernados es un contrato; para los del proyecto es solo la última observación, pero `comparableState` trataba ambos igual. Y todos los hashes se calculan sobre bytes, así que el CRLF que escribe Git en Windows parece una edición.

## Decisions

**Solo el hash de archivos `constructor` entra en la comparación.** Es el mismo criterio que ya usa `doctor`. En un overlay humano, el bloque administrado sigue protegido por `managedHash`, que ya normalizaba también el `CR` suelto; el paquete no siembra ninguno.

**Un archivo del proyecto que falta sigue siendo deriva.** Borrar `.project-os/debt/config.json` apaga el control de deuda, y sin esta señal todo quedaba en verde. Un `sync` acepta el borrado, como antes.

**Ignorar el fin de línea al comparar, en vez de sembrar `.gitattributes`.** Sembrarlo con `* text=auto eol=lf` también deja 0 conflictos en un proyecto nuevo, pero:

- un proyecto que ya tiene el suyo choca con `PLAN_CONFLICT`, en `bootstrap` y al hacer `upgrade` desde 1.0.0, o hay que avisarle y que lo edite a mano;
- no arregla los clones que ya existen, que habría que normalizar;
- impone una política de fin de línea a todo el código del usuario.

Comparar sin distinguir CRLF de LF cubre los tres casos sin archivos, avisos ni pasos nuevos.

**La tolerancia es solo `CRLF` = `LF`.** Se aplica sobre bytes, sin decodificar, y no iguala un `CR` suelto, espacios ni saltos finales. Las transacciones siguen comparando bytes exactos antes de escribir.

## Risks

Convertir a mano un archivo gobernado de LF a CRLF ya no se informa. No cambia su contenido y Git lo hace por su cuenta.

Los recibos de perfiles técnicos comparan bytes exactos de sus artefactos, así que fallan en un clon con CRLF. `upgrade --check` sigue dando `DRIFT` tras `npm install`. Los dos ya pasaban y quedan fuera de este cambio.

## Rollback

Revertir el commit. El estado instalado conserva su formato y la versión anterior lo lee igual.
