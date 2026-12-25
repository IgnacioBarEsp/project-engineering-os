# Releases

Hay dos ciclos de publicación: **Companion**, la app que se descarga, y **el núcleo**, que se distribuye
como paquete npm. Un PR integrado no publica ninguno automáticamente. Consulta primero
[estado de las entregas](PROJECT_STATUS.md).

## Companion para Windows

La release publicada es [Companion 0.1.0](https://github.com/IgnacioBarEsp/project-engineering-os/releases/tag/companion-v0.1.0).
La siguiente entrega se prepara en [#117](https://github.com/IgnacioBarEsp/project-engineering-os/issues/117).
Su versión no cambia la del núcleo que incluye. El empaquetado no ejecuta publicación automática.

1. Acordar la versión nueva y sus notas mediante SDD; no reutilizar 0.1.0 para otro instalador.
2. Construir desde un commit limpio y revisado; comprobar el artefacto con los scripts de la
   [guía de instalación y empaquetado](companion/INSTALLER.md).
3. Registrar pruebas del programa, instalación, actualización y desinstalación, distinguiendo controles
   automáticos de pasos que requieren una persona. No atribuir pruebas del renderer al instalador.
4. Publicar el instalador, `artifact-manifest.json` y `SHA256SUMS` del mismo build verificado.
5. Descargar los assets publicados y comparar identidad, tamaño y hash; no reemplazar la release anterior.
6. Reconciliar README, estado, guía, notas, capturas y enlaces de la landing con el artefacto comprobado.

No hay certificado de editor ni actualizador automático. El checksum verifica la identidad del archivo,
no la reputación de su editor. Si falla una release, se documenta y se corrige con una versión nueva;
no se mueve su tag ni se sustituyen sus bytes.

## Núcleo CLI y biblioteca

El cliente de instalación y publicación está fijado a npm 11.19.1. Revisa la fijación antes de cada
release, trimestralmente y ante un advisory del cliente; ensaya el tarball completo antes de cambiarla.
Consulta [la política de instalación](INSTALL_HARDENING.md) para la cuarentena y sus límites.

### Pasos para publicar

Los pasos marcados **Mantenedor** son solo de quien mantiene el proyecto: nadie los da por hechos en su nombre.

1. Integra o aplaza los PR pendientes y archiva sus cambios de OpenSpec.
2. **Mantenedor:** elige el número según el [versionado](architecture/VERSIONING.md) y decide si los defectos abiertos
   pueden esperar.
3. Abre el PR de versión. En `CHANGELOG.md`, pasa las notas de «Unreleased», que queda vacío, a
   `## <versión> - <fecha>`. Cambia el número en `package.json` y ejecuta `npm run check:package` y
   `npm run check:docs`: nombran cada sitio que falta y el valor esperado. Repite hasta que pasen. La prosa no la mira
   ningún control: búscala con `git grep -nF "<versión anterior>" -- README.md docs`.
4. Integra ese PR y no integres nada más hasta terminar: el workflow toma sus herramientas de `main`.
5. Comprueba ese commit antes del tag, que no se puede mover ni borrar: `CI / required` en verde en `main` y
   `node scripts/validate-release.mjs --tag v<versión>`.
6. **Mantenedor:** da el sí a publicar. Cubre los pasos 7 y 8: la Release de GitHub sale sin otra aprobación.
7. Crea el tag. Hace falta permiso de administración en el repositorio:
   `git tag -a v<versión> <commit> -m "v<versión>"` y `git push origin v<versión>`.
8. Lanza la publicación: `gh workflow run release.yml --ref main -f tag=v<versión>`.
9. **Mantenedor:** aprueba `npm-publish` en esa ejecución, dentro de Actions. Hasta entonces npm no recibe nada.
10. Ejecuta la [verificación de lo publicado](#publicación-aceptada-y-verificación-pendiente).
11. Pon las notas para personas: `gh release edit v<versión> --notes-file <archivo>`. El texto automático es solo una
    lista de PR.
12. Actualiza el [estado de las entregas](PROJECT_STATUS.md).

### Alcance del tarball npm

`package.json#files` es una allowlist explícita para `bin/`, `src/`, `schema/`, `blueprint/` y guías del
núcleo seleccionadas. El tarball incluye `docs/README.md`, la guía CLI, recuperación, ownership,
ADRs, prompts y las políticas de herramienta/cadena de suministro descritas en el
[mapa del repositorio](REPOSITORY_MAP.md). No incluye documentación de Companion, diseños de Stitch,
capturas o imágenes, estado de entregas ni esta guía de releases. Esos
archivos permanecen en GitHub y no forman parte de la instalación del consumidor. La allowlist de
`config/export-allowlist.json` describe el source exportado; no sustituye el límite del paquete npm.

Antes de una release, `check:package` empaca el `.tgz` real, compara cada ruta de su inventario con
`package.json#files` y valida los enlaces relativos dentro de la extracción. Una nueva ruta documental
requiere una adición deliberada a la allowlist y enlaces locales cuyo destino viaje en el mismo paquete.
No se amplía el patrón a todo `docs/` ni a `docs/assets/`.

Una release es un único artefacto verificable. Se crea y prueba antes de llegar a GitHub; si la aprobación
de npm tarda, el tag vuelve a demostrar que esos mismos bytes siguen siendo publicables. Esta guía resume
el camino y la recuperación cuando algo falla.

**Úsala si:** mantienes el paquete, preparas un tag o necesitas comprobar qué se publicó.

La versión sigue SemVer. Patch corrige comportamiento compatible; minor añade capacidad compatible;
major permite cambios incompatibles con migración y rollback documentados.
El workflow actual solo publica versiones estables; rechaza una versión prerelease durante el preflight.
Para habilitar prereleases hace falta diseñar y probar el canal `dist-tag` de npm y marcar la Release
de GitHub como prerelease antes de ampliar este flujo.

Una release:

1. valida tag, versión y changelog;
2. ejecuta CI sin secretos sobre el source;
3. empaca una sola vez;
4. prueba ese tarball fuera del repositorio;
5. genera `SHA256SUMS` y manifest con commit, cantidad de archivos, bytes comprimidos y bytes sin comprimir;
6. adjunta exactamente esos artefactos a GitHub Release;
7. espera la aprobación del environment `npm-publish`;
8. descarga los tres assets canónicos desde el GitHub Release;
9. reconstruye una copia de verificación desde el mismo tag;
10. exige igualdad byte por byte y publica el `.tgz` del Release con provenance OIDC.

La copia reconstruida nunca se publica. Solo demuestra que el tarball, `release-manifest.json` y
`SHA256SUMS` del Release corresponden al source protegido. El candidato temporal se conserva 35 días,
por encima de la ventana máxima de aprobación de 30 días, pero npm no depende de esa copia.

Durante la recuperación, `release/` contiene la copia reconstruida desde el tag porque es la salida
permitida por los controles del propio source. Los assets canónicos se descargan después en
`canonical-release/`. El comparador exige igualdad exacta entre ambos directorios y `npm publish` acepta
únicamente `./canonical-release/*.tgz`. Esta separación también permite relanzar un tag cuyo GitHub Release
ya existe sin mezclar la evidencia reconstruida con la única copia publicable.

Si falta un asset, aparece uno adicional o cualquier byte difiere, el job falla antes de `npm publish`.
Se investiga y se relanza el workflow con el mismo tag solo si npm aún no aceptó la publicación.
No se mueve el tag, no se reutiliza la versión y no
se sustituye el Release por una reconstrucción distinta. Habilitar immutable releases es un endurecimiento
administrativo compatible, pero no un requisito ni una mutación automática de este flujo.

El tag que se despacha se valida como dato y se resuelve siempre mediante `refs/tags/<tag>`, nunca
como una referencia ambigua. Los comandos reciben su valor mediante `RELEASE_TAG`; el preflight
compara `HEAD` con el commit del tag remoto exacto antes de generar o publicar artefactos; el job
GitHub compara además el commit del manifest del candidato con ese checkout. Los tres jobs cargan
los validadores revisados desde el SHA exacto del workflow despachado en `main`. Todos los jobs exigen
despacho desde `main`; los environments `github-release` y `npm-publish` también se limitan a `main`
y deshabilitan el bypass administrativo. `npm-publish` conserva su revisión requerida.

## Publicación aceptada y verificación pendiente

npm puede aceptar y firmar el paquete antes de que su versión y procedencia estén disponibles. El probe
espera hasta diez minutos, con solicitudes de hasta quince segundos y espera progresiva de uno a quince
segundos. Reintenta metadata parcial, fallos de red, HTTP 404, 408, 429 y 5xx. Errores permanentes, JSON
inválido o identidad divergente fallan; agotar el plazo nunca significa PASS.

Si npm ya aceptó la versión, abre **Actions → Verify published release → Run workflow**, selecciona
`main` y escribe el tag existente. También puedes ejecutar:

```bash
gh workflow run verify-published.yml --ref main -f tag=v0.3.0
```

Este workflow verifica el commit del tag remoto, los tres assets esperados de GitHub, SHA-256, cantidad
de bytes e integridad SHA-512 de npm. Instala la versión exacta en una carpeta temporal con scripts
deshabilitados; la excepción de cuarentena cubre únicamente el paquete propio ya revisado. Usa npm
11.19.1 para comprobar firmas y attestations, y exige que la procedencia firmada vincule el artefacto
con este repositorio, el workflow de release y el commit canónico. No ejecuta el código instalado.
Los permisos son solo de lectura; no requiere OIDC, no publica y no modifica tags ni assets.

Para comprobarlo localmente con ese cliente npm ya disponible, usa
`node scripts/verify-published.mjs --tag v0.3.0`. Se necesita `gh` autenticado para leer los assets.
El resultado JSON contiene la identidad pública verificada. Los directorios temporales de comprobación
quedan disponibles para diagnóstico local; el runner de GitHub los descarta al terminar.

Una firma, commit o checksum divergente requiere investigación. Si solo falla disponibilidad o vence el
plazo, repite **Verify published release**. Conserva el resultado original y enlaza la ejecución de
recuperación: una comprobación posterior no convierte el run anterior en exitoso.

### Evidencia de 0.3.0

El [run original 33995560577](https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/33995560577)
publicó y firmó 0.3.0 el 5 de septiembre de 2026. Su probe anterior agotó veinte segundos mientras npm
procesaba el paquete; después el registry devolvió la versión con firmas válidas. El artefacto conserva
317404 bytes, commit `de47fb7b1373da7f02ea2bac5958635a338f76e0` y SHA-256
`e5d0e54a96ac0f93d4afa7b002f851a2771a54246d4da56954584b5c1dc07ada`.
El cierre con la ejecución de recuperación se registra en el
[issue #74](https://github.com/IgnacioBarEsp/project-engineering-os/issues/74).

## Checkout y recuperación de defectos

Antes de empacar, `pack-release.mjs` rechaza archivos con `eol=lf` que Git detecta como `crlf`,
`mixed`, desconocidos o divergentes entre índice y worktree. `none` significa que no hay terminadores;
se acepta solo cuando tanto índice como worktree reportan `none`, sin reescribir el archivo. Para una
release cuyo tag inmutable preceda una corrección de las herramientas, los jobs de build y npm cargan
`release-lib.mjs`, el validador y el resolvedor del SHA exacto del workflow despachado en `main`; el job
GitHub carga además el verificador del manifest. Así se corrigen las herramientas sin cambiar los bytes
del tag ni del paquete. Un checkout no canónico sigue fallando con rutas concretas; no se normaliza ni
reescribe automáticamente la copia del usuario.

No se reutiliza una versión ni se mueve un tag publicado. Una release defectuosa se depreca y se corrige
con patch. `unpublish` no es el rollback normal.

La política SemVer completa está en [versionado y migraciones](architecture/VERSIONING.md). La razón de
usar un solo paquete público está en el [ADR 0001](adr/0001-public-distribution.md).
