## Why

`CI / required` exige la auditoría del Companion en todo PR. La app está en pausa y sus cuatro avisos altos vienen del npm que empaqueta, sin versión corregida, así que ningún arreglo del núcleo se puede integrar.

Refs [#230](https://github.com/IgnacioBarEsp/project-engineering-os/issues/230), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## Pedido

- P1: «Que frene solo Companion».

## Alcance

- `.github/workflows/ci.yml`
- `scripts/check-companion-audit.mjs`
- `scripts/check-workflows.mjs`

## What Changes

- La auditoría de la app pasa a un trabajo propio que `CI / required` exige.
- Un aviso alto bloquea los PR que tocan `apps/companion` o su workflow de publicación. En los demás es una advertencia visible.

No cambian la auditoría del núcleo, las pruebas de la app ni la auditoría que bloquea su publicación.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `supply-chain-governance`: alcance de la auditoría del Companion.

## Impact

Un aviso alto nuevo de la app deja de frenar el núcleo. Los cuatro actuales siguen sin corregir hasta retomarla.
