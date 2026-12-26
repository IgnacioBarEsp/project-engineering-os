## Why

Cada PR espera a que la suite pase también en macOS. De las últimas 40 corridas en rojo, 19 fallaron en la suite: 7 solo en Linux o macOS, y de esas 2 solo en macOS. Cada una costó un arreglo y otra corrida de unos 15 minutos.

Quitar macOS no acorta la corrida: van a la vez y lo que más tarda es Windows. Ahorra vueltas y máquinas, que en macOS son pocas.

Linux se queda en cada PR: la revisión que PEOS siembra en un proyecto corre en GitHub sobre Ubuntu, también para quien solo trabaja en Windows.

Otro freno de la misma clase: un cambio del núcleo que ajusta una prueba del Companion queda bloqueado por los avisos de sus librerías ([PR 288](https://github.com/IgnacioBarEsp/project-engineering-os/pull/288)). Esa carpeta no va en el instalador, y el empaquetado la rechaza.

Y uno más: el cierre de este repositorio corta la suite a los 10 minutos. Con el equipo libre tarda entre 7 y 9, y dos cierres seguidos de este mismo cambio se cortaron sin ninguna prueba rota.

Refs [#291](https://github.com/IgnacioBarEsp/project-engineering-os/issues/291), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026. No aprobó el texto de esta especificación.

## Pedido

- P1: «quitarlo o tomarlo en cuenta mas bien en el futuro y que avances mas rapido»
- P2: «Haz lo que sea mejor, te doy mi si, para avanzar más rápido», a la pregunta «¿Dejo que un cambio solo en las pruebas del Companion no quede frenado por sus avisos?»

## Alcance

- `.github/workflows/ci.yml`
- `.github/workflows/release.yml`
- `.project-os/gate.json`
- `scripts/release-workflow-policy.mjs`
- `scripts/check-companion-audit.mjs`
- `test/runtime-support.test.mjs`
- `test/supply-chain.test.mjs`
- `test/companion-audit.test.mjs`
- `docs/COMPATIBILITY.md`
- `docs/RELEASES.md`

## Criterios

- Un PR corre la suite en Ubuntu y Windows, y no en macOS.
- Cada commit de `main` la corre también en macOS, con las tres versiones de Node, y su fallo pone `CI / required` en rojo.
- `check:workflows` falla si macOS deja de correr en `main`, también si la CI deja de correr ahí.
- Publicar se detiene antes de empaquetar si el commit del tag no tiene en verde su corrida de `main`.
- La guía de publicación dice que ese verde incluye macOS, y la de compatibilidad, cuándo se prueba.
- Un cambio que del Companion solo toca `apps/companion/qa` muestra el aviso de sus librerías y no falla; cualquier otro archivo de la app sigue fallando.
- El cierre de este repositorio espera la suite hasta 20 minutos. Lo que se siembra en los proyectos sigue en 10.

## What Changes

- La matriz de la suite y la del Companion eligen los sistemas según el evento: un PR no incluye macOS; un commit de `main`, sí.
- `check:workflows` exige esa línea exacta y que la CI corra en cada commit de `main`.
- `release.yml` pregunta a GitHub por esa corrida. Hasta ahora solo lo pedía la guía: la revisión lo encontró.
- La auditoría del Companion no cuenta sus pruebas como parte de la app. La de su publicación no cambia.
- `.project-os/gate.json` de este repositorio, solo con `minutos`.
- Nada cambia en los trabajos de Windows ni en `CI / required`.

## Qué no

- Quitar Linux o versiones de Node.
- Dejar de decir que macOS está soportado.
- Tocar los workflows que PEOS siembra en los proyectos.
- Aceptar o silenciar los avisos del Companion: siguen a la vista y frenan la app y sus Releases.

## Impact

Solo la CI de este repositorio. Un fallo propio de macOS se ve después de integrar, no antes: se arregla en otro PR y, hasta entonces, no se puede publicar. Se deshace con `git revert`.
