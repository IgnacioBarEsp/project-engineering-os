# Qué puedes descargar y qué sigue en desarrollo

Revisión: **25 de diciembre de 2026**. Este registro diferencia artefactos publicados de código integrado.
La guía de inicio y la de releases enlazan aquí en vez de repetir versiones. Un issue cerrado demuestra el cierre
de ese cambio; no publica por sí solo un instalador.

| Entrega | Estado comprobado | Fuente |
| --- | --- | --- |
| Companion para Windows x64 | **0.3.6 publicado**, con assets canónicos comprobados y ciclo protegido de instalación, actualización, desinstalación y preservación de datos aprobado | [Release 0.3.6](https://github.com/IgnacioBarEsp/project-engineering-os/releases/tag/companion-v0.3.6), [notas](../apps/companion/RELEASE_NOTES_0.3.6.md) |
| Núcleo CLI y biblioteca | **1.0.0 publicado** el 24 de septiembre de 2026. La app todavía fija la 0.5.0 | [Release del núcleo](https://github.com/IgnacioBarEsp/project-engineering-os/releases/tag/v1.0.0), [paquete de la app](../apps/companion/package.json) |
| Cambios integrados sin publicar | Núcleo: sección «Unreleased» del registro. Companion: el código va por la 0.3.7, sin instalador | [CHANGELOG](../CHANGELOG.md), [notas de la 0.3.7](../apps/companion/RELEASE_NOTES_0.3.7.md) |
| Landing actual | Armonizada con estética Obsidian Studio y contraste AAA | [Página actual](https://ignaciobaresp.github.io/project-engineering-os/), [código fuente](../site/index.html) |
| Nueva landing | Dirección y base técnica integradas; página final y publicación pendientes | Repositorio privado; el cambio se sigue en [#118](https://github.com/IgnacioBarEsp/project-engineering-os/issues/118) |

## Límites que siguen vigentes

- Instalador sin firma de editor y solo Windows x64. Compatibilidad en otros equipos requiere evidencia.
- No hay actualización automática, cuenta propia ni servicio de inferencia operado por el proyecto.
- La redacción con modelos es opcional; el modo de plantillas funciona sin proveedor.
- Una herramienta configurada no equivale a una integración ejecutada y verificada.
- No hay ahorro general de tiempo o dinero demostrado. [Mediciones](companion/EVIDENCE.md).
- Las [capturas de esta documentación](companion/SCREENSHOTS.md) son de la ventana real de 0.3.2; el
  [prototipo de diseño](stitch%20uxui/) está rotulado como tal.
- Los defectos conocidos de Companion están en los
  [issues abiertos](https://github.com/IgnacioBarEsp/project-engineering-os/issues?q=is%3Aissue+is%3Aopen+Companion).
- La comprensión con personas ajenas al proyecto sigue pendiente de [lectura en frío](companion/COLD_READING.md).

## En cada publicación

Quien publique debe reconciliar esta tabla, README, guía de instalación, changelog, capturas y enlaces de
la landing contra el tag, commit y hashes finales. No se mueven tags ni se reemplazan assets anteriores.
La [guía de releases](RELEASES.md) separa los dos ciclos.

Vuelve a [empezar con Companion](USER_GUIDE.md) o consulta el [mapa de piezas](REPOSITORY_MAP.md).
