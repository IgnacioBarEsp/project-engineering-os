## Why

Con `- No tocar: src/legado/**` en el alcance, el agente toca esa carpeta y `project-os gate` dice PASA, porque `src/**` la cubre. La compuerta lee la línea, avisa que «no cuenta» y la ignora.

La primera versión de este cambio adivinaba frases. De 223 alcances escritos por una persona, 70 leían la ruta prohibida como permitida, 67 sin aviso. Esta versión no adivina: lo que no es claro queda en duda y se dice.

Refs [#256](https://github.com/IgnacioBarEsp/project-engineering-os/issues/256), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «se mete lo que quiere»
- P2: «Que sean útiles y que no estorben»

## Alcance

- `src/gate.mjs`, `src/readiness.mjs`, `src/cli.mjs`
- `test/gate.test.mjs`, `test/readiness.test.mjs`, `test/status.test.mjs`
- `blueprint/core/AGENTS.md`, `blueprint/core/openspec/config.yaml`, `docs/CLI_GUIDE.md`, `CHANGELOG.md`
- No tocar: `blueprint/manifest.json`

## What Changes

- Una línea que empieza por la orden, o un título que es la orden, prohíbe, también si el título está junto a `## Alcance`. Crear, editar, borrar o mover algo ahí sale con 3 y cita la línea.
- Lo que niega o exceptúa de otra forma no permite ni prohíbe: antes de programar es un fallo; después, un aviso. Si deja código sin anotar, la falla cita esa línea.
- Quitar o aflojar el límite, o abrirlo con un cambio inventado en la misma rama, también lo decide la persona. Si una duda pasa a permiso, sale un aviso con el texto anterior.
- Avisa de lo que no puede vigilar: rutas prohibidas que no existen o que Git ignora.

## Criterios

- Con esa línea, un cambio en `src/legado/` lo decide la persona, también después del commit con `--cambio`. En `--staged` y en la CI es un aviso.
- En los 223 alcances de la revisión, ninguna ruta prohibida se lee como permitida y ninguna permitida como prohibida.
- El trabajo normal sigue en 0, sin avisos nuevos.

## Qué no

- Entender frases sin negación («es de mi hermano»), ni leer lo escrito en `## Qué no` o en la lista de decisiones, ni un archivo o formato nuevos.
