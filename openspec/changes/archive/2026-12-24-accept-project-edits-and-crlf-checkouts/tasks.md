## 1. Arreglo

- [x] 1.1 Pruebas que fallen con el código anterior: edición de archivos del proyecto, clon y worktree con autocrlf, y retiro de un archivo gobernado con CRLF.
- [x] 1.2 Excluir de la comparación de estado el hash de archivos que no son `constructor`.
- [x] 1.3 Comparar los archivos gobernados sin distinguir CRLF de LF en `sync`, `upgrade` y `doctor`.
- [x] 1.4 Ignorar `opsx-transactions/` en el `.gitignore` sembrado.

## 2. Verificación

- [x] 2.1 Casos negativos: `AGENTS.md` editado sigue en conflicto con LF y con CRLF.
- [x] 2.2 Proyecto real: `npm install`, edición del README, clon y worktree con autocrlf.
- [x] 2.3 Suite completa, fixture del consumidor y controles del repositorio.
- [x] 2.4 Revisión adversarial en contexto limpio: dos Majors y dos Minors, corregidos o documentados.
