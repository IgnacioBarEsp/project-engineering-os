# Purpose de las capabilities publicadas

Escribe el `## Purpose` de una capability nueva al principio de su spec en el cambio
(`openspec/changes/<id>/specs/<capability>/spec.md`): el cierre lo exige y `node .project-constructor/openspec.mjs archive <id>`
lo publica con ella. Con menos de 50 letras avisa, porque la validación estricta de OpenSpec lo rechaza. En una ya publicada
sin propósito, escríbelo en `openspec/specs/<capability>/spec.md` antes de cerrar.

Si archivas con OpenSpec directamente, descarta ese texto y publica la capability con uno sembrado bajo `## Purpose` que te
invita a redactarlo después. `openspec validate --all --strict` lo acepta, porque solo comprueba que la
sección exista. Si nadie lo mira, ese texto sobrevive a la revisión y queda en la spec publicada.

**Úsala si:** `opsx-check` o el gate de documentación te reportan un fallo `opsx.spec-purpose`.

## Qué revisa el gate

`opsx-check` inspecciona cada capability publicada en `openspec/specs/*/spec.md`. No mira los deltas de
`openspec/changes/**`, que legítimamente no declaran Purpose.

| Veredicto | Cuándo |
| --- | --- |
| `PASS` | La capability declara un Purpose propio y redactado. |
| `WARN` | Specs que ya estaban sin Purpose cuando el proyecto adoptó PEOS. Salen juntas en una línea y no hacen fallar el comando. |
| `FAIL` `purpose-placeholder` | El Purpose conserva el texto que sembró el archive, o abre con un marcador de pendiente. |
| `FAIL` `purpose-empty` | La sección existe y su cuerpo está vacío. |
| `FAIL` `purpose-missing` | La spec no declara la sección. |
| `FAIL` `spec-unreadable` | El directorio de la capability existe y su `spec.md` no se puede leer. |
| `FAIL` `specs-root-unreadable` | `openspec/specs` existe y no se puede recorrer. |
| `SKIP` | El repositorio todavía no publica capabilities. |

Qué había antes lo dice Git: cómo estaba cada spec en el commit anterior al que agregó
`.project-constructor/state.json`. Si tenía su Purpose y lo pierde después, falla. Un clon superficial no trae esa historia y ahí fallan todas: en GitHub Actions usa `fetch-depth: 0`.

Para las demás es `FAIL` y no aviso: el diagnóstico read-only no infiere PASS de nada, y una spec publicada que conserva el
texto sembrado es deuda real. El `SKIP` tampoco es un PASS; declara que no hay nada que afirmar.

## Cómo se corrige

El comando nombra el archivo. Abre esa `spec.md` y escribe bajo `## Purpose` una o dos frases que declaren
qué contrato observable posee la capability: qué garantiza, para quién y en qué límite. No repitas el título
ni enumeres requisitos; para eso está `## Requirements`.

```sh
npm run project-os:opsx:check
```

## Si actualizas desde una versión que no traía el gate

Antes de la entrada "Spec Purpose gate reaches every repository" del [CHANGELOG](../CHANGELOG.md), esta
comprobación vivía solo en el repositorio upstream. Un repositorio creado con el blueprint pudo archivar
capabilities con el texto sembrado sin que ningún check lo observara.

Después del upgrade fallan las que se publicaron con PEOS ya instalado. No es un falso positivo: es deuda preexistente
que se vuelve observable. Redacta el Purpose de cada capability que el comando nombre; no hay migración de estado que
ejecutar ni configuración que cambiar, y el comando sigue siendo read-only.

Vuelve a [documentación](README.md) para el índice completo, o revisa
[ownership](architecture/OWNERSHIP.md) para saber qué superficie pertenece a OpenSpec y cuál al upstream.
