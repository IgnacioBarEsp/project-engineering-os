// Lo que sembró alguna versión publicada y esta ya no trae, o no siempre. Al retirar un archivo del manifiesto, agrégalo aquí:
// `state.json` puede haber llegado con el repositorio, así que su palabra no basta para borrar.
export const RETIRED_TARGETS = new Set(`
  .agents/skills/project-os/SKILL.md .claude/skills/project-os/SKILL.md
  .claude/rules/project-os.md .codex/skills/project-os/SKILL.md .cursor/rules/project-os.mdc .opencode/project-os.md
  .opencode/skills/project-os/SKILL.md OPENCODE.md
  .github/instructions/project-os.instructions.md .github/workflows/project-constructor.yml .github/PULL_REQUEST_TEMPLATE.md
  .github/ISSUE_TEMPLATE/config.yml .github/ISSUE_TEMPLATE/discovery.yml .github/ISSUE_TEMPLATE/epic.yml
  .project-constructor/generated/harness-capabilities.json .project-constructor/manifest.json
  .project-constructor/schema/config.schema.json .project-constructor/schema/doctor-result.schema.json
  .project-constructor/schema/harness-capabilities.schema.json .project-constructor/schema/manifest.schema.json
  .project-constructor/schema/pre-propose-readiness.schema.json .project-constructor/schema/profiles.schema.json
  .project-constructor/schema/readiness-policy.schema.json .project-constructor/schema/readiness.schema.json
  .project-constructor/schema/state.schema.json .project-constructor/schema/transaction.schema.json
  .project-os/debt/schema/assessment.schema.json .project-os/debt/schema/config.schema.json .project-os/debt/schema/registry.schema.json
  docs/engineering/COMPATIBILITY_MATRIX.md docs/engineering/CONTEXT_ENGINEERING.md docs/engineering/EVIDENCE_PROFILES.md
  docs/engineering/GUIA_MANUAL_USUARIO.md docs/engineering/MANAGED_FILES_NOTICE.md docs/engineering/PROMPT_ROUTER_INICIO.md
  docs/engineering/READINESS_GATES.md docs/engineering/README.md docs/engineering/ROLLBACK.md docs/engineering/RUNBOOK_BOOTSTRAP.md
  docs/engineering/SOURCES_OF_TRUTH.md docs/engineering/TOOLS_POLICY.md
  docs/engineering/templates/pre-propose-readiness.example.json docs/engineering/templates/readiness.example.json
`.trim().split(/\s+/));
