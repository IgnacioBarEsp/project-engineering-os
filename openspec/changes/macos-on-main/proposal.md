## Why

Cada PR espera a que la suite pase también en macOS. De las últimas 40 corridas en rojo, 19 fallaron en la suite: 7 solo en Linux o macOS, y de esas 2 solo en macOS. Cada una costó un arreglo y otra corrida de unos 15 minutos.

Quitar macOS no acorta la corrida: van a la vez y lo que más tarda es Windows. Ahorra vueltas y máquinas, que en macOS son pocas.

Linux se queda en cada PR: la revisión que PEOS siembra en un proyecto corre en GitHub sobre Ubuntu, también para quien solo trabaja en Windows.

Refs [#291](https://github.com/IgnacioBarEsp/project-engineering-os/issues/291), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026. No aprobó el texto de esta especificación.

## Pedido

- P1: «quitarlo o tomarlo en cuenta mas bien en el futuro y que avances mas rapido»

## Alcance

- `.github/workflows/ci.yml`
- `scripts/release-workflow-policy.mjs`
- `test/runtime-support.test.mjs`
- `test/supply-chain.test.mjs`
- `docs/COMPATIBILITY.md`
- `docs/RELEASES.md`

## Criterios

- Un PR corre la suite en Ubuntu y Windows, y no en macOS.
- Cada commit de `main` la corre también en macOS, con las tres versiones de Node, y su fallo pone `CI / required` en rojo.
- `check:workflows` falla si macOS deja de correr en `main`.
- La guía de publicación dice que ese verde incluye macOS, y la de compatibilidad, cuándo se prueba.

## What Changes

- La matriz de la suite y la del Companion eligen los sistemas según el evento: un PR no incluye macOS; un commit de `main`, sí.
- `check:workflows` exige esa línea exacta.
- Nada cambia en los trabajos de Windows ni en `CI / required`.

## Qué no

- Quitar Linux o versiones de Node.
- Dejar de decir que macOS está soportado.
- Tocar los workflows que PEOS siembra en los proyectos.

## Impact

Solo la CI de este repositorio. Un fallo propio de macOS se ve después de integrar, no antes: se arregla en otro PR y, hasta entonces, no se puede publicar. Se deshace con `git revert`.
