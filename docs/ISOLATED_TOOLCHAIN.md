# Herramientas separadas del producto

Un proyecto puede conservar su `package.json`, lockfile y dependencias mientras instala las herramientas
de ingeniería en otra subcarpeta. El soporte se incorpora en 0.5.0; requiere actualizar el wrapper y su
resolver mediante el constructor. No está disponible en 0.4.0.

`bootstrap --adopt` prepara esta carpeta por su cuenta en un [proyecto existente](EXISTING_PROJECTS.md) con
pnpm, yarn o bun. Los pasos de abajo son para hacerlo a mano.

## Selección explícita

En el archivo existente `.project-constructor/config.json`, conserva sus demás propiedades y añade:

```json
{
  "toolchainRoot": ".project-os/toolchain"
}
```

El fragmento muestra solamente la propiedad nueva; no reemplaza la configuración completa. La ruta usa
`/`, es relativa a la carpeta del proyecto y no puede estar vacía, contener `.` o `..`, apuntar a
metadatos reservados, atravesar enlaces simbólicos ni llevar `"`, `$`, `%`, `!` o acentos graves. La configuración
admite hasta 64 KiB. Los manifiestos y metadatos de paquetes se leen como objetos JSON regulares de hasta 16 MiB cada uno.

Seleccionar una carpeta no instala nada. Prepárala con su propio `package.json` y `package-lock.json`,
fijando exactamente `@fission-ai/openspec` a `1.6.0` y `create-project-engineering-os` a la misma release
del estado del constructor. Copia también el bloque `overrides` del `package.json` sembrado: sustituye
dependencias internas de OpenSpec con avisos de seguridad. Revisa el lockfile, licencias y política de instalación antes de ejecutar
`npm ci --ignore-scripts` **desde esa subcarpeta**. No ejecutes este paso en el manifiesto del producto.
Companion ya proporciona esa preparación visual; consulta [el entorno de la app en GitHub](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/companion/ENVIRONMENT.md).

## Uso y verificación

Desde la raíz del proyecto preparado, estos comandos usan el entorno del ejemplo:

```sh
node ./.project-constructor/openspec.mjs --version
node ./.project-os/toolchain/node_modules/create-project-engineering-os/bin/project-os.mjs sync --target . --dry-run
node ./.project-os/toolchain/node_modules/create-project-engineering-os/bin/project-os.mjs sync --target .
node ./.project-constructor/openspec.mjs init --tools codex,claude,cursor,github-copilot,opencode
node ./.project-os/toolchain/node_modules/create-project-engineering-os/bin/project-os.mjs opsx-adapt --target .
node ./.project-os/toolchain/node_modules/create-project-engineering-os/bin/project-os.mjs opsx-check --target .
node ./.project-os/toolchain/node_modules/create-project-engineering-os/bin/project-os.mjs doctor --target .
```

Revisa el plan de sync antes de aplicarlo: registra el cambio de configuración y conserva las semillas
del producto. Doctor puede detectar estado pendiente si aún no sincronizaste. `init` genera los workflows
oficiales. El wrapper conserva el aislamiento temporal de preferencias de
generación y desactiva la telemetría de OpenSpec salvo elección explícita del entorno. Usa el mismo Node
con el que se lo ejecuta; no instala un runtime ni cambia PATH. Los scripts del producto no se modifican.

El wrapper, OPSX y doctor resuelven la misma ubicación y exigen versión exacta en manifiesto, lock e
instalación, nombre correcto y archivo de entrada del paquete. Un shim de `node_modules/.bin` por sí solo
no demuestra una instalación válida. Los checks no ejecutan la CLI seleccionada ni scripts del proyecto.
Esto comprueba identidad declarada y ubicación; no sustituye la verificación de integridad del paquete
descargado ni ofrece un bloqueo de archivos frente a cambios simultáneos de otros procesos.

## Recuperación

Si falta la instalación seleccionada, la verificación falla con su ubicación y una acción de recuperación.
No se busca una instalación global ni se vuelve silenciosamente a la raíz. Restaura el lockfile revisado
y la instalación en esa ubicación, o selecciona explícitamente otra ubicación previamente verificada.

Para volver al modo tradicional, elimina solamente `toolchainRoot` de la configuración, después de
comprobar que las versiones exactas están instaladas en la raíz. El cambio de selección no mueve,
sobrescribe ni elimina ninguna carpeta. [Sync y rollback](RECOVERY.md) mantienen sus reglas de ownership;
la configuración y los entornos pertenecen al consumidor. Adoptar con
[una lista de hashes](EXISTING_PROJECTS.md) conserva los archivos existentes, pero no añade dependencias ni
demuestra que las herramientas estén activas.

## Actualizar

PEOS no instala nada por su cuenta. Si a esta carpeta le falta PEOS u OpenSpec, o tiene otra versión, `upgrade` se
detiene antes de escribir con `TOOLCHAIN_OUTDATED` y da el comando que la pone al día, con tu carpeta y solo lo que falta:

```sh
npm install -D -E --ignore-scripts --prefix ".project-os/toolchain" create-project-engineering-os@<versión>
```

Ejecútalo y repite `upgrade`. Tu `package.json` y tu lock solo cambian si también declaran PEOS o conservan un script
de 0.1.x. En los de esta carpeta, `upgrade` corrige [las versiones con avisos de seguridad](COMPATIBILITY.md#avisos-de-seguridad-al-actualizar)
que usa OpenSpec; si cambió alguna, termina pidiendo `npm ci --ignore-scripts --prefix ".project-os/toolchain"`.

Si no usas una carpeta aparte y la raíz es de pnpm, yarn o bun, pasa lo mismo con el comando de ese gestor, por ejemplo
`pnpm add -D -E create-project-engineering-os@<versión>`. PEOS comprueba lo que declara `package.json` y lo instalado
en `node_modules`; ese lock no lo lee.

Hay tres límites:

- Con `package-lock=false` o `lockfile-version=1` en `.npmrc`, npm no guarda el lock que PEOS necesita y el comando se
  repite: quita esa línea.
- pnpm 9 pide `-w` para instalar en la raíz de un espacio de trabajo: agrégalo al comando. pnpm 11 no lo necesita.
- pnpm 11 termina con error hasta que decidas sobre el script de instalación de OpenSpec. PEOS no lo necesita: en
  `pnpm-workspace.yaml`, dentro de `allowBuilds`, deja `'@fission-ai/openspec': false`.
