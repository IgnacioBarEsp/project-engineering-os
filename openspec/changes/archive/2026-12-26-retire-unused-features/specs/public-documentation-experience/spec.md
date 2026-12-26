## MODIFIED Requirements

### Requirement: Las recomendaciones de integración declaran costo y control
Toda recomendación de tablero, skill, MCP o integración remota SHALL registrar necesidad, licencia, costo,
autenticación, datos enviados, permisos, evidencia de funcionamiento y rollback. La documentación MUST NOT
presentar configuración, startup o tool listing como un smoke autenticado exitoso.

#### Scenario: Una integración candidata se evalúa
- **WHEN** la documentación recomienda activarla para un contexto concreto
- **THEN** muestra los permisos y datos mínimos, el gate humano y la forma de retirarla
- **AND** una incertidumbre vigente permanece visible en vez de convertirse en PASS
- **PRUEBA** manual: leer la tabla de adopciones de `docs/SELF_APPLICATION.md`: costo, licencia, autenticación, datos enviados, permisos, evidencia y rollback

### Requirement: Upstream operations document the expected doctor baseline and receipt renewal

The upstream runbook SHALL state which doctor failures are accepted and issue-tracked, how the exact-set
baseline gate detects new or unresolved failures, and how to renew the GitHub Project receipt with its
read-only command. It SHALL explain that an expired receipt fails the baseline gate, the command is
not executed by doctor or CI, and the receipt does not certify future access.

#### Scenario: A maintainer encounters a new upstream doctor failure

- **WHEN** the baseline gate reports an unlisted `FAIL`
- **THEN** the runbook directs the maintainer to investigate and track it before any baseline change
- **AND** it forbids widening the baseline to make the check green

#### Scenario: A GitHub Project receipt is stale

- **WHEN** the receipt is close to its `expiresAt` or the baseline gate rejects it
- **THEN** the runbook gives the exact read-only command and the values to compare before renewing it
- **AND** it tells the maintainer to redact the saved receipt and never put credentials in it
- **PRUEBA** manual: leer «Baseline y recibo del doctor upstream» en `docs/UPSTREAM_OPERATIONS.md`: el comando exacto, qué comparar y qué no guardar

## REMOVED Requirements

### Requirement: El onboarding documentado preserva decisiones existentes
**Reason**: la política describía el cuestionario y los tableros retirados.
**Migration**: `bootstrap --adopt` conserva lo que ya hay; las historias empiezan lo nuevo.
