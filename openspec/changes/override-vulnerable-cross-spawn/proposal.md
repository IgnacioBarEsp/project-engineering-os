## Why

`npm run check:audit` falla en `main` sin que cambiara el código. OpenSpec 1.6.0 fija `cross-spawn` 7.0.6 exacto y esa versión tiene tres avisos nuevos: GHSA-ghv9-86vm-4v8m (crítico), GHSA-m6qr-m48x-3xhh y GHSA-w3gc-668g-rf8f (altos). Eso bloquea `CI / required`, y además cada proyecto nuevo recibe la versión vulnerable en su lock.

Refs [#228](https://github.com/IgnacioBarEsp/project-engineering-os/issues/228), parte de [#223](https://github.com/IgnacioBarEsp/project-engineering-os/issues/223).

## What Changes

- `overrides` con `cross-spawn` 7.1.2 exacto en `package.json` y `blueprint/core/package.json`.
- La entrada de `cross-spawn` en los dos locks: versión, URL e integridad.
- `check:package` rechaza un override que no sea exacto, que nadie use o que el lock no cumpla.

## Capabilities

### New Capabilities

Ninguna.

### Modified Capabilities

- `supply-chain-governance`: se agrega el requisito de que un override de seguridad sea exacto y coherente con su lock.

## Impact

Solo afecta el árbol de desarrollo; `npm audit --omit=dev` ya daba 0. No cambian OpenSpec, la política de auditoría, Node ni CI.

Los proyectos ya creados no reciben el override: `upgrade` solo actualiza su propia dependencia. Se registra en #223 y no se resuelve aquí. La copia de OpenSpec que empaqueta el Companion también fija 7.0.6 y pertenece a su propio cambio.
