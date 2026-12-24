# Resultado

PEOS acepta Node 26 desde 26.13.0, su primera versión LTS. El rango se define en un solo módulo y una prueba nombra cualquier archivo que declare otro.

## Verificación

- `npm ci`, suite, controles y fixtures normal y aislado con Node 26.13.0, 26.15.1 y 24.18.0 reales en Windows: 417 de 417 en las tres.
- CI en Linux, macOS y Windows, con Node 26.x en los tres: [ejecución 51669612142](https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51669612142), sobre el commit anterior a la corrección de la revisión. El commit final se integra solo con `CI / required` en verde.
- 9 594 versiones estables comparadas con el semver de npm: mismo veredicto en todas. Se rechazan 26.12.1, 25, 27 y las preliminares.
- Un proyecto creado con la 1.0.0 publicada se actualiza a una versión posterior simulada y queda en verde con Node 24 y 26.
- Ocho mutaciones de la corrección, todas detectadas.
- Sin dependencias nuevas ni cambios de licencia.

## Reversión

`git revert` del commit de integración. Quien use Node 26 vuelve a Node 24; ningún archivo del proyecto cambia de formato.

## Revisión en contexto limpio

Un Major y dos Minors, corregidos. El Major: la CI dejaba de probar en Windows y macOS la línea recomendada.

## Lo que no cubre

- La 1.0.0 publicada sigue rechazando Node 26.
- `upgrade` no cambia `engines.node` del proyecto. npm avisa; solo falla con `engine-strict`.
- La prueba del rango reconoce rangos que empiezan por `^22`, no frases como «Node 22 o superior».
