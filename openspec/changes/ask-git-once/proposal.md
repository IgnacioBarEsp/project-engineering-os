## Why

En Windows cada programa que arranca cuesta unos 40 ms, y PEOS arranca Git 20 veces en `status` y 17 en `gate --staged`, que corre en cada commit. Varias preguntas son la misma y otras piden de a un archivo. Por eso también la suite roza el límite de 10 minutos del cierre: con las pruebas del [PR 290](https://github.com/IgnacioBarEsp/project-engineering-os/pull/290) ya no cabe.

Refs [#302](https://github.com/IgnacioBarEsp/project-engineering-os/issues/302), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026. No revisó esta especificación en particular.

## Pedido

- P1: PEOS no repite preguntas a Git dentro de una corrida.
- P2: ninguna respuesta vieja se da por buena.
- P3: la suite cabe en el límite del cierre con holgura, sin quitar pruebas.

## Alcance

- `src/gate-git.mjs`
- `src/gate.mjs`
- `src/status.mjs`
- `src/readiness.mjs`
- `src/hooks.mjs`
- `test/gate/ask-once.test.mjs`
- `CHANGELOG.md`

## What Changes

- Al empezar, una revisión le saca una foto al repositorio: ramas, HEAD, fusión en curso, punto de comparación y dónde están los hooks, en dos programas en vez de siete. Con ella, cada pregunta se hace una vez, y los archivos de los commits se leen juntos.
- La foto pertenece a esa revisión y muere con ella. `status` usa una sola. El cierre saca otra después de correr OpenSpec y los controles, y justo antes de la compuerta.
- `src/hooks.mjs` entra al alcance porque `status` le pregunta si falta activar el hook.

## Criterios

- `status` arranca Git 10 veces como máximo y `gate --staged` 9, con un cambio abierto, en su rama o en la principal, con commits sin subir o sin ellos.
- Un commit, un `git add`, un archivo guardado o un cambio de la rama principal se ven en la revisión siguiente, también en el mismo proceso.
- Lo que cambie mientras corren OpenSpec o los controles lo ve la compuerta del cierre. Después de las pruebas de la persona no se usa ninguna respuesta de Git.
- Los mensajes, los códigos y los resultados no cambian, salvo uno: si una etiqueta se llama igual que la rama principal, `status` ya reconoce que estás en ella y propone la orden que sirve.

## Qué no

- No se quita, acorta ni salta ninguna prueba, ni se sube el límite de 10 minutos.
- No hay dependencias, procesos que queden abiertos ni nada guardado en disco.
- El cierre sigue corriendo OpenSpec dos veces: una valida y la otra ensaya el archivo.

## Impact

Solo cambia cuánto se tarda. Se deshace con `git revert`; no hay datos que migrar.
