## Why

Si el proceso muere al guardar el primer `journal.json`, queda una carpeta de transacción sin journal. Desde ahí `sync`, `upgrade` y `profile enable` salen con código 2, y `doctor` recomienda un rollback que necesita ese mismo journal.

Refs [#247](https://github.com/IgnacioBarEsp/project-engineering-os/issues/247), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «Que sean útiles y que no estorben».

## What Changes

- Una carpeta de transacción sin journal ni respaldos se ignora, y no se borra.
- Con respaldos sin journal, o con un journal ilegible, la orden se detiene y dice qué carpeta revisar y qué hacer.
- `doctor` aplica la misma regla y da el mismo consejo.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `runtime`: qué pasa después de un corte anterior al journal.

## Impact

`src/transaction.mjs` y `src/doctor.mjs`. No cambia el formato del journal.
