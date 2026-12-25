# PROMPT_00_BOOTSTRAP_ENTORNO

Este prompt prepara y verifica el sistema de ingeniería sin preguntar todavía qué producto quieres
construir. Si ya registraste una ruta con el [prompt router](PROMPT_ROUTER_INICIO.md), este prompt la
reutiliza en lugar de reabrir la clasificación.

**Antes de pegarlo:** abre tu agente en la raíz del repositorio y sustituye `<VERSION_APROBADA>` por una
versión exacta: `npm view create-project-engineering-os version` dice cuál es la vigente. El agente puede ejecutar
el trabajo local; debe detenerse ante autenticación, costos, licencias o mutaciones remotas.

Copia únicamente el bloque siguiente en una tarea abierta en la raíz del repositorio, nuevo o con contenido.

```text
Actúa como Principal Engineer y prepara exclusivamente la Etapa A, el núcleo universal de ingeniería de
este repositorio. No preguntes todavía qué producto deseo crear. No elijas ni instales frameworks, bases
de datos, cloud, IA, UI o dependencias de aplicación.

Usa la versión exacta de Project Engineering OS que te indicaré como <VERSION_APROBADA>. Si falta esa
decisión, detente y pídela; no uses latest ni una copia improvisada.

Antes del paso 1, lee .project-os/onboarding-state.json si existe. Usa su ruta registrada para elegir el
orden y la profundidad de la explicación: beginner explica cada verificación en lenguaje simple,
experienced-new resume, brownfield inventaría y preserva antes de escribir. No reabras la clasificación, no
añadas preguntas de ruta y no preguntes por stack, framework, base de datos, cloud, UI ni por el producto
completo. Si el archivo no existe, continúa en el orden estándar y declara que la ruta no quedó registrada.

1. Lee AGENTS.md si existe y clasifica Git root, working tree, trabajo activo y conflictos.
2. Comprueba Git, npm y Node ^22.22.0 || ^24.18.0 || ^26.13.0 sin reparar automáticamente; recomienda Node 24 LTS.
3. Si el repositorio ya tiene archivos propios, salta los pasos 4 y 5. Con mi permiso, guarda en un commit lo
   que esté sin guardar, también onboarding-answers.json y .project-os/onboarding-state.json, salvo .env y claves,
   que van en .gitignore. Después ejecuta:
   npx --yes create-project-engineering-os@<VERSION_APROBADA> bootstrap --adopt --dry-run
   Muéstrame qué cambia. Si lo apruebo, repite sin --dry-run y sigue en orden los pasos que imprime. Si no
   reconoce --adopt, esa versión es anterior a la 1.1.0 y no sirve aquí: detente y dímelo.
4. Si está vacío, o solo tiene esos dos archivos, ejecuta:
   npx --yes create-project-engineering-os@<VERSION_APROBADA> bootstrap --target .
   npm ci
5. Genera workflows OPSX únicamente con la CLI OpenSpec local:
   npm run openspec:init
   npm run project-os:opsx:adapt
   No uses --tools all ni dupliques OPSX en el renderer general.
6. Ejecuta:
   npm run project-os:check
   npm run project-os:doctor
   npm run project-os:doctor:json
   npm run project-os:github-plan
   npm run project-os:bootstrap
   npm run project-os:check
7. Comprueba un segundo run sin drift, cinco harnesses, OpenSpec fijado, política/registro de deuda
   válidos y vacíos, diez issues neutrales de discovery, documentación encontrable y ausencia de
   decisiones de producto.
8. Revisa los gates SDD y Debt Control Loop. No inventes issue/change durante el bootstrap. No crees
   recursos GitHub, autentiques servicios, cambies branch protection o publiques nada sin autorización.
9. Presenta PASS/FAIL/WARN/SKIP con causa y recuperación, transaction ID, versión exacta, archivos
   administrados, gates manuales y rollback.
10. Pregunta si deseo recibir un prompt de relevo para ejecutar PROMPT_01_DISCOVERY_PROYECTO en un chat
    nuevo. Recomienda chat nuevo si el contexto actual contiene implementación o investigación extensa. El
    relevo debe incluir ruta registrada, decisiones pendientes y pospuestas, versión exacta, transaction ID,
    gates humanos abiertos, rollback y prohibiciones, sin secretos.

Doctor y checks son read-only: nunca instalan, reparan, autentican, actualizan o reindexan. No interpretes
SKIP, configuración presente o ausencia de checks como éxito. Termina antes del discovery.
```

Cuando la salida no tenga FAIL injustificados y apruebes la Etapa A, continúa con el
[Prompt 01](PROMPT_01_DISCOVERY_PROYECTO.md). Si todavía no clasificaste la carpeta, vuelve al
[prompt router](PROMPT_ROUTER_INICIO.md). Para contexto adicional vuelve a la
[guía CLI](../CLI_GUIDE.md).
