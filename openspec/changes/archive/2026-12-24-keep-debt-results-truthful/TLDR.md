# Resultado

El control de deuda deja de dar verdes y rojos falsos cuando una captura posterior cambia una decisión anterior, y rechaza lo que no entiende.

## Verificación

| Caso, con la CLI real | Antes | Ahora |
| --- | --- | --- |
| Excepción que otro flujo resuelve | `check` 1 | 0 |
| Bloqueador resuelto que reaparece | `gate` y `check` 0 | 1 |
| Menor aceptado que se confirma como bloqueador | `check` 0 | 1 |
| `--target` a un repositorio con un bloqueador | 0, miraba la carpeta actual | 1 |
| Opción desconocida o carpeta inexistente | 0 | 2 |

- CI de tres sistemas con Node 22.22.0 y 24.x: [ejecución 51667921086](https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51667921086), sobre el commit anterior a la corrección de la revisión. El commit final se integra solo con `CI / required` en verde.
- 1 523 capturas en secuencias al azar: ningún flujo quedó sin reflejar y recapturar nunca cambió nada.
- Siete mutaciones de la corrección y 22 del arreglo inicial, todas detectadas.
- El registro de este repositorio no se editó y sigue en 4/5 con 3 flujos.
- Sin dependencias nuevas ni cambios de licencia.

## Reversión

`git revert` del commit de integración. La 1.0.0 lee un registro escrito por esta versión y conserva el campo `superseded`, pero vuelve a dar FAIL en los flujos que ahí figuran.

## Revisión en contexto limpio

Dos Majors y cinco Minors, todos corregidos. Los Majors: cerrar un item y duplicarlo en el mismo flujo daba un rojo falso según el orden de la lista, y el CHANGELOG prometía reparar registros de versiones anteriores que no se reparan.

## Lo que no cubre

- Lo capturado con versiones anteriores no se reabre solo: el registro no guarda el orden de las decisiones.
- En esos registros, o tras fusionar dos ramas, seguir la recuperación puede imponer una decisión vieja, incluso cerrar un bloqueador. El mensaje pide repetir la decisión vigente en un flujo nuevo.
