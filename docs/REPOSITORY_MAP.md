# Qué pertenece al repositorio y qué recibe quien instala npm

El repositorio mantiene el núcleo y sus controles. npm entrega el CLI y una selección de guías.

## Contenido del paquete npm

`package.json#files` declara las rutas publicables. `scripts/check-package.mjs` empaca y extrae el artefacto
real, rechaza rutas que no coinciden con esa declaración y comprueba los enlaces relativos desde el `.tgz`.
La allowlist del [export del repositorio en GitHub](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/config/export-allowlist.json) cubre otra superficie: preserva
el checkout completo y no concede por sí sola permiso para incluir un archivo en npm.

| Ruta incluida | Para qué la necesita el consumidor |
| --- | --- |
| `bin/`, `src/`, `schema/`, `blueprint/` | CLI, API, contratos y semillas que bootstrap prepara en el repositorio consumidor |
| `CHANGELOG.md`, `LICENSE`, avisos y `README.md` | Historia de cambios, licencia y entrada obligatoria/documentación del paquete |
| `docs/README.md`, `CLI_GUIDE.md`, `EXISTING_PROJECTS.md`, `ISOLATED_TOOLCHAIN.md` | Instalación, adopción segura y uso del núcleo |
| `docs/COMPATIBILITY.md`, `PATH_RULES.md`, `GUIA_MANUAL_USUARIO.md` | Límites y decisiones del usuario |
| `docs/DEBT_CONTROL.md`, `PROJECT_OS.md`, `RECOVERY.md`, `SPEC_PURPOSE.md` | Operación, diagnóstico y recuperación del método |
| `docs/AI_OPPORTUNITY_GUIDE.md`, `COSTS_AND_LICENSES.md`, `INSTALL_HARDENING.md`, `SELF_APPLICATION.md`, `UPSTREAM_CONSUMERS.md`, `UPSTREAM_OPERATIONS.md` | Orientación neutral y contratos de operación del núcleo |
| `docs/adr/`, `docs/architecture/`, `docs/prompts/`, `docs/security/` | Decisiones, ownership/versionado, prompts base y política de cadena de suministro |

La lista exacta de documentos está en `package.json#files`; las carpetas de documentación permitidas se
limitan a `adr/`, `architecture/`, `prompts/` y `security/`. El checker detecta archivos Markdown nuevos o
imágenes fuera de esas rutas antes de una release.

## Contenido que permanece solo en el repositorio

Las herramientas de mantenimiento, el sitio y los recursos visuales quedan en el repositorio.

## Qué verificar al cambiar la distribución

1. Revisar `package.json#files`, no inferir el paquete a partir de la allowlist de exportación.
2. Ejecutar `npm run check:package` y comprobar las rutas y enlaces del tarball extraído.
3. Registrar `fileCount`, `unpackedBytes`, `bytes` y SHA-256 del mismo tarball en el manifest de release.
4. Confirmar que no se borraron guías del repositorio y que la reversión propuesta conserva tags y releases.

El [modelo de ownership](architecture/OWNERSHIP.md) asigna responsables. Para instalar el núcleo, sigue la
[guía CLI](CLI_GUIDE.md); para las fechas y la integridad de cada ciclo de publicación, consulta la
[guía de releases del repositorio](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/RELEASES.md).
