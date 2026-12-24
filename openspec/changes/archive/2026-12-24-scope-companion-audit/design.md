## Decisions

**Decide el diff, no una etiqueta.** El trabajo compara el commit de integración con su primer padre: la base del PR, o el `main` anterior tras un merge o squash. Si no puede calcularlo, falla.

**El trabajo corre siempre y es obligatorio.** Un trabajo omitido por filtro de rutas se confunde con uno que pasó; así, el resultado de `CI / required` sigue exigiendo cuatro éxitos.

**No es una excepción de la política.** `config/dependency-audit-policy.json` no cambia y el aviso no se declara aceptado.

**Un PR apilado no obtiene la excepción.** Su base ya puede traer cambios de la app, y GitHub conserva el resultado si después se apunta a `main`.

**Límite.** Un PR puede editar este mismo control. Lo detecta la revisión, no la CI.

## Rollback

Revertir el commit. La auditoría vuelve a bloquear todo PR.
