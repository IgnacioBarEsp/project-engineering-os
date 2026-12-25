# Runbook de bootstrap

## Preflight

1. Trabaja en la raíz Git y clasifica el working tree.
2. Usa la versión exacta declarada en `package.json`/lockfile.
3. Verifica Node `^22.22.0 || ^24.18.0 || ^26.13.0` y npm; se recomienda Node 24 LTS.
4. En brownfield, guarda tu trabajo en un commit, revisa el plan y aplícalo sin `--dry-run`. Después sigue los
   pasos que imprime, en lugar de los de «Instalación». `--adopt` existe desde la 1.1.0:

```sh
npx --yes create-project-engineering-os@<VERSION> bootstrap --adopt --dry-run
```

## Instalación

En una carpeta vacía:

```sh
npx --yes create-project-engineering-os@<VERSION> bootstrap --target .
npm ci
npm run openspec:init
npm run project-os:opsx:adapt
```

OpenSpec es el único owner de sus workflows OPSX. El renderer general no los crea.

## Validación

```sh
npm run project-os:check
npm run project-os:doctor
npm run project-os:doctor:json
npm run project-os:github-plan
npm run project-os:bootstrap
npm run project-os:check
```

El segundo run debe producir cero drift inesperado. Doctor es read-only y distingue configuración,
startup, tool listing y smoke autenticado.

## Recuperación

Repite el mismo comando para reanudar una transacción compatible o ejecuta:

```sh
npm run project-os:rollback -- --transaction <id>
```

El rollback se detiene ante hashes posteriores. No borres journals, registros de deuda o trabajo humano;
no uses `git reset --hard`.

## Handoff

Termina antes del discovery. Presenta versión, transaction ID, PASS/FAIL/WARN/SKIP, recuperación, gates
manuales y evidencia. Después ofrece `PROMPT_01_DISCOVERY_PROYECTO` en un chat nuevo cuando convenga a la
sanidad del contexto.
