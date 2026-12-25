# Debt Control Loop

El motor de deuda evita dos extremos: ignorar hallazgos reales o convertir cada warning en una obligación.
Primero verifica, después clasifica y solo entonces decide si el plan debe detenerse.

**Úsalo si:** estás cerrando un change, recibiste resultados de un scanner o un plan quedó pausado.

Un warning, TODO o scanner es un candidato, no deuda verificada. Un cierre con hallazgos los
registra en un assessment inmutable; si no hubo, no hay nada que declarar.

Categorías: `defect`, `technical-debt`, `external-risk`, `decision-required`, `optional-improvement`,
`false-positive` y `duplicate`.

Disparan saneamiento: Blocker/Major verificado, riesgo transversal crítico, excepción vencida, cinco
flujos con deuda residual, el mismo hallazgo en tres flujos o presupuesto de cinco unidades. La pausa
afecta al plan dueño salvo riesgo transversal crítico. El issue de saneamiento es idempotente y exige
**NO GENERAR MÁS DEUDA TÉCNICA**.

`debt check` es read-only. `capture` y `sync` son las mutaciones explícitas. La configuración seed-once
permite modos GitHub `auto`, `required`, `advisory` y `off`. `auto`, el inicial, equivale a `required` si existe
`.project-os/github/product-os.json` y a `off` si no. Indisponibilidad nunca se presenta como PASS falso.

`debt handoff` recomienda continuar o cambiar de chat según el alcance/contexto y genera un prompt
redactado. Los assessments y excepciones no se borran como forma de recuperación.

Si un hallazgo cerrado vuelve a aparecer en otro flujo, `capture` reabre su item con la clasificación nueva.
También reabre un menor abierto o aceptado que se confirma como más grave. Cuando una captura deja atrás lo
que decidió un flujo anterior, el registro puede anotarlo en `superseded` y `debt check` deja de
exigírselo. No edites ese campo a mano.

Si `debt check` avisa de una captura interrumpida en un registro de una versión anterior, o tras fusionar dos
ramas, recaptura el flujo que indica y revisa el item. Si otro flujo decidió después algo distinto, repite esa
decisión en un flujo nuevo: recapturar puede haber restaurado la vieja.

## Comandos esenciales

```sh
node .project-constructor/project-os.mjs debt capture --root . --flow mi-change --input assessment.json
node .project-constructor/project-os.mjs debt sync --root .
node .project-constructor/project-os.mjs debt check --root .
node .project-constructor/project-os.mjs debt handoff --root . --plan product-roadmap
```

`product-roadmap` es el plan que trae `.project-os/debt/config.json`. `assessment.json` lo escribe quien revisa, con
al menos esto; los demás valores están en `.project-os/debt/schema/assessment.schema.json`:

```json
{
  "schemaVersion": 1,
  "flow": "mi-change",
  "date": "2026-12-25",
  "kind": "feature",
  "result": "debt",
  "candidates": [{
    "title": "La lista no pagina",
    "artifact": "src/lista.js",
    "source": "review",
    "category": "technical-debt",
    "severity": "minor",
    "transversal": false,
    "critical": false,
    "planOwner": "product-roadmap",
    "evidence": [{ "type": "review", "ref": "src/lista.js", "date": "2026-12-25" }],
    "verification": { "method": "reproduction", "result": "confirmed", "date": "2026-12-25" }
  }]
}
```

`--target` y `--root` son la misma opción. Una opción que no existe o un valor que falta termina con código 2.

Si una operación se interrumpe, no borres el registro: sigue la [guía de recuperación](RECOVERY.md).

Para evaluar si una señal del proceso merece automatización, usa la
[guía opcional de oportunidades de IA](AI_OPPORTUNITY_GUIDE.md). Una recurrencia es una señal que requiere
diagnóstico; no prueba fricción por sí sola y no añade un gate ni deuda por no mantener un mapa.
