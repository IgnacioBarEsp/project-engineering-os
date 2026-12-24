## 1. Arreglo

- [x] 1.1 Aceptar `^26.13.0` desde `src/runtime-support.mjs` y usar ese rango en el lock sembrado.
- [x] 1.2 Actualizar manifiestos, locks, metadata sembrada y documentación.
- [x] 1.3 Agregar Node 26 a la matriz de CI y a la sembrada.
- [x] 1.4 Probar que un rango distinto en cualquier archivo activo hace fallar la prueba.

## 2. Verificación

- [x] 2.1 `npm ci`, suite y fixtures normal y aislado con Node 26 real, en 26.13.0 y en la última versión.
- [x] 2.2 Suite completa con Node 24.18.0 y controles del repositorio.
- [x] 2.3 Revisión adversarial en contexto limpio: un Major y dos Minors, corregidos.
