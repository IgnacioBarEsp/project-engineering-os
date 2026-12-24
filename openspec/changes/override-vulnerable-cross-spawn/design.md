## Context

OpenSpec declara `"cross-spawn": "7.0.6"`, sin rango, así que actualizar el lock no basta: `npm ci` rechazaría un lock distinto de lo declarado.

## Decisions

**Override exacto a 7.1.2.** Los tres avisos quedan corregidos en 7.1.1; 7.1.2 se publicó el 29 de noviembre de 2026, supera los 7 días que exige `.npmrc` y conserva la licencia MIT y las mismas tres dependencias.

Alternativas descartadas:

- Subir OpenSpec: la versión 2 elimina los comandos `/opsx:*` que este núcleo adapta. Es otro cambio.
- Excepción en la política de auditoría: apaga la alarma y sigue entregando la versión vulnerable.

**La comprobación vive en `check:package`.** Ahí ya se reproduce sin red la regla de `npm ci` para dependencias y `allowScripts`. Si alguien quita el override y conserva el lock, ni ese control ni `check:audit` lo notan; lo detecta la prueba que exige el override en los dos manifiestos.

## Risks

OpenSpec no probó 7.1.2. Lo usa solo en `workset`, un comando que el núcleo no llama. Se comprueba con la suite completa y los dos fixtures.

## Rollback

Revertir el commit y ejecutar `npm ci`. Eso devuelve los tres avisos.
