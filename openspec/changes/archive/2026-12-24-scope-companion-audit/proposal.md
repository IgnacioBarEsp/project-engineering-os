## Why

`CI / required` exige la auditoría del Companion en todo PR. La app está en pausa y el npm que empaqueta arrastra 4 paquetes con 23 avisos altos, 22 de ellos de `tar`. `tar` ya tiene corrección, pero ninguna versión de npm la usa, así que ningún arreglo del núcleo se puede integrar.

Refs [#230](https://github.com/IgnacioBarEsp/project-engineering-os/issues/230), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «Que frene solo Companion».

## Alcance

- `.github/workflows/ci.yml`
- `scripts/check-companion-audit.mjs`
- `scripts/check-workflows.mjs`
- `scripts/release-workflow-policy.mjs`

## What Changes

- La auditoría de la app pasa a un trabajo propio que `CI / required` exige.
- Un aviso alto bloquea los PR que tocan `apps/companion` o su workflow de publicación. En los demás es una advertencia visible. Un PR cuya base no es `main` también se bloquea, porque no muestra todo lo que trae.

No cambian la auditoría del núcleo, las pruebas de la app ni la auditoría que bloquea su publicación.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `supply-chain-governance`: alcance de la auditoría del Companion.

## Impact

Un aviso alto nuevo de la app deja de frenar el núcleo. Los actuales siguen sin corregir hasta retomarla; uno describe sobrescritura de archivos con ejecución en Windows.
