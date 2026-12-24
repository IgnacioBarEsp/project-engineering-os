## 1. Arreglo

- [x] 1.1 Declarar el override en los dos manifiestos y actualizar solo `cross-spawn` en los dos locks.
- [x] 1.2 Comprobar en `check:package` que cada override sea exacto, se use y coincida con el lock.
- [x] 1.3 Probar que el lock anterior hace fallar la prueba.

## 2. Verificación

- [x] 2.1 `check:audit` en 0 y `npm ci` del blueprint sin avisos altos ni críticos.
- [x] 2.2 Suite completa y fixtures normal y aislado.
- [ ] 2.3 Revisión adversarial en contexto limpio, con sus hallazgos resueltos.
