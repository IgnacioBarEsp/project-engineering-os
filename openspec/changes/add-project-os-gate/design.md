## Decisions

- **Se cuenta con el parche, no con `--numstat`**, que da 0 en lo marcado `-diff`. De cada bloque, lo mayor entre lo añadido y lo borrado: editar una línea cuenta una.
- **Se enumera lo que no es producto.** Una carpeta con nombre inesperado cuenta como código.
- **Un cambio cubre solo si este trabajo lo actualiza** y tiene un pedido y un escenario nuevo. Así uno viejo no ampara código que nadie anotó, ni hay que cerrar el de otro.
- **`--staged` juzga ese commit; la CI suma la rama.** Un rojo no contamina el resto del día y partir commits no sirve.
- **La zona sensible sale del nombre del archivo.** En pantallas, hasta 10 líneas es un aviso.
- **El límite sale de la rama base**, resuelta con nombre completo para que una etiqueta `main` no la sustituya.
- **Si no puede comparar, sale con 2**, también por un fallo propio.
- **Quitar una prueba, un pedido o cambiar un comando sale con 3** hasta el commit; en commit y CI es un aviso. Un pedido borrado sigue en 3 en la carpeta: se marca descartado, no se borra.
- **No cuenta rondas ni guarda estado.** `huella` resume las fallas; quien lleva el bucle decide cuándo parar.

## Lo que ninguna compuerta puede ver

Un alcance escrito después de programar, una prueba que pasa sin comprobar nada útil o que `npm test` no corre, y un pedido que no se anotó.

## Lo que esta no ve

- Código dentro de `test/`, `fixtures/` o `docs/`, o en `.mdx` y `.svg`, y una zona sensible cuyo nombre no lo dice (`clave.ts`, `acceso.ts`).
- 79 líneas en cada PR, uno tras otro. Seguir en la misma rama tras un squash-merge, o con `main` local por delante de `origin/main`, vuelve a contar lo unido.
- Menos de 80 líneas hechas para un cambio que nadie actualiza: `--cierre` no lo revisa. Un bucle usa `--cambio`.
- Un pedido descartado o una prueba manual: avisa, no frena. Tampoco comprobaciones debilitadas dentro de una prueba que sigue ahí.
- Un `skip` dentro del cuerpo de la prueba. Un título calculado se rechaza, porque no puede leerlo.
- Archivos que `.gitignore`, `info/exclude`, `assume-unchanged` o `skip-worktree` esconden de git.
- Una ruta con otras mayúsculas en `## Alcance`: no cubre, aunque Windows la abra.
- Procesos que un comando deja en segundo plano y ya no cuelgan de él en Windows.
- Quien edita el workflow o mueve `origin/main` en su PC. Manda la CI con la rama protegida.

De esto se encarga la revisión en contexto limpio.

## Risks

Un bloqueo injusto hace que se apague. Un día de cinco ajustes, instalar PEOS en un proyecto existente, reindentar y terminar una fusión están probados. Queda uno conocido: cambiar o borrar más de 80 líneas exige declararlo, aunque sean textos o productos en un JSON.

## Rollback

Revertir el commit. `gate.json` queda como archivo inerte del proyecto.
