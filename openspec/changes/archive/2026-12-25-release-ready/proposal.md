## Why

Publicar la próxima versión fallaría a mitad de camino con la CI en verde. El empacador se detiene porque `.gitattributes` no declara como binarios un `.pdf` y un `.pptx`, y ningún trabajo de la CI lo ejecuta. Además, la versión está escrita a mano en sitios que nada comprueba. El tag `v*` no se puede mover ni borrar: un tag malo gasta el número.

Refs [#275](https://github.com/IgnacioBarEsp/project-engineering-os/issues/275), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223). El mantenedor delegó la ejecución e integración de los arreglos del núcleo de #223 el 24 de diciembre de 2026.

## Pedido

- P1: «Hasta que ya dejes arreglado Project Engineering os»

## Alcance

- `.gitattributes`, `.github/workflows/ci.yml`, `scripts/**`, `test/**`
- `docs/RELEASES.md`

## Criterios

- `npm run pack:verify` pasa en un checkout limpio y la CI lo ejecuta en cada PR.
- Olvidar cualquiera de los sitios de la versión hace fallar un control, con el archivo y el valor esperado.
- Un documento da la lista ordenada de pasos para publicar y dice cuáles son solo de quien mantiene el proyecto.

## What Changes

- `.gitattributes` declara `*.pdf` y `*.pptx`. Si aparece otro binario sin declarar, el empacador dice qué línea falta en vez de pedir una copia nueva.
- La CI empaca y prueba la release en el trabajo `dependency-audit`, que `CI / required` ya exige. No hay trabajo nuevo.
- `check:package` compara también `packages[""]` del lock y `constructorVersion` del blueprint.
- `check:docs` mira los comandos de todos los documentos, no solo del README. Entre publicaciones un documento puede nombrar la versión que viene; con «Unreleased» vacío se está publicando, y todos deben nombrar justo esa. Así la CI no queda en rojo hasta publicar y el olvido se ve en el PR de versión, antes del tag.
- `docs/RELEASES.md` da los pasos en orden.

## Qué no

- Subir la versión, crear tags ni publicar.
- Cambiar los comandos que hoy nombran una versión sin publicar.
- Vigilar la versión escrita en la prosa.

## Impact

Unos segundos más en un trabajo de la CI. Sin dependencias, archivos sembrados ni cambios para quien usa el paquete. Se deshace con `git revert`.
