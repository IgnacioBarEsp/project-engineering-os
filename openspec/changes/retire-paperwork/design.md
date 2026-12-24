## Qué detecta hoy cada comprobación

| Comprobación | Qué detecta de verdad | Decisión |
|---|---|---|
| Issue abierto, dependencias cerradas | Un hecho en GitHub | Se queda, si la fuente es un issue |
| Secciones y 16 campos | Que hay texto | Quedan cuatro datos |
| Textos de plantilla y secretos | Un dato sin rellenar o una clave pegada | Se queda, sobre los cuatro datos |
| Campos `command` o `path` | Nada: ningún código ejecuta la metadata | Se quita |
| Project, costo, licencia, intervenciones, excepciones | Que alguien lo escribió | Se quita; `AGENTS.md` ya obliga a preguntar |
| Política y perfiles coherentes | Que varias listas escritas a mano coinciden | Se quita: el cierre ya no las usa y `doctor` informa los perfiles activos |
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
- **`design.md` se exige según el diff**, con las mismas zonas sensibles que la compuerta. Nadie lo declara.
- **Las pruebas corren al final**, solo si lo demás pasa: así no se espera una suite para leer que falta una tarea.
- **La política deja de leerse.** Un proyecto 1.0.0 conserva la suya, sin efecto, y recibe las reglas nuevas.

## Lo que sigue sin verse

- Un cambio con alcance solo en documentos y `PRUEBA manual` pasa con un aviso: es el contrato de la compuerta.
- Si el trabajo ya está en la rama principal, la compuerta no lo ve. El cierre va antes de fusionar.

## Rollback

Revertir el commit. En un proyecto actualizado, `project-os rollback` devuelve los archivos retirados.
