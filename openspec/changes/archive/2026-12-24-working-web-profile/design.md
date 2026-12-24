## Decisions

- **El comando edita los dos archivos y llama a `sync`.** Si `sync` falla, los restaura byte a byte. `disable` es la misma función con el valor contrario. Conserva sangría y fines de línea, pero una lista escrita en una sola línea queda en varias. Los dos archivos van fuera de la transacción, así que `rollback` no quita el perfil: lo avisa con el comando que falta.
- **`doctor` mira los scripts y no los ejecuta**, porque es de solo lectura. Un PASS dice que los comandos existen; ejecutarlos le toca a la compuerta de #223. El texto que `npm init` pone en `test` cuenta como ausente.
- **La lista vive en `projectScripts` del catálogo** y el proyecto puede acortarla. Un catálogo de 1.0.0 no la tiene y usa la del paquete.
- **Los demás perfiles quedan en SKIP.** `doctor` no puede verificar un modelo de amenazas: PASS sería falso y WARN no se podría resolver.
- **`web-check` es un archivo del proyecto**, para adaptarlo sin conflictos de `sync`. A cambio, `upgrade` no lo actualiza. No arranca la web ni adivina su puerto, que puede ser de otro proyecto: exige la dirección y muestra la URL final y el título.
- **Un verde dice lo que no miró.** Una página vacía sale con 2; lo que axe no decide y lo que un contenedor corta se avisa sin fallar, porque puede ser intencional; una línea fija recuerda clics, contenido tardío y sesión.
- **Cada página tiene 60 segundos.** Un script en bucle bloquea también las esperas de Playwright. Si el cierre tampoco responde, `process.exit` termina el navegador.
- **El desborde se mide con `scrollWidth`** aunque la página use `overflow-x: hidden`, que tapa la barra y deja el contenido cortado. A 360 px emula un móvil, así que también falla si falta `<meta name="viewport">`.
- **Las capturas van a una carpeta con su propio `.gitignore`**, porque el del proyecto se siembra una sola vez y no llegaría a quien ya usa PEOS. La guía de lectura en frío usa esas imágenes: es una señal, no bloquea y no depende de ningún modelo.

## Risks

- Páginas con peticiones continuas esperan hasta 5 segundos por ancho antes de medir.
- La medición se prueba en CI con un documento falso; con Chromium real, solo a mano.
- Un adorno o un menú oculto que sobresale con `body { overflow-x: hidden }` cuenta como desborde.

## Rollback

Revertir el commit. En un proyecto, `project-os profile disable ui`.
