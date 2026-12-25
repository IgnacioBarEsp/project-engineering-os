## Decisiones

- **Un solo sitio.** `run.mjs` lanza y lee; `run` espera y `start` no. Reemplaza nueve formas distintas. Está en la carpeta que se siembra, como `toolchain.mjs`: el CLI y el proyecto usan el mismo archivo. Una prueba falla si otro módulo vuelve a leer la salida por su cuenta.
- **Cuándo repite.** Solo en Windows, con EPERM y sin identificador de proceso, que es la señal de que no llegó a empezar. Si con archivos también da EPERM, el bloqueo es otro y se devuelve ese error.
- **Archivos temporales.** Carpeta propia de `mkdtemp`, borrada al terminar. Si no se puede crear, vale el error original.
- **Pruebas bloqueadas.** `node --test` abre un proceso por archivo y dentro no puede. Se reconoce por `spawn … EPERM` en su salida, y solo cuando PEOS ya tuvo que usar archivos. Sale con 2, también si el comando terminó con 0 o se colgó; si además hay un fallo de verdad, con 1. Dentro, un proyecto sano que escriba ese texto también queda sin evaluar: se corre fuera.
- **Salidas largas.** La compuerta y `doctor` leen los archivos por trozos y hasta el tamaño que tenían al terminar: lo que siga vivo puede seguir escribiendo. Como llega toda la salida y después todos los errores, la compuerta muestra el final de cada una.
- **Sin preguntar si es Codex.** Se mira lo que pasa, no el nombre del entorno: sirve para cualquier otro que bloquee tuberías.

## Lo que no cubre

- Codex no deja escribir en `.git`: `git commit` y `project-os hooks` se corren fuera, con permiso. `hooks` lo pide en su mensaje.
- Si la persona abre `.git` en su configuración de Codex, el commit entra sin revisar: el `sh` de Git no arranca dentro y Git sigue como si nada. Le pasa a cualquier hook. Lo revisa la CI.
- Dentro no se permite `taskkill`: un programa colgado puede seguir vivo, y escribiendo en su archivo temporal, hasta que alguien lo cierre. El mensaje lo dice.
- En modo de solo lectura no hay dónde escribir los archivos: los comandos piden permiso para correr fuera.
- Un corredor de pruebas que calle el EPERM se informa como prueba que falla, con 1. Si lo calla y además termina con 0, la compuerta aprueba sin que las pruebas hayan corrido. Lo cubre la CI.
- Mientras un programa corre, sus archivos no tienen límite de tamaño: uno que escriba sin parar puede llenar el disco hasta que se cumpla el tiempo.
- Con archivos no se aplica `maxBuffer`: `run` devuelve la salida entera, y falla si pasa de unos 512 MB.
- Si alguien mata a PEOS a mitad de un comando, su carpeta temporal queda.
- La app Companion y los scripts de este repositorio siguen lanzando programas por su cuenta.
