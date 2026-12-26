- [ ] 1. Pruebas de cada escenario, en rojo
- [ ] 2. Retirar las cinco funciones y lo que sembraban
- [ ] 3. Historias de arranque, `AGENTS.md`, deuda y `doctor`
- [ ] 4. Documentos, CHANGELOG y siembra real de 1.0.0 con `rollback`
- [ ] 5. Mutaciones y controles

Se archiva después de `seed-less` (#287): modifica un requisito que ese cambio publica.

Al archivar: `tool-catalog` se queda sin requisitos y OpenSpec 1.6.0 se niega («Spec must have at least one requirement»). Usa `openspec archive retire-unused-features -y --no-validate`, borra `openspec/specs/tool-catalog/` y confirma con `openspec validate --all --strict`.
