## ADDED Requirements

### Requirement: Un comando documentado se copia y funciona
Los bloques de comandos de los documentos SHALL usar una forma que exista en la terminal de quien los copia.
`check:docs` SHALL fallar en cualquier línea que pida `project-os` con `npx`, `bunx`, `dlx`, `exec`, `install` o `add`, con
o sin versión: ese nombre no pertenece a este proyecto en npm. También SHALL fallar si se manda ejecutar `project-os …` a secas, que solo
existe dentro de `npm run`, en dos sitios: un bloque con valla, y código en línea tras «ejecuta», «repite», «usa», «run»
o «with». Con otro verbo se toma por un nombre. No mira bloques sangrados sin valla ni HTML, ni `project-os` sin argumentos.

#### Scenario: Un documento pide project-os a un registro (P1)
- **WHEN** una línea de un documento con seguimiento de Git usa `npx project-os`, `npx --yes project-os@1.1.0` o una forma parecida, en un bloque, en un ejemplo o en prosa
- **THEN** la comprobación falla y nombra el archivo y la línea
- **PRUEBA** `test/public-guidance.test.mjs` :: ningún documento pide `project-os` al registro de npm, se escriba como se escriba

#### Scenario: Un documento manda ejecutar project-os a secas (P1)
- **WHEN** la orden está en un bloque, también dentro de un prompt, una cita o una viñeta, o en código en línea tras uno de esos verbos
- **THEN** la comprobación falla, nombra el archivo y la línea, y da la forma que funciona
- **PRUEBA** `test/public-guidance.test.mjs` :: un bloque que manda `project-os` a secas o con npx falla; el lanzador, la prosa y la ayuda del CLI no
- **PRUEBA** `test/public-guidance.test.mjs` :: una orden a secas se ve en citas, viñetas, `~~~` y código en línea; un ejemplo o una salida pegada no es una orden

#### Scenario: El nombre aparece sin ser una orden (P1)
- **WHEN** `project-os` aparece como nombre en prosa, en la ayuda del CLI, en un comentario, en la salida de un comando, en `npm run`, en la ruta del lanzador o en un ejemplo de JSON, YAML o diff
- **THEN** la comprobación no falla
- **PRUEBA** `test/public-guidance.test.mjs` :: una orden a secas se ve en citas, viñetas, `~~~` y código en línea; un ejemplo o una salida pegada no es una orden
