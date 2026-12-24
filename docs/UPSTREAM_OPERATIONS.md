# Operación de controles upstream

El upstream adopta configuración propia en `.project-os/`; no se ejecuta bootstrap sobre este árbol.
`readiness-policy.json`, `profiles.json` y `github/product-os.json` se sembraron desde el blueprint el
2026-09-04 y desde entonces pertenecen a este repositorio. No se sincronizan automáticamente con la semilla.

```sh
node bin/project-os.mjs readiness-check --phase propose --issue 49 --target .
node bin/project-os.mjs debt check --root .
npm run check:debt
node bin/project-os.mjs readiness-check --phase archive --change nombre-del-change --target .
```

La fase archive exige un assessment capturado cuando la deuda está configurada. `--run-local` incluye
gates que requieren un consumidor bootstrapeado; ejecútalos en el fixture, no sobre el upstream. Para OPSX:

```sh
node bin/project-os.mjs opsx-check --target ruta-al-consumidor
```

El script upstream `npm run opsx-check` fue retirado por apuntar a un layout incompatible. El CLI publicado
y el script de los consumidores siguen disponibles.

Los scripts locales `openspec:init` y `openspec:update` aíslan preferencias globales y prompts Codex en un
temporal propio durante la generación oficial. El default core/both no depende de la configuración de la
máquina. Otros comandos no crean ese temporal. La invocación directa de OpenSpec conserva su contrato
upstream; el fixture usa el wrapper y CI ejecuta el fixture completo.

## Deuda histórica

El registro operativo vive en `.project-os/debt/`. `migration.json` conserva rutas, hashes y normalizaciones
del plan propietario de los assessments importados; sus archivos de origen permanecen intactos.
`resolve-historical-purpose` resuelve las dos observaciones ya corregidas, con evidencia, sin borrar historia.
La deuda de selección de reglas por glob conserva su estado real hasta implementar y verificar su renderer.
`npm run check:debt` falla si desaparece la configuración; un SKIP no satisface este control upstream.

