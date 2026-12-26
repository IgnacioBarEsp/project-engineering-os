# Project OS remoto

Project OS es la vista compartida del trabajo: issues, estados, evidencia y gates. PEOS no crea ni configura
el tablero: lo haces tú en GitHub, o tu agente con tu permiso.

**Úsalo si:** quieres configurar GitHub Projects, protección de ramas o entender por qué un issue está
bloqueado.

En tu proyecto PEOS no instala columnas ni etiquetas: usa las que quieras. Lo único que envía a GitHub es la
deuda, y solo cuando ejecutas `debt sync`: un issue por plan en pausa. Para eso sí hace falta una etiqueta en
tu repositorio, y se crea una vez: `gh label create debt-remediation`. Si no quieres la deuda allí, pon
`"mode": "off"` dentro de `github` en `.project-os/debt/config.json`. Si antes la apagaste borrando
`.project-os/github/product-os.json`, sigue apagada; `"mode": "required"` la enciende.

Este repositorio sí tiene las suyas, en
[`.project-os/repository-governance.json`](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/.project-os/repository-governance.json):
Backlog, Ready, In progress, In review, Blocked y Done; labels `bug`, `change`, `documentation`,
`debt-remediation`, `security`, `incident` y `rollback`.

La rama por defecto exige PR, checks de CI y conversaciones resueltas; prohíbe force-push y borrado. En
la etapa de mantenedor único no exige un review que el autor no puede darse a sí mismo: la aprobación
humana se registra en el issue. Los PR externos sí requieren revisión del mantenedor. El environment
`npm-publish` protege la identidad OIDC. Autenticación, creación de recursos y cambios de protección son
gates humanos.

La ausencia, cancelación o skip inesperado de un check no equivale a éxito.

Para saber qué decisiones siguen siendo humanas, consulta la [guía manual](GUIA_MANUAL_USUARIO.md).
