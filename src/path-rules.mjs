import { ConstructorError } from './errors.mjs';
import { sha256 } from './hash.mjs';

export const PATH_RULE_SURFACES = Object.freeze([
  { id: 'claude-code', directory: '.claude/rules', extension: '.md', field: 'paths' },
  { id: 'cursor', directory: '.cursor/rules', extension: '.mdc', field: 'globs' },
  { id: 'github-copilot', directory: '.github/instructions', extension: '.instructions.md', field: 'applyTo' },
]);

const PATH_RULE_ENTRY = Object.freeze({
  managedSection: null, mode: 'text', owner: 'constructor', profileMode: 'any', profiles: [], required: true,
});

export function validatePathRule(rule) {
  const validId = typeof rule.id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(rule.id);
  const validGlobs = rule.globs.length > 0 && rule.globs.every((glob) => (
    /^[a-zA-Z0-9_.*?/-]+$/.test(glob)
    && !glob.startsWith('/')
    && !glob.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')
  ));
  if (!validId || !validGlobs || rule.instructions.length === 0) {
    throw new ConstructorError('PROJECT_OS_PATH_RULE_INVALID', 'La regla requiere id portable, globs relativos compatibles e instrucciones.', {
      remediation: 'Use id en minúsculas, letras/números/guiones; patrones separados con /, *, ** o ?. No use rutas absolutas, .., comas, llaves ni controles.',
    });
  }
}

export function pathRuleTarget(surface, rule) {
  return `${surface.directory}/project-os-${rule.id}${surface.extension}`;
}

// Destino que declara la matriz: una regla por archivo, así que no hay una ruta única que nombrar.
export const PATH_RULE_PATTERNS = Object.freeze(PATH_RULE_SURFACES.map((surface) => pathRuleTarget(surface, { id: '*' })));

export function pathRuleEntries(rules) {
  return PATH_RULE_SURFACES.flatMap((surface) => (
    rules.map((rule) => {
      const selector = surface.field === 'paths' ? JSON.stringify(rule.globs) : JSON.stringify(rule.globs.join(','));
      const text = ['---', `${surface.field}: ${selector}`,
        ...(surface.id === 'cursor' ? [`description: ${JSON.stringify(`Project OS: ${rule.id}`)}`, 'alwaysApply: false'] : []),
        '---', '', `# Project OS: ${rule.id}`, '',
        'Generated from `.project-os/path-rules.json`; edit the canonical source.', '',
        ...rule.instructions.map((instruction) => `- ${instruction}`), '',
      ].join('\n');
      const content = Buffer.from(text);
      return { ...PATH_RULE_ENTRY, id: `path-rule-${surface.id}-${rule.id}`, target: pathRuleTarget(surface, rule),
        source: '.project-os/path-rules.json', content, sourceHash: sha256(content) };
    })
  ));
}
