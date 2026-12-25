- [x] 1.1 Pruebas que fallan primero: formas de escribirlo, crear, editar, borrar y mover, y límite quitado.
- [x] 1.2 Leer las rutas prohibidas en `parseProposal` y avisar en la compuerta y en el cierre.
- [x] 1.3 Una frase en `AGENTS.md` y otra en `config.yaml`; guía y changelog.

Revisión en contexto limpio de b754971: no entra. Hallazgos:

- [x] 2.1 70 de 223 alcances leían lo prohibido como permitido y 11 al revés: la línea ya no se adivina.
- [x] 2.2 Una línea con su ruta prohibía la lista siguiente: ya no afecta a las siguientes.
- [x] 2.3 `src/legado/*` en lugar de `src/legado/**` no se notaba.
- [x] 2.4 Un segundo cambio inventado en la rama abría la ruta.
- [x] 2.5 Una ruta mal escrita o ignorada por Git no se vigilaba y no lo decía. En `## Qué no` sigue sin leerse: avisarlo costaba 7 líneas.
- [x] 2.6 `no,` repetido en 200 KB tardaba 10,4 s. La CI encontró otro en Node 22: 400 KB de espacios, 110 s.
- [x] 2.7 Mutaciones (248 de 248), suite completa, controles, paquete y fixtures.
- [x] 2.8 Segunda revisión: sin fallos que bloqueen y cuatro importantes. La duda estorbaba sin explicarse; `### Alcance prohibido`,
  `## No tocar` y `!ruta` se leían como permiso; aclarar una duda la abría sin rastro; la viñeta hija y `src/legado/*` fallaban. Descripciones en duda: de 43 a 34 de 65.
