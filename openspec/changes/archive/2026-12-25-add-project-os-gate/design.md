## Decisions

- **Se cuenta con el parche, no con `--numstat`**, que da 0 en lo marcado `-diff`. De cada bloque, lo mayor entre lo añadido y lo borrado: editar una línea cuenta una.
- **Se enumera lo que no es producto.** Una carpeta con nombre inesperado cuenta como código.
- **Un cambio cubre solo si este trabajo lo actualiza** y tiene un pedido y un escenario nuevo. Así uno viejo no ampara código que nadie anotó, ni hay que cerrar el de otro.
- **`--staged` juzga ese commit; la CI suma la rama.** Un rojo no contamina el resto del día y partir commits no sirve.
- **La zona sensible sale del nombre del archivo.** En pantallas, hasta 10 líneas es un aviso.
- **El límite sale de la rama base**, resuelta con nombre completo para que una etiqueta `main` no la sustituya.
- **Si no puede comparar, sale con 2**, también por un fallo propio.
- **Quitar una prueba, descartar un pedido o cambiar un comando sale con 3** hasta el commit; en commit y CI es un aviso. Con `--cambio` sigue en 3: ahí el commit lo hace el agente y no decide nada.
- **Un pedido borrado o reescrito sigue en 3 en la carpeta**, comparado con la primera versión que tuvo commit en la rama. Corregir una errata también sale: la persona ve el antes y el después.
- **No cuenta rondas ni guarda estado.** `huella` resume las fallas; quien lleva el bucle decide cuándo parar.

## Lo que no cubre

- Ninguna podría verlo: un alcance escrito después de programar, una prueba que pasa sin comprobar nada útil o que `npm test` no corre, y un pedido que no se anotó.
- Código dentro de `test/`, `fixtures/` o `docs/`, o en `.mdx` y `.svg`, y una zona sensible cuyo nombre no lo dice (`clave.ts`, `acceso.ts`).
- 79 líneas en cada PR, o hechas para un cambio que nadie actualiza: `--cierre` no lo revisa y un bucle usa `--cambio`. Seguir en la misma rama tras un squash-merge, o con `main` local por delante de `origin/main`, vuelve a contar lo unido.
- Un pedido descartado o una prueba manual: avisa, no frena. Tampoco ve comprobaciones debilitadas ni un `skip` dentro de una prueba que sigue ahí. Un título calculado se rechaza, porque no puede leerlo.
- Archivos que `.gitignore`, `info/exclude`, `assume-unchanged` o `skip-worktree` esconden de git. Una ruta con otras mayúsculas en `## Alcance` no cubre, aunque Windows la abra.
- Un pedido escrito de una forma que no conoce: lo dice al cerrar, pero no nota si después cambia.
- Pruebas en lenguajes que no son JavaScript: reconoce lo más común y puede avisar de más o no notar una pérdida.
- Código que estaba en `docs/` o `test/` y pasa a ser producto: cuenta entero, aunque no cambie una línea.
- Un `postinstall` u otro script nuevo que no sea de comprobación: no lo nombra.
- `firebase`, `mongo` o `postgres` en el nombre de un archivo: no son zona sensible salvo que los agregues a `sensible`.
- Procesos que un comando deja en segundo plano y ya no cuelgan de él en Windows.
- Quien edita el workflow o mueve `origin/main` en su PC. Manda la CI con la rama protegida y la revisión en contexto limpio.

## Risks

Un bloqueo injusto hace que se apague. Un día de cinco ajustes, instalar PEOS en un proyecto existente, reindentar y terminar una fusión están probados. Queda uno conocido: cambiar o borrar más de 80 líneas exige declararlo, aunque sean textos o productos en un JSON.
