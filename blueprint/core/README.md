# Tu proyecto

Cambia este texto por el de tu proyecto: qué es y cómo se abre.

Este repositorio usa Project Engineering OS (PEOS): tu agente anota lo que pides, no pierde lo que decides y no agrega
lo que nadie pidió. Las reglas que lee tu agente están en [AGENTS.md](AGENTS.md), y lo que decides, en
[DECISIONES.md](DECISIONES.md).

## La primera vez

```bash
npm ci
npm run openspec:init
npm run project-os:opsx:adapt
npm run project-os:check
node .project-constructor/project-os.mjs hooks
```

La última orden se ejecuta una vez en cada copia del proyecto. Desde entonces, cada commit se revisa solo.

## Cuando haga falta

- Empezar con una entrevista antes de construir: copia a tu agente el [Prompt 01](docs/engineering/PROMPT_01_DISCOVERY_PROYECTO.md).
- Qué se pidió y qué falta: `node .project-constructor/project-os.mjs status`
- Ver si la instalación está bien: `npm run project-os:doctor`. Solo mira; no cambia nada.
- Revisar tus pantallas en un teléfono y en una computadora: `node .project-constructor/project-os.mjs profile enable ui`
- Deshacer una actualización de PEOS: el comando sale al final de esa actualización.

Los archivos que mantiene PEOS llevan su licencia MIT. La licencia de tu proyecto la eliges tú.

[Guía completa](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/CLI_GUIDE.md)
