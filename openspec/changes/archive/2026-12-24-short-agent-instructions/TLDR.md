# Resultado

Un proyecto nuevo recibe un solo archivo de instrucciones, `AGENTS.md`, de 4 453 bytes en vez de 18 792. `CLAUDE.md` lo importa y Copilot recibe un puntero. Dice el flujo, qué preguntar y qué no hacer nunca; las reglas propias van al final y mandan.

## Verificación

- Suite completa, fixture (parity, OPSX, doctor JSON y segunda ejecución sin cambios) y controles en Windows con Node 24.18.0, sobre `main` con el perfil web dentro.
- CI en Linux, macOS y Windows con Node 22, 24 y 26, en verde sobre el commit anterior a esta mezcla: https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51681130296
- 32 mutaciones, todas detectadas, antes de la última mezcla.
- Proyectos reales de 1.0.0 actualizados y revertidos por quien integra: con un «nunca» propio, con una excepción anidada y con la guía editada. La regla se conserva en los tres y `rollback` devuelve los mismos bytes.
- Los enlaces de `AGENTS.md` existen y 14 de las 15 guías sembradas quedan a dos saltos; la otra es el aviso de archivos administrados. `check:docs` y `check:neutrality` en verde.
- Límite probado: `AGENTS.md` sembrado no pasa de 5 120 bytes.

## Reversión

`git revert` del commit de integración. En un proyecto, `project-os rollback --transaction <id>`.

## Recuperación

Si alguien editó una copia que se retira, `upgrade` se detiene, la nombra y no escribe nada. `docs/COMPATIBILITY.md` dice cómo seguir.

## Revisión en contexto limpio

0 Blockers, 5 Majors y 6 Minors, corregidos. El más serio: un «nunca» propio pasaba a «pregunta antes». Ahora `AGENTS.md` nombra las prohibiciones del proyecto y `permissions.json` manda.

## Decisiones sobre textos que se contradecían

- `openspec/config.yaml` sembrado afirmaba que nada se había elegido. El issue lo dejaba fuera; entró porque la guía nueva lo contradecía.
- Las reglas viejas se descartan solo si queda al menos la mitad de la guía de 1.0.0.
- La matriz de capacidades queda en JSON, no en las instrucciones.

## Lo que no cubre

- GitHub no documenta que Copilot siga el puntero en todos sus chats.
- En la terminal, Cursor carga además 1,5 KB de reglas de otro agente.
- Un proyecto actualizado conserva su `README.md`, su `openspec/config.yaml` y su `.project-os/instructions.md` viejos.
- La prueba de frases que caducan reconoce redacciones conocidas, no todas.
- `AGENTS.md` nombra `project-os gate`, que llega con #241. No se publica en npm sin ella.
