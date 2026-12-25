## Why

Actualizar un proyecto que ya tenía PEOS lo deja peor. En un proyecto real con las herramientas en una carpeta aparte, `upgrade --apply` terminó en 0, sembró comandos nuevos y dejó instalada la versión vieja: los commits dejaron de revisarse, la CI quedó en rojo y `project-os:check` siguió en verde. Con una versión vieja fijada en `package.json`, `bootstrap --adopt` la conserva y los pasos que imprime fallan.

Refs [#263](https://github.com/IgnacioBarEsp/project-engineering-os/issues/263), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»
- P2: «Agregar [PEOS] a un proyecto que ya existe»

## Alcance

- `src/commands.mjs`, `src/adoption.mjs`, `src/doctor.mjs`, `src/cli.mjs`, `src/plan.mjs`, `src/json.mjs`, `src/profile.mjs`, `src/errors.mjs`, `src/opsx-check.mjs`, `src/superseded-seeds.mjs`
- `blueprint/core/project-constructor/*.mjs`, `blueprint/schema/config.schema.json`, `blueprint/core/docs/engineering/EVIDENCE_PROFILES.md`
- `test/**`
- `docs/CLI_GUIDE.md`, `docs/COMPATIBILITY.md`, `docs/ISOLATED_TOOLCHAIN.md`, `docs/EXISTING_PROJECTS.md`, `CHANGELOG.md`

## What Changes

- Si a la carpeta aparte, o a una raíz con pnpm, yarn o bun, le falta alguna herramienta que PEOS fija o tiene otra versión, `upgrade` se detiene antes de escribir y da el comando que las deja todas. `bootstrap --adopt` hace lo mismo con una versión vieja fijada en la raíz.
- Con npm y las herramientas en la raíz, `upgrade` sigue fijando la versión y pide `npm ci`: ya terminaba bien y es un paso menos.
- `^x.y.z` y `x.y.z` de la misma versión valen igual. `package.json` y su lock solo se reescriben si les falta fijar la versión, con el orden que tenían.
- `sync` no da por bueno un proyecto cuyas herramientas instaladas son más viejas; el lanzador dice el comando exacto en `hooks`, `status`, `gate` y al hacer commit.
- `rollback` dice qué falta reinstalar, y un recibo de CI de otro workflow vuelve a contar como ausente. Si editaste un archivo de PEOS, la salida dice que muevas tu versión y repitas.
- Los módulos de `.project-constructor/` son de PEOS: si son de otra versión publicada se reemplazan, y `sync --check` los ve. Las semillas y los scripts de 0.1.x que nadie editó se renuevan.
- Un comando más viejo que el proyecto se detiene y dice qué versión usar, en vez de bajarlo.

## Criterios

- Con herramientas en la raíz, aparte o con una versión vieja fijada: todo queda funcionando, o se detiene antes de escribir e imprime el comando exacto.
- Seguir solo lo que imprime la salida basta para terminar.
- `rollback` devuelve todo byte a byte.

## Qué no

- Ejecutar `npm install` por su cuenta ni publicar en npm; cambiar qué semillas son del dueño; tocar el Companion.
