# Project Engineering OS

Prepara un proyecto Git para trabajar con agentes de IA. Define qué construir, qué pruebas lo demuestran y qué archivos puede actualizar el constructor. El equipo conserva el control del producto.

Empieza por la [guía de uso](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/USER_GUIDE.md) o consulta el [mapa del repositorio](docs/REPOSITORY_MAP.md).
Consulta la [versión publicada](https://github.com/IgnacioBarEsp/project-engineering-os/releases/tag/v2.0.0) y el [estado del proyecto](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/PROJECT_STATUS.md).

## El método que se lleva a cada proyecto

Para un cambio de software, el recorrido es:

```text
entender la solicitud → acordar la spec → implementar → comprobar
                    → revisar riesgos y deuda → cerrar por PR
```

Una *spec* describe qué debe hacer el cambio y cómo comprobarlo. OpenSpec conserva ese acuerdo; las tareas,
pruebas y revisión ayudan a que el resultado coincida. Si queda un problema, se registra y se decide cómo
atenderlo. [Conoce el flujo SDD y sus controles](docs/UPSTREAM_OPERATIONS.md).

Las *skills* son guías de trabajo para el agente; MCP permite conectarlo con herramientas. Se evalúan según
lo que necesita el proyecto, sus permisos, licencia y compatibilidad; el núcleo no instala ninguna por su
cuenta. La [matriz de compatibilidad](docs/COMPATIBILITY.md) distingue instrucciones generadas de
integraciones realmente verificadas.

## Inicio con el CLI

El núcleo **2.0.0** sigue disponible para automatización y para Windows, macOS y Linux.
Necesitas Git, npm y Node `^22.22.0 || ^24.18.0 || ^26.13.0`; recomendamos Node 24 LTS.
En una carpeta Git vacía:

```sh
npx --yes create-project-engineering-os@2.0.0 bootstrap --target .
npm ci
npm run openspec:init
npm run project-os:opsx:adapt
npm run project-os:check
npm run project-os:doctor
```

Después, abre tu agente y sigue el [Prompt 01](docs/prompts/PROMPT_01_DISCOVERY_PROYECTO.md). ¿Prefieres que tu
agente haga también esta preparación? No ejecutes esos comandos: empieza por el
[Prompt 00](docs/prompts/PROMPT_00_BOOTSTRAP_ENTORNO.md).
Desde la 2.0.0 también basta con decirle qué quieres construir: en una carpeta vacía te propone dos o tres
historias para empezar.
La [guía CLI](docs/CLI_GUIDE.md) cubre el inicio completo, carpetas existentes y decisiones manuales.

Con PEOS en el proyecto, desde la 2.0.0; [la guía dice qué usar en la 1.0.0](docs/CLI_GUIDE.md#operación-habitual):

```sh
node .project-constructor/project-os.mjs upgrade --target . --check
node .project-constructor/project-os.mjs debt check --root .
node .project-constructor/project-os.mjs rollback --target . --transaction <id>
```

Los comandos de comprobación leen sin reparar. El rollback es una acción explícita con verificación de
ownership. [Recuperación](docs/RECOVERY.md) explica cuándo usarlo.
