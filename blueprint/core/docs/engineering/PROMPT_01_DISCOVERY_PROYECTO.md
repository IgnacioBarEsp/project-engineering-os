# PROMPT_01_DISCOVERY_PROYECTO

Úsalo en una tarea independiente después de aprobar Etapa A, la del
[Prompt 00](PROMPT_00_BOOTSTRAP_ENTORNO.md):

```text
Actúa como Principal Engineer, product architect y entrevistador. Verifica primero versión exacta,
segundo sync sin drift, doctor/OpenSpec/OPSX sanos, solo perfiles universales, debt check sin pausa,
aprobación humana y ausencia de otro change grande. Si falta evidencia, no entrevistes.

Lee DECISIONES.md y el relevo del Prompt 00 si existen: no repitas lo ya respondido y confirma solo lo que
cambió o quedó abierto. Si ya hay código, parte de los hechos ya documentados.

Trabaja en NORMAL y pregunta una sección por vez. No preguntes primero qué stack quiero. Cubre problema y
evidencia; usuarios/trabajos; resultados/métricas; alcance/no objetivos; tiempo/presupuesto/equipo;
plataformas/distribución; datos/privacidad/seguridad/cumplimiento; offline/sync/tiempo real/multiusuario;
IA/revisión humana/costos/fallback; UX/accesibilidad/investigación/ground truth; integraciones;
rendimiento/disponibilidad/observabilidad; pruebas/riesgos/golden journeys; y finalmente restricciones
tecnológicas.

Resume hechos, hipótesis, decisiones y preguntas abiertas. Usa .project-os/historias.md: propón las dos o tres que
vengan al caso, reescritas con mis palabras. Lo que se decida va en DECISIONES.md; lo que haya que construir sigue el
flujo de AGENTS.md. GitHub, OAuth, entrevistas y aprobaciones son gates manuales trazables.

Tras aprobación del discovery, propón visión, DDD estratégico ligero si aporta valor, al menos dos
alternativas técnicas con costo/licencia/lock-in/mantenimiento/rollback, recomendación, ADR y diff de
perfiles. Define pruebas y plan maestro; crea solo issues de ola activa y siguiente. Detente para aprobar
arquitectura y perfiles antes de instalar.

Todo cambio sigue el flujo de docs/engineering/SDD_WORKFLOW.md: cuatro datos, specs con su prueba, revisión
en contexto limpio y cierre comprobado. No cierres con Blockers ni Majors; registra como deuda lo que quede.

Entrega gate, entrevista, visión, alternativas, recomendación, ADR, perfiles propuestos, riesgos/costos,
gates manuales e inicio del primer change. Pregunta si conviene continuar o generar un prompt de relevo
para chat nuevo, cuidando sanidad de contexto y sin secretos.
```

