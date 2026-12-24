## Context

Estado oficial consultado el 24 de diciembre de 2026 en el [calendario de Node.js](https://github.com/nodejs/Release#release-schedule) y en [nodejs.org/dist](https://nodejs.org/dist/index.json): 22 y 24 en mantenimiento, con fin el 2027-04-30 y el 2028-04-30; 26 en Active LTS, con fin el 2029-04-30. Última versión: 26.15.1.

El rango estaba escrito a mano en código, manifiestos, locks, metadata sembrada y documentación.

## Decisions

**Mínimo de cada línea.**

- 26.13.0: primera versión de la línea marcada LTS. La 26.12.1 todavía era Current.
- 22.22.0: entrega de seguridad del 12 de enero de 2026. Es el mínimo desde la primera versión del proyecto y la CI lo prueba exacto.
- 24.18.0: #155 la tomó de `.nvmrc` y de la app. No es un límite técnico: npm 11.19.1 y OpenSpec 1.6.0 aceptan versiones anteriores. Es la que el proyecto prueba.

No se suben 22 ni 24: quitaría soporte sin una razón comprobada.

**Un solo módulo define el rango.** `runtime-support.mjs` lo arma desde una lista de mínimos, y de ahí salen la comprobación, los mensajes y la entrada del lock sembrado. JSON y Markdown no pueden importarlo, así que una prueba recorre los archivos del repositorio y compara. Quedan fuera los históricos, la app y las propias pruebas. Reconoce rangos que empiezan por `^22`; no entiende una frase como «Node 22 o superior».

**Matriz del núcleo: las tres líneas en los tres sistemas.** Son 9 trabajos. El repositorio es público, así que no cuestan, y ninguno tarda tanto como el de la app en Linux. Dejar 24.x solo en Linux quitaba de Windows la línea recomendada.

**Matriz sembrada: 24.x en tres sistemas y las otras en Linux.** Son 5 trabajos, uno menos que hoy. Un proyecto privado paga los minutos, y los de macOS son los más caros.

**Node 24 sigue recomendada.** Es la que fijan `.nvmrc` y la app. Cambiarla es otra decisión.

## Risks

`26.x` se mueve con cada versión de Node y puede poner la CI en rojo sin cambios propios. Es el aviso que se busca.

## Rollback

Revertir el commit. Quien use Node 26 vuelve a Node 24.
