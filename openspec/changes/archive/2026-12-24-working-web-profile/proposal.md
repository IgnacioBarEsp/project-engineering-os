## Why

El perfil `ui` no se puede usar. En npm 1.0.0 deja `doctor` en FAIL permanente. En `main` hay que editar dos JSON a mano y escribir un recibo con 13 entradas, cada una con ruta y SHA-256, que solo prueba que alguien calculó bien los hashes de sus propios archivos.

Refs [#235](https://github.com/IgnacioBarEsp/project-engineering-os/issues/235), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## What Changes

- `project-os profile enable <perfil>` y `profile disable <perfil>`: un comando en vez de dos ediciones coordinadas.
- Con `ui` activo, `doctor` informa si el proyecto declara `lint`, `typecheck`, `test` y `build`. Si falta uno es WARN con causa y arreglo.
- Se retira el recibo con hashes de los siete perfiles técnicos. Los que `doctor` no puede comprobar quedan en SKIP.
- `.project-os/web-check.mjs`, opcional: se siembra solo con `ui` activo y es del proyecto. Guarda capturas para una lectura en frío, con una guía breve.

## Capabilities

### Modified Capabilities

- `runtime`: activación de perfiles, resultado de `doctor` para perfiles activos y plantilla web.

## Impact

El recibo nunca se publicó en npm. Quien siga `main` puede borrar los suyos; el núcleo no los toca. El núcleo no agrega dependencias: Playwright y axe las instala el proyecto.

En una web adoptada, `doctor` sigue en FAIL porque la adopción no instala las herramientas de PEOS. Ese es otro cambio de #223.
