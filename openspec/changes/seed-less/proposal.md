## Why

Un proyecto nuevo recibe 87 archivos y 357 KB antes de su primera línea de producto, y la mitad no la lee nadie. Además,
un segundo workflow lanza seis trabajos por PR solo para revisar archivos de PEOS.

Refs [#287](https://github.com/IgnacioBarEsp/project-engineering-os/issues/287), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Que sean útiles y que no estorben»

## Alcance

- `blueprint/**`, `src/**`, `scripts/**`
- `test/**`, `docs/**`, `CHANGELOG.md`
- `apps/companion/qa/context.mjs`: contaba los archivos sembrados

## What Changes

- Se siembra lo que lee la persona, el agente o una herramienta en el camino normal. Se van esquemas, copias del
  manifiesto, la matriz de capacidades, las guías que repiten a `AGENTS.md` y las plantillas que nadie pidió.
- `project-constructor.yml` desaparece: lo que revisaba es un paso de «Compuerta».
- Sin reglas de ejemplo ni skill inactiva. Las dos llegan cuando el proyecto escribe o activa una.
- `upgrade` se lleva lo retirado que nadie editó, deja lo editado, renueva el README intacto y dice qué archivos tuyos
  nombran algo que se va. Avisa antes de quitar el workflow, también en el PR de `--open-pr`.
- En una copia donde `.gitignore` excluye archivos de PEOS, los controles lo dicen y no fallan.
- `doctor` sale de la CI. Lo único que solo él veía y podía hacer daño, una clave escrita en `mcp.json`, detiene ahora `sync`.

## Criterios

- 45 archivos como máximo en un proyecto nuevo, con una prueba que le impide crecer.
- Un trabajo de CI por PR, que también revisa los archivos de PEOS y no falla por un recibo vencido ni por una variable
  que solo existe en un equipo.
- Desde 0.2.0, 0.5.0 y 1.0.0: lo intacto se va, lo editado se queda, `rollback` devuelve cada byte y `doctor` queda sano.

## Qué no

- Tocar `status`, los hooks, `DECISIONES.md`, la deuda ni el mecanismo de reglas y skills. De la compuerta y las
  transacciones, solo lo que hace falta para que borrar lo retirado no gaste el cupo y se pueda deshacer.
- Limpiar las carpetas vacías y los restos sin uso de quien pasó por varias versiones, ni separar en la salida lo que pasa a
  ser tuyo: no estorban ni pierden nada.
- Detener un PR que agrega `.claude/` a `.gitignore` y borra su `settings.json`: `sync --check` pasa y dice qué falta, y el
  aviso «CONTROL MODIFICADO» de la compuerta es el que lo muestra a quien revisa.
- Reconocer cualquier clave de `mcp.json`: una sin prefijo conocido y sin un nombre como `token` o `password` al lado no se
  distingue de un texto normal. Un número de hasta siete cifras se acepta, también si fuera una contraseña.
- Que PEOS funcione sin subir `.project-constructor/`: ahí están sus órdenes y su registro.
- Quitar comandos, las historias de arranque, los prompts de inicio o los workflows de OpenSpec por agente.
