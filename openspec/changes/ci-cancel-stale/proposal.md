## Why

Cada push a un PR deja corriendo la CI del commit anterior. El 25 de diciembre de 2026, 22 de las 85 corridas de PR siguieron en marcha después de que llegara un commit nuevo, 176 minutos en total. Las máquinas de macOS son pocas y el commit nuevo espera detrás de una corrida que ya no sirve.

Refs [#284](https://github.com/IgnacioBarEsp/project-engineering-os/issues/284), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `.github/workflows/ci.yml`
- `scripts/check-workflows.mjs`
- `test/ci-cancel-stale.test.mjs`

## Criterios

- Un commit nuevo en un PR cancela la corrida anterior de ese mismo PR, y ninguna otra.
- Ninguna corrida de `main` se cancela ni espera a otra.
- Una corrida cancelada deja `CI / required` en rojo, nunca en verde ni omitido.
- `check:workflows` falla si falta la regla, si alcanza a `main` o si agrupa por nombre de rama.

## What Changes

- `ci.yml` agrupa las corridas por número de PR y cancela la anterior solo en `pull_request`.
- Cada corrida de `main` va en un grupo propio, con su número de corrida. No basta con apagar la cancelación: en un grupo compartido, GitHub también descarta la corrida que espera cuando llega otra.
- Se agrupa por número y no por nombre de rama: dos PR, de forks o hacia bases distintas, pueden tener ramas con el mismo nombre.
- `check:workflows` exige esa regla exacta y que sea la única del archivo.
- `CI / required` no cambia: ya corre siempre y rechaza lo cancelado. Ahora una prueba ejecuta su guion.

## Qué no

- Cambiar la matriz, los permisos o las versiones de las acciones.
- Tocar los otros workflows ni los que PEOS siembra en los proyectos.
- Cambiar la configuración del repositorio en GitHub.

## Impact

Solo la CI de este repositorio. Sin dependencias ni cambios para quien usa el paquete. Se deshace con `git revert`.
