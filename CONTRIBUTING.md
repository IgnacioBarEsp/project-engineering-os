# Contribuir

Gracias por mejorar Project Engineering OS. El proyecto acepta documentación, correcciones, perfiles y
cambios al runtime mediante pull request.

## Flujo

1. Busca un issue equivalente.
2. Para cambios no triviales, acuerda en el issue pedido, alcance, criterios y qué no.
3. Crea una rama desde `main`.
4. Ejecuta `npm ci` y `npm run check`. Si cambia lo que recibe un proyecto, también `npm run acceptance`: usa el
   registro de npm y tarda cerca de un minuto.
5. Si cambia comportamiento, actualiza specs OpenSpec y añade casos negativos.
6. Abre un PR con evidencia, licencias afectadas y los hallazgos que quedaron como deuda.

No edites artefactos OPSX como si pertenecieran al renderer general. No añadas secretos, telemetría,
servicios pagados obligatorios ni defaults de producto. Dependencias nuevas requieren licencia, costo,
mantenimiento, alternativa y motivo.

## Plugins de agentes externos

Si quieres usar [Impeccable](https://github.com/pbakaus/impeccable#installation), instálalo desde el
mecanismo oficial de plugins de tu agente y consulta allí los pasos vigentes para tu proveedor. No copies
la skill o sus agentes a `.github/`, ni habilites un hook de proyecto en este repositorio. Revisa el origen
y los permisos solicitados por cualquier plugin antes de confiar en él. El directorio `.impeccable/` se
reserva para estado local de esa herramienta y no forma parte del export público.

Los commits deben declarar autoría mediante el certificado DCO: al contribuir confirmas que tienes
derecho a enviar el trabajo bajo MIT. Puedes firmar con `git commit -s`.

Todo PR requiere revisión adversarial, evidencia y una decisión del mantenedor. En el flujo habitual, una
persona revisa la contribución antes de integrarla. El mantenedor puede delegar explícitamente ejecución,
revisión, integración o publicación para un alcance concreto; el PR debe registrar esa autorización y el
origen real de la evidencia. La revisión de un agente sobre su propio trabajo no es revisión humana ni
independiente. Un contribuidor no puede atribuirse esa delegación ni fabricar aprobaciones.

La delegación conserva los cuatro datos de entrada, OpenSpec local fijado, spec aprobada, el cierre comprobado
por `readiness-check --phase archive`, el registro de la deuda real y el archivo oficial. Tampoco omite `CI / required`, integración protegida, protección de
tags, comparación del artifact canónico ni la identidad OIDC de publicación. No se eliminan protecciones
para resolver una revisión o un fallo de CI.