El [inventario histórico de #206](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/debt/HISTORICAL_DEBT_206.md) separa los 37 registros iniciales y sus
seguimientos, sin declararlos defectos nuevos. La [primera fase de identidad](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/debt/IDENTITY_RECONCILIATION_206.md)
reconcilia un ID de una corrección ya implementada; no certifica ni cierra el resto. El registro operativo,
la evidencia de la fase y el estado de integración se consultan por separado.

## Diagnóstico

Cada resultado expone `evidence.category` y `evidence.applicability`. La declaración explícita
`repositoryKind: upstream` junto con la identidad del paquete hace que las comprobaciones de forma de
consumidor sean SKIP y conserven `originalStatus`. OpenSpec, deuda y manifiesto Product OS siguen siendo
obligaciones verificables. El consumidor conserva los checks de su layout.

`sync --check` y `upgrade --check` también son comprobaciones de forma de consumidor: en este upstream
devuelven `SKIP`, sin construir un plan ni mutar archivos, cuando coinciden `repositoryKind: upstream` y la
identidad del paquete `create-project-engineering-os`. Ejecuta esos checks sobre un fixture bootstrapeado de
consumidor para verificar el blueprint. La omisión no aplica a `sync --dry-run`, `sync` mutante ni
`upgrade --apply`; esas operaciones conservan sus gates estrictos y el upstream no debe ejecutarlas.

## Perfiles y evidencia estructural

En un consumidor, `project-os profile enable <perfil> --target .` activa un perfil técnico y
`profile disable` lo desactiva. El comando cambia `.project-constructor/config.json` y
`.project-os/profiles.json` a la vez y sincroniza; si `sync` encuentra un conflicto, deja ambos como
estaban. Un perfil declarado en uno solo de los dos cuenta como activo. En este upstream, que no tiene ese `config.json`, los perfiles se editan a mano en
`.project-os/profiles.json`: flag `active`, lista `active` y `activationDecision`. Los dos perfiles de base
permanecen activos.

`doctor` informa cada perfil técnico activo así:

- Con `projectScripts` en el catálogo (hoy, `ui`: `lint`, `typecheck`, `test` y `build`): `PASS` si el
  `package.json` de la raíz los declara todos y `WARN` si falta alguno, con su nombre y cómo agregarlo. El
  proyecto puede acortar la lista en su catálogo.
- Sin `projectScripts`: `SKIP`. El doctor no puede verificar un modelo de amenazas o una migración, y no los
  da por cumplidos. Los nombra bajo el veredicto, en «Activos sin comprobar».
- Si `.project-os/profiles.json` existe y no se puede leer: `FAIL` en `profiles.catalog`.

Un `PASS` significa que los comandos existen, no que pasaron: el doctor es de solo lectura y no los ejecuta.

`codeIndexable: true` habilita comprobación, no instalación. GitNexus y CodeGraph usan recibos separados
`code-intelligence-gitnexus.json` y `code-intelligence-codegraph.json` en `.project-os/evidence/` (también
se admite la ubicación histórica `.project-constructor/evidence/`). Cada recibo exige `schemaVersion:
1.0.0`, `optIn: true`, `status: PASS`, `issuedAt`, `expiresAt` y `configHash`. El hash SHA-256 representa el
JSON canónico del config: claves ordenadas recursivamente, arrays en su orden y sin espacios. La ventana
máxima es 30 días; recibos ausentes, ilegibles, vencidos, futuros o con hash incorrecto fallan. El doctor
no arranca herramientas, indexa código ni interpreta configuración como evidencia de operación.

## Baseline y recibo del doctor upstream

El archivo `.project-os/doctor-failure-baseline.json` relaciona cada `FAIL` aceptado del doctor upstream con su
issue; hoy no hay ninguno. No convierte un `FAIL` en `PASS`. `npm run check` compara el conjunto completo de
fallos actuales con esa lista: un `FAIL` nuevo, o una fila que ya no falla, detiene el control.

El `github.project` smoke es independiente de `doctor`: el doctor solo lee el recibo.
`.project-os/evidence/github-project.json` conserva el Project configurado, fechas UTC canónicas, el hash
del manifiesto, y el procedimiento permitido. `freshness` compara ese hash con el manifiesto Product OS
local; un recibo aún no vencido también queda `invalid` si cambió la configuración. Su lectura no demuestra
acceso futuro ni autoriza escritura.

Para renovar manualmente:

```sh
gh project view 3 --owner IgnacioBarEsp --format json
```

Compara el número 3, owner `IgnacioBarEsp` y título `Project Engineering OS` con
`.project-os/github/product-os.json`. Guarda solo owner, URL, título/resultado de esa comparación y los
tiempos `issuedAt`/`expiresAt`; no guardes tokens, item lists, issues ni detalles privados. La vigencia no
puede superar 180 días. `project-os freshness --target . --json` muestra el recibo como `due-soon`, `stale`
o `invalid` junto a las entradas de frescura del catálogo; devuelve código 0 cuando solo está vencido y
nunca ejecuta el comando de renovación. `npm run check` sí falla si el recibo expirado convierte
`github.project` en un FAIL nuevo. El gate es local y offline.

La semilla del catálogo se informa como `blueprint-seed` en el upstream porque este repositorio no consume
`.project-os/tool-catalog.json`; en un consumer se informa `target`. La frescura de herramientas y la de
recibos conservan sus estados separados. El catálogo futuro de decisiones con `reviewBy` y el workflow que
abre issues corresponden a #158, no a este baseline.

La metadata permite la palabra española «todo» y la prosa indicativa como «conserva» o «sustituye la firma».
El detector solo trata como instrucción las formas observadas que nombran una ranura (`Replace with`,
`Complete the review`, `reemplaza con`, `sustituye aquí`, etc.). El marcador pendiente `TODO` en mayúsculas y
las formas explícitas `[todo ...]` siguen fallando; la salida nombra campo y patrón sin repetir el contenido
sensible. Un identificador `change` válido puede contener un término reservado si tiene varios segmentos
kebab-case; el mismo término en otro campo, o como nombre aislado, sigue fallando.

Vuelve a [documentación](README.md) o a la [decisión de autoaplicación](SELF_APPLICATION.md).
