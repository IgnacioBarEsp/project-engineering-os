# Resultado

La auditoría de la app bloquea los PR que la tocan, los apilados sobre otra rama y su publicación. En los demás avisa.

## Verificación

- CI real de un PR del núcleo: el trabajo termina bien, muestra la advertencia y `CI / required` queda en verde: [ejecución 51664878310](https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51664878310).
- Sobre el commit de integración real del PR 217, que toca la app: bloquea con salida 1.
- Seis mutaciones detectadas: ignorar el diff, ignorar la base, distinguir mayúsculas, omitir el control requerido, tolerar su fallo y publicar sin auditar.
- El commit final se integra solo con `CI / required` en verde.

## Reversión

Ensayada en un clon desechable: `git revert` devuelve un árbol idéntico a la base.

## Revisión en contexto limpio

Un Major y cinco Minors, todos corregidos. El Major: un PR apilado podía llevar un cambio de la app en verde y conservarlo al apuntarlo a `main`.

## Lo que no cubre

- Los 23 avisos siguen sin corregir en la app; uno describe sobrescritura de archivos con ejecución en Windows.
- Un PR puede editar este control. Lo detecta la revisión, no la CI.
- Que GitHub conserve el resultado al cambiar la base se dedujo de su documentación; no se probó en vivo.
