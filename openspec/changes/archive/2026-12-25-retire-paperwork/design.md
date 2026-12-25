## Qué detecta hoy cada comprobación

| Comprobación | Qué detecta de verdad | Decisión |
|---|---|---|
| Issue abierto, dependencias cerradas | Un hecho en GitHub | Se queda, si la fuente es un issue |
| Secciones y 16 campos | Que hay texto | Quedan cuatro datos |
| Textos de plantilla | Un dato sin rellenar | Se queda, sobre los cuatro datos |
| Secretos | Una clave pegada | Se amplía: todo el issue y todos los `.md` del cambio, al proponer y al cerrar |
| Costo, licencia o intervención en `pending` | Que a una persona le falta decidir | Se queda, si el issue trae el bloque |
| Campos `command` o `path` | Nada: ningún código ejecuta la metadata | Se quita |
| Project, excepciones y el resto de esos campos | Que alguien lo escribió | Se quita; `AGENTS.md` ya obliga a preguntar |
| Política y perfiles coherentes | Que varias listas escritas a mano coinciden | Se quita: el cierre ya no las usa, `doctor` informa los perfiles activos y `profile enable` guarda la decisión |
| Seis archivos presentes | Que existen | Quedan proposal, specs y tasks |
| SHALL, WHEN y THEN | Una spec sin forma | SHALL lo ve OpenSpec estricto; WHEN y THEN se quedan, por escenario |
| Tareas pendientes | Trabajo sin terminar | Se queda |
| Superficies, validaciones y evidencia | Nada: acepta «x» | Pasa a la compuerta: diff, prueba citada y comandos |
| Rollback y revisión adversarial | Nada: acepta «x» | Se quita; en datos, acceso o dinero se exige `design.md` |
| OpenSpec estricto con `--run-local` | Una spec inválida | Se queda, ahora siempre |
| `sync`, `opsx-check` y `doctor` con `--run-local` | Archivos gobernados alterados | Se quedan igual |
| Deuda: hallazgos graves abiertos | Un problema registrado sin resolver | Se queda |
| Deuda: assessment presente | Que alguien declaró «ninguno» | Se quita |

## Decisions

- **Un cambio abierto con el formato viejo se convierte**; no hay segunda vía. Bastan `## Pedido`, `## Alcance` y una línea `PRUEBA` por escenario. Mantener la vía vieja conservaría todo el código retirado y el hueco: el cambio inventado trae `readiness.json`. El cierre avisa si encuentra ese archivo.
- **`design.md` se exige según el diff**, con las zonas sensibles de la compuerta, que se reconocen por el nombre de la ruta. Nadie lo declara.
- **Las pruebas corren al final**, solo si lo demás pasa: así no se espera una suite para leer que falta una tarea.
- **La política deja de leerse.** Un proyecto 1.0.0 conserva la suya, sin efecto.
- **Las semillas intactas se reconocen por el hash de 1.0.0** y se renuevan en la transacción de `upgrade`. Los bloques de OpenSpec los sigue escribiendo solo `opsx-adapt`, después de `upgrade` y de `rollback`.
- **La base no se elige.** En una rama es el punto donde salió de la principal. En la principal, o si la rama ya se unió, es el commit anterior al que trajo la propuesta. Una opción `--base` dejaba esconder trabajo con un commit posterior.
- **Se juzga solo el cambio que se cierra.** Otro que esté a medias no estorba; su código sin escenario sigue contando como no anotado.
- **Cambiar de idea no traba el cierre.** La compuerta con `--cambio` espera a la persona hasta unir la rama, que es lo correcto en un bucle. Aquí un pedido cambiado o descartado, una prueba quitada o un comando cambiado frenan sin commit y avisan con commit. Un pedido que desaparece o que solo está en la rama principal siempre frena, porque la salida es devolverlo o traerlo.
- **Los escenarios valen como criterios** cuando ya existen: repetirlos no comprueba nada.

## Lo que sigue sin verse

- Un cambio con alcance solo en documentos y `PRUEBA manual` pasa con un aviso: es el contrato de la compuerta.
- Un archivo sensible con un nombre corriente no exige `design.md`: se añade su ruta a `sensible` en `.project-os/gate.json`.
- En la rama principal no se ve el código que tuviera commit antes que la propuesta.
- Un cambio que repite el nombre de uno viejo se compara desde el viejo: el informe lo muestra y se arregla con otro nombre.
- `rollback` devuelve los comandos de OpenSpec con LF aunque estuvieran con CRLF. El contenido es el mismo.

## Rollback

Revertir el commit. En un proyecto actualizado, `project-os rollback` devuelve los archivos retirados.
