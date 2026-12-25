## ADDED Requirements

### Requirement: Un comando documentado se copia y funciona
Los bloques de comandos de los documentos SHALL usar una forma que exista en la terminal de quien los copia.
`check:docs` SHALL fallar si un bloque manda ejecutar `project-os …` a secas, porque solo existe dentro de `npm run`, o
con `npx`, porque sin PEOS en la raíz npm busca ese nombre en su registro, donde no pertenece a este proyecto.

#### Scenario: Un bloque manda ejecutar project-os a secas o con npx (P1)
- **WHEN** un documento con seguimiento de Git trae esa orden en un bloque, también dentro de un prompt o tras `&&`
- **THEN** la comprobación falla, nombra el archivo y la línea, y da la forma que funciona
- **PRUEBA** `test/public-guidance.test.mjs` :: un bloque que manda `project-os` a secas o con npx falla; el lanzador, la prosa y la ayuda del CLI no

#### Scenario: El nombre aparece sin ser una orden (P1)
- **WHEN** `project-os` aparece en prosa, en la ayuda del CLI, en `npm run`, en la ruta del lanzador o como carpeta `.project-os`
- **THEN** la comprobación no falla
- **PRUEBA** `test/public-guidance.test.mjs` :: un bloque que manda `project-os` a secas o con npx falla; el lanzador, la prosa y la ayuda del CLI no
