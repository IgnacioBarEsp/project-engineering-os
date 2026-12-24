## Why

Trabajar normal deja un proyecto con PEOS en rojo. `npm install <paquete>` o una línea en el README producen `DRIFT` y `doctor` en FAIL, y un clon en Windows con `core.autocrlf=true` nace con 68 conflictos. Nada está mal en ninguno de los casos, y una alarma que salta a diario se deja de mirar.

Refs [#232](https://github.com/IgnacioBarEsp/project-engineering-os/issues/232), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## What Changes

- Editar un archivo que PEOS no gobierna deja de contar como deriva. Borrarlo sí se informa, y cambiar la configuración o las fuentes del harness también.
- `sync`, `upgrade` y `doctor` comparan los archivos gobernados sin distinguir CRLF de LF.
- El `.gitignore` sembrado cubre también `.project-constructor/opsx-transactions/`.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `runtime`: el requisito de ownership precisa qué cuenta como edición de un archivo gobernado y qué no.

## Impact

Cambian `src/state.mjs`, `src/plan.mjs`, `src/doctor.mjs` y `blueprint/core/gitignore`. No cambia el formato del estado, ni lo que escriben `sync` y `upgrade`, ni se siembra ningún archivo nuevo.

Los proyectos ya creados reciben el arreglo de deriva al actualizar la CLI. La línea del `.gitignore` solo llega a proyectos nuevos, porque ese archivo es del proyecto.
