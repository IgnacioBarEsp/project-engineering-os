## Why

El control de deuda da tres resultados falsos, reproducidos en `main` (`7073033`):

- FAIL por «captura interrumpida» cuando un flujo posterior resuelve o renueva una excepción, o cuando reaparece un bug que otro flujo cerró en su propio assessment. Seguir la recuperación sugerida empeora el registro.
- PASS cuando un bloqueador resuelto reaparece: suma una aparición y sigue `resolved`.
- PASS cuando se usa `--target`: la CLI de deuda lo ignora y revisa la carpeta actual.

Refs [#219](https://github.com/IgnacioBarEsp/project-engineering-os/issues/219), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## What Changes

- Un item cerrado que un flujo nuevo confirma, o marca como duplicado, vuelve a `open`. También el que confirma como más grave de lo registrado, aunque tuviera una excepción.
- `capture` anota en `registry.superseded` los flujos cuyo cierre o excepción dejó atrás; `debt check` ya no se los exige.
- `project-os debt` acepta `--target` igual que `--root` y termina en 2 ante una opción desconocida, un valor ausente, un argumento de más o una carpeta que no existe.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `debt-control`: se agregan la reapertura, la historia superada y el rechazo de argumentos que la CLI no entiende.

## Impact

`src/debt/capture.mjs`, `schema.mjs`, `gates.mjs` y `cli.mjs`, con sus pruebas y la guía. Los assessments no cambian de formato y el registro de este repositorio sigue en PASS sin editarlo. Un script que pasaba opciones inexistentes a `project-os debt` ahora falla en vez de recibir un resultado equivocado.

Fuera: reabrir lo capturado con versiones anteriores y editar items del registro propio.
