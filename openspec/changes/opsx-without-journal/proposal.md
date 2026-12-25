## Why

Si `opsx-adapt` muere antes de guardar `journal.json`, queda bloqueado. `opsx-check` recomienda repetirlo, con un ejecutable que el paquete no instala, y vuelve a fallar.

Refs [#251](https://github.com/IgnacioBarEsp/project-engineering-os/issues/251), hermano de [#247](https://github.com/IgnacioBarEsp/project-engineering-os/issues/247) y parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «Que sean útiles y que no estorben».

## What Changes

- `opsx-adapt` y `opsx-check` ignoran una carpeta de transacción sin journal, aunque tenga copias, y no la borran.
- Si no se puede revertir (journal ilegible, copia dañada o archivo editado), se detienen sin cambiar nada y dicen qué carpeta mover antes de repetir la orden.
- `opsx-adapt` retira los temporales de PEOS que un corte dejó junto a los archivos generados.
- Los consejos de `opsx-check` y `doctor` nombran `project-os` o un script de PEOS, no un ejecutable que no existe.

## Capabilities

### Modified Capabilities

- `runtime`: qué pasa después de un corte de `opsx-adapt`.

## Impact

`src/opsx-adapt.mjs`, `src/opsx-check.mjs` y un consejo de `src/doctor.mjs`. No cambia el formato del journal.
