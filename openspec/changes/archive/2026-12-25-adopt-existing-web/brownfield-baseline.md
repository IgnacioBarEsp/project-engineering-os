# Estado anterior

`main` 28240c2 y `create-project-engineering-os@1.0.0`, 24 de diciembre de 2026. Sumar PEOS a una web existente daba `PLAN_CONFLICT` y exigía un JSON escrito a mano con el hash de cada archivo. Sin lock previo se sembraba el de otro proyecto y `npm ci` fallaba con `EUSAGE`. Al terminar no quedaba ningún script `project-os:*`.
