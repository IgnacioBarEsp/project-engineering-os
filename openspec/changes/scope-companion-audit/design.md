## Decisions

**Decide el diff, no una etiqueta.** El trabajo compara el commit de integración con su primer padre: la base del PR, o el `main` anterior tras integrar. Si no puede calcularlo, falla.

**El trabajo corre siempre y es obligatorio.** Un trabajo omitido por filtro de rutas se confunde con uno que pasó; así, el resultado de `CI / required` sigue exigiendo cuatro éxitos.

**No es una excepción de la política.** `config/dependency-audit-policy.json` no cambia y el aviso no se declara aceptado.

## Rollback

Revertir el commit. La auditoría vuelve a bloquear todo PR.
