## Why

Si `opsx-adapt` muere antes de guardar `journal.json`, queda bloqueado. `opsx-check` recomienda repetirlo, con un ejecutable que el paquete no instala, y vuelve a fallar.

Refs [#251](https://github.com/IgnacioBarEsp/project-engineering-os/issues/251), hermano de [#247](https://github.com/IgnacioBarEsp/project-engineering-os/issues/247) y parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «Que sean útiles y que no estorben».

## What Changes

- `opsx-adapt` y `opsx-check` ignoran una carpeta de transacción sin journal, aunque tenga copias, y no la borran.
- Con un journal ilegible se detienen y dicen qué carpeta mover y qué orden ejecutar.
- Los consejos de `opsx-check` usan `npm run project-os:opsx:adapt`, que existe en todo proyecto con PEOS.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `runtime`: qué pasa después de un corte de `opsx-adapt`.

## Impact

`src/opsx-adapt.mjs` y `src/opsx-check.mjs`. No cambia el formato del journal.
