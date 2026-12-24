# Resultado

Instalar una dependencia, editar el README o clonar en Windows ya no dispara alarmas. Editar un archivo gobernado, borrar uno sembrado o cambiar la configuración sí.

## Verificación

| Caso, en un proyecto real | `sync --check` antes | Ahora |
| --- | --- | --- |
| `npm install` o README editado | DRIFT, 1 | IN_SYNC, 0 |
| Clon con `core.autocrlf=true` | 68 conflictos, 1 | 0 conflictos, 0 |
| `AGENTS.md` editado, con LF o CRLF | 1 conflicto | 1 conflicto |
| `.project-os/debt/config.json` borrado | DRIFT, 1 | DRIFT, 1 |

- CI de tres sistemas con Node 22.22.0 y 24.x: [ejecución 51667245426](https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51667245426), sobre el commit anterior a la corrección de la revisión. El commit final se integra solo con `CI / required` en verde.
- `opsx-check` y `doctor` se ejecutaron en el fixture del consumidor, con 0 FAIL. En este repositorio `--run-local` no aplica porque no está inicializado como consumidor (`docs/SELF_APPLICATION.md`); aquí `doctor` conserva tres FAIL anteriores por recibos de perfil que no existen, igual que en `main`.
- Un segundo `sync` no escribe nada.
- Un proyecto creado con la 1.0.0 publicada se actualiza y termina en `IN_SYNC`; también desde un clon con CRLF.
- Las pruebas nuevas fallan al quitar cada pieza del arreglo.
- Sin dependencias nuevas ni cambios de licencia.

## Recuperación

Con un fallo inyectado tras 1, 2, 3 y 4 operaciones sobre un clon con CRLF, `sync` se reanuda con el mismo resultado y `rollback` restaura los bytes exactos.

## Reversión

`git revert` del commit de integración. El estado no cambia de formato: la CLI de `main` lee un proyecto creado con esta versión y solo informa que cambió el paquete.

## Revisión en contexto limpio

Dos Majors y dos Minors. Corregidos: borrar un archivo sembrado había dejado de avisar, la especificación prometía de más y `doctor` no tenía caso negativo propio. Documentado en el diseño: un `CR` suelto dentro de un overlay humano no se informa; el paquete no siembra ninguno.

## Lo que no cubre

- `upgrade --check` da `DRIFT` tras `npm install`: #236.
- Los recibos de perfiles técnicos comparan bytes exactos y fallan en un clon con CRLF.
