## Why

Al ensayar la próxima versión en copias de proyectos reales, `upgrade` borró archivos viejos de PEOS que nadie había editado, pero que controles propios leían: dos pruebas de la CI de un proyecto y un control de enlaces de otro pasaron a rojo. Avisar no basta: quien actualiza no sabe cuál de los nombrados rompe.

Refs [#307](https://github.com/IgnacioBarEsp/project-engineering-os/issues/307), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido
- P1: que actualizar no rompa lo que ya funcionaba en un proyecto real

## Alcance
- `src/mentions.mjs`, `src/retired-lines.mjs`, `src/plan.mjs`, `src/commands.mjs`, `src/preflight.mjs`, `test/seed.test.mjs`
- `docs/COMPATIBILITY.md`, `CHANGELOG.md`

## What Changes
- Un archivo retirado que nombra algo de la persona se queda y deja de ser de PEOS, como ya pasaba con lo editado.
- También se quedan las guías retiradas que ese archivo enlaza: si no, el enlace quedaría roto.
- Si la búsqueda no termina, no se borra nada por si acaso.
- Las instrucciones que un agente carga solo y el workflow viejo se van igual, con el aviso de siempre.

## Criterios
- La salida dice quién nombra cada archivo que se queda; `--json`, todos.
- `rollback` devuelve cada byte.
- En copias de los dos proyectos, sus controles dan lo mismo antes y después.

## Qué no
- Adivinar usos que no están escritos: un comodín, la carpeta entera, un `require` sin la extensión un archivo que Git ignora o trata como binario, un submódulo u otro repositorio dentro de este.
