# Resultado

`bootstrap --adopt` suma PEOS a una web que ya existe con un comando: conserva los archivos propios, muestra lo que cambia, dice cómo seguir y cómo deshacerlo.

## Verificación

- Suite completa, fixture (parity, OPSX, doctor JSON y segunda ejecución sin cambios), controles y auditoría en Windows con Node 24.18.0, sobre `main` 28240c2.
- CI en Linux, macOS y Windows con Node 22, 24 y 26: https://github.com/IgnacioBarEsp/project-engineering-os/actions/runs/51692281628
- 73 mutaciones, todas detectadas.
- Webs reales con npm, pnpm, Yarn 1 y Yarn 4 Plug'n'Play, con ESLint, Prettier y Biome reales.
- Repetido por quien integra, con el CLI sobre una web con CRLF y reglas propias: adoptar, repetir, revertir, revertir tras `git restore`, seis cortes a distinta altura, edición propia posterior y `CLAUDE.md` guardado como enlace.
- Compatible hacia atrás: la vía con lista de hashes sigue igual y el formato del estado instalado no cambia.
- Sin dependencias nuevas.

## Reversión

`git revert` del commit de integración. En un proyecto, `project-os rollback` con el id que imprime el comando.

## Recuperación

Un `rollback` tras una adopción o un `rollback` cortados deja el árbol original: 42 procesos reales cortados en momentos distintos. Si la persona editó un archivo después, se detiene, lo nombra y no toca nada.

## Revisión en contexto limpio

Dos rondas: 0 Blockers y 9 Majors, corregidos con prueba. Los últimos cuatro los comprobó quien integra, sin otra ronda.

## Lo que no cubre

- Con pnpm, Yarn o bun, `upgrade` falla y no se siembra el workflow. El comando lo avisa.
- Con bun solo se probó la detección, sin instalar.
- `upgrade` puede reordenar `package.json`. Ya ocurría antes.
