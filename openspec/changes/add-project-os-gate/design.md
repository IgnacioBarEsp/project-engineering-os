## Decisions

- **Se cuenta con el parche, no con `--numstat`**, que da 0 en lo marcado `-diff` y 1 en un archivo minificado. Suma lo añadido y lo borrado; los cambios de solo espacios no suman.
- **Se enumera lo que no es producto.** Una carpeta con nombre inesperado cuenta como código.
- **El límite sale de la rama base**, resuelta con nombre completo para que una etiqueta `main` no la sustituya.
- **Si no puede comparar, sale con 2**, también por un fallo propio.
- **Quitar pruebas o cambiar un script de comprobación sale con 3** en la carpeta de trabajo. En commit y CI es un aviso, porque a veces es legítimo.
- **No cuenta rondas ni guarda estado.** `huella` resume las fallas; quien lleva el bucle decide cuándo parar.
- **`gate.json` no lleva esquema**, como la mayoría de esa carpeta. La compuerta lo valida y rechaza campos desconocidos.

## Lo que ninguna compuerta puede ver

- Un alcance escrito después de programar, o tan ancho por partes que cubre todo.
- Una prueba que pasa sin comprobar nada útil, o que `npm test` no corre.
- Un pedido que no se anotó.

## Lo que esta no ve

- Código de producto dentro de `test/`, `fixtures/` o `docs/`, ni una zona sensible cuyo nombre no lo dice.
- 79 líneas en cada PR, uno tras otro.
- Un pedido que el agente marca como descartado o una prueba que pasa a manual: avisa, no frena.
- Pruebas debilitadas sin perder ninguna, o una configuración que corre menos. Cuenta pruebas y comprobaciones, no las entiende.
- Quien edita el workflow o mueve `origin/main` en su PC. Manda la CI con la rama protegida.

De esto se encarga la revisión en contexto limpio.

## Risks

Un bloqueo injusto hace que se apague. Reindentar, mover archivos, cambiar el fin de línea, terminar una fusión y agregar PEOS en una rama se comprobaron. Queda uno conocido: borrar más de 80 líneas exige declararlo.

## Rollback

Revertir el commit. `gate.json` queda como archivo inerte del proyecto.
