# Resultado

`project-os gate` compara lo que cambió con lo que se pidió. Sale con 0 si pasa, 1 si lo arregla el agente, 2 si no pudo comparar y 3 si decide la persona.

## Verificación

- 597 pruebas (95 de la compuerta), fixture, controles, auditoría y paquete en Windows con Node 24.18.0.
- CI en Linux, macOS y Windows con Node 22, 24 y 26: https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51707364703
- Repetido por quien integra, con el CLI sobre proyectos nuevos: 23 casos reales salidos de las revisiones. Antes de las últimas correcciones acertaba 4; ahora, los 23.
- Compatible hacia atrás: ningún comando anterior cambia y nada la ejecuta todavía. Sin dependencias nuevas.

## Reversión

`git revert` del commit de integración. `gate.json` queda como archivo inerte del proyecto.

## Recuperación

Solo lee: no hay transacción que recuperar. Si se corta, se repite.

## Revisión en contexto limpio

Dos rondas: 4 Blockers y 14 Majors, corregidos con prueba o declarados. Los últimos los comprobó quien integra, sin otra ronda.

## Lo que no cubre

- No sabe si el código es bueno ni si faltó anotar un pedido. La lista completa está en `design.md`.
- Dentro del entorno cerrado de Codex en Windows todavía no corre: Node no puede leer la salida de Git. Tiene arreglo en curso, en un cambio aparte de #223.
