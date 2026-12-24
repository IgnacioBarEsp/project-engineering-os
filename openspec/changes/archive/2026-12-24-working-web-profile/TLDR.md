# Resultado

`project-os profile enable ui` activa el perfil web en un comando. `doctor` dice qué script falta en vez de pedir hashes. `web-check` abre la web a 360 y 1280 px y dice qué falla, qué no pudo decidir y qué no miró.

## Verificación

- Suite: 460 de 460 en Windows con Node 24.18.0. `npm run fixture` en verde: parity, OPSX, doctor JSON y segunda ejecución sin cambios.
- CI en Linux, macOS y Windows con Node 22, 24 y 26: [ejecución 51678831978](https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51678831978).
- 76 mutaciones, todas detectadas.
- `web-check` con Chromium real contra 18 casos preparados para engañarlo: página vacía, SPA que no monta, desborde tapado, contenido recortado, contraste sobre degradado, script en bucle, servidor caído y sin dirección. Resultado esperado en todos y ningún navegador vivo al terminar.
- Un proyecto creado con la 1.0.0 publicada activa el perfil sin pasar antes por `upgrade`.
- El núcleo no agrega dependencias. Playwright (Apache-2.0) y `@axe-core/playwright` (MPL-2.0) los instala el proyecto si los quiere.

## Reversión

`git revert` del commit de integración. En un proyecto, `project-os profile disable ui`.

## Recuperación

Si `sync` falla al activar un perfil, los dos JSON vuelven byte a byte. Se probó cortando el proceso entre las dos escrituras: repetir `profile enable` lo completa.

## Revisión en contexto limpio

0 Blockers, 3 Majors y 7 Minors, corregidos. El más serio: `web-check` podía revisar otra página u otro proyecto y decir «Sin fallos». Ahora exige la dirección y muestra la URL final y el título.

## Lo que no cubre

- Clics, contenido que aparece más tarde ni páginas tras iniciar sesión; el propio comando lo dice.
- La CI prueba la medición con un documento falso. Con Chromium real se comprobó a mano.
- Un adorno o menú oculto que sobresale con `body { overflow-x: hidden }` cuenta como desborde.
- En una web adoptada, `doctor` necesita además #234.
- `upgrade` no actualiza `web-check.mjs`, porque es del proyecto.
