# Resultado

`cross-spawn` pasa a 7.1.2 en los dos árboles de desarrollo. OpenSpec sigue en 1.6.0 y no hay excepciones de auditoría.

## Verificación

- Auditoría: 0 altos o críticos en los tres alcances. Un `npm ci` limpio de la plantilla informa 0 vulnerabilidades.
- Pruebas: 412 de 412 en la CI de Windows, Linux y macOS con Node 22.22.0 y 24.x: [ejecución 51664878310](https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51664878310).
- Fixture normal y con toolchain aislada en verde, en Windows con Node 24.18.0.
- Casos negativos: con el lock anterior fallan la prueba nueva y `npm ci`; sin la conexión con `check:package` falla la prueba que la cubre.
- Un proyecto creado con la 0.5.0 y actualizado con este árbol sigue funcionando y conserva 7.0.6.
- Licencia: MIT, igual que antes, con las mismas tres dependencias.

## Reversión

Ensayada en un clon desechable: `git revert` devuelve un árbol idéntico a la base y `npm ci` instala 7.0.6 con OpenSpec 1.6.0.

## Revisión en contexto limpio

Un Major y cinco Minors, todos corregidos en 82ddc76. El Major: la especificación prometía cubrir también los locks del Companion.

## Lo que no cubre

- `upgrade` no lleva el cambio a proyectos existentes; el CHANGELOG da el arreglo manual (#236).
- El Companion conserva 7.0.6 en sus dos locks.
- No se probó `openspec workset`, el único comando que usa `cross-spawn`; este núcleo no lo llama.
