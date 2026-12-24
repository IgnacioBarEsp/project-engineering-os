## Why

Node 26 es Active LTS desde el 28 de octubre de 2026 y nodejs.org la ofrece como versión LTS, pero toda orden de PEOS termina con `NODE_VERSION_UNSUPPORTED`. La spec pedía revisar el rango ese día y la revisión no se hizo.

Refs [#240](https://github.com/IgnacioBarEsp/project-engineering-os/issues/240), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223) y de [#236](https://github.com/IgnacioBarEsp/project-engineering-os/issues/236).

## What Changes

- El rango soportado pasa a `^22.22.0 || ^24.18.0 || ^26.13.0` en la CLI, `doctor`, los manifiestos, los locks y lo que recibe un proyecto nuevo.
- El rango se define en `src/runtime-support.mjs`; una prueba falla si otro archivo declara uno distinto.
- La CI del núcleo prueba 22.22.0, 24.x y 26.x en tres sistemas. La sembrada prueba 24.x en tres sistemas y las otras dos en Linux.
- La política de compatibilidad explica cada mínimo y fija la próxima revisión para el 30 de abril de 2027, fin de vida de Node 22.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `runtime`: el requisito de líneas LTS incluye Node 26 y cambia la matriz exigida.

## Impact

Cambio compatible: nadie pierde soporte. `create-project-engineering-os@1.0.0` conserva su rango; Node 26 funciona desde la versión siguiente. Node 24 sigue como línea recomendada y `.nvmrc` no cambia. La app Companion queda igual.

Un proyecto existente recibe el rango de la herramienta al actualizar, pero `engines.node` de su `package.json` es suyo: `upgrade` no lo toca y el CHANGELOG indica cómo cambiarlo.
