import { readFile } from 'node:fs/promises';

import { normalizeLf, sha256 } from './hash.mjs';
import { buildOpsxAdaptPlan, runOpsxAdapt, undoOpsxAdapt } from './opsx-adapt.mjs';
import { findIrreversible, loadOpsxContract, OPSX_CONTRACT_PATH } from './opsx-check.mjs';
import { resolveInside } from './paths.mjs';
import { resolveLocalToolchain } from '../blueprint/core/project-constructor/toolchain.mjs';

// Cómo dejó cada archivo alguna versión publicada en npm. Con ese contenido nadie lo editó y se puede renovar.
const PUBLISHED = {
  '.project-constructor/openspec.mjs': [
    'b39d6b11f481d091c2236e11e8cc9a829f31dc87ae8f64d3f691a6154f18f090', // 0.2.0
    'c67d400a808fbe897c2bd796d1531b5d37506ecefcdf0d7fd9be3e73764641d0', // 0.3.0 y 0.4.0
    'feba384c31dc0929a8e076eed3528dadd88196f56899fd38f24c5c7e45dcd7f6', // 0.5.0 y 1.0.0
  ],
  '.project-constructor/toolchain.mjs': ['2066b7cd75562f0df430d9ff30d10a6531fd51b926368d9b639a604ca7e4c9bd'], // 0.5.0 y 1.0.0
  [OPSX_CONTRACT_PATH]: [
    '8c7b20641c8c02360b0c2ee7a3dfee886379fe84fa0769ab4670edc3fef0bfd7', // 0.1.x
    '4ba61920e71d959a904eb95e78f999e8207b71a23ee25dc52a88c45709c9e42c', // 0.2.0 a 1.0.0
  ],
  '.project-os/path-rules.json': ['3f9dda95c8e2c11c3caed505b8c341deb0ea9470a0d5d51a2a9d1a9c20b61467'], // 0.1.x a 1.0.0
  'README.md': ['fae4392af937f1e6d44932a8dc466b7a6a7431cc2cedaad87db0744a6914eca4', '134da2ce2ede59e1db25208668197d15ad78dd79fdcc56f978f2c85a683c01b7'], // 0.1.x; 0.2.0 a 1.0.0
  'openspec/config.yaml': ['8d61b2b0455258aab84e83bca59a73aec7dd359c2ab7803ce264611ea8ff9a26'], // 0.1.x a 1.0.0
};
const RETIRED = /npm exec --yes=false -- openspec|TLDR\.md|brownfield-baseline\.md|readiness\.json|readiness metadata|Do not propose before `npm run sdd:ready:propose -- --issue <number>`/g;
// La ruta real: `npx project-os` busca ese nombre en npm si PEOS no está en la raíz, y ese nombre no es nuestro.
const installedAt = (targetRoot) => {
  let [isolated, relative] = [];
  try { ({ isolated, relative } = resolveLocalToolchain(targetRoot)); } catch { /* Con la configuración rota vale la ruta de siempre. */ }
  return `${isolated ? `${relative}/` : ''}node_modules/create-project-engineering-os`;
};
const adaptCommand = (targetRoot) => `\`node "${installedAt(targetRoot)}/bin/project-os.mjs" opsx-adapt --target .\``;
export const OPSX_PENDING = 'Los comandos de OpenSpec de tus agentes siguen como antes:';

export const isSuperseded = (target, content) => (
  PUBLISHED[target]?.includes(sha256(Buffer.from(normalizeLf(content.toString('utf8'))))) ?? false);

/** Las semillas intactas, para renovarlas, y qué quitar de las que el proyecto editó. */
export async function reviewSupersededSeeds(entries, targetRoot) {
  const intact = [];
  const notices = [];
  for (const target of Object.keys(PUBLISHED)) {
    const entry = entries.find((item) => item.target === target && item.owner === 'project');
    const raw = await readFile(resolveInside(targetRoot, target)).catch(() => null);
    if (!entry || raw === null) continue;
    const text = normalizeLf(raw.toString('utf8'));
    if (isSuperseded(target, raw)) {
      intact.push({ content: entry.content, raw, target });
      continue;
    }
    const lines = text.split('\n').flatMap((line, index) => {
      const names = [...new Set(line.match(RETIRED))];
      return names.length > 0 ? `línea ${index + 1} (${names.join(', ')})` : [];
    });
    if (lines.length > 0) {
      notices.push(`${target} tiene cambios tuyos y no lo toqué, pero aún usa partes retiradas: ${lines.join('; ')}. Déjalas `
        + `como en la versión actual, que está en ${installedAt(targetRoot)}/blueprint/${entry.source}.`
        + `${target === OPSX_CONTRACT_PATH ? ` Después ejecuta ${adaptCommand(targetRoot)}.` : ''}`);
    }
  }
  return { intact, notices };
}

export const readOpsxContract = (targetRoot) => readFile(resolveInside(targetRoot, OPSX_CONTRACT_PATH), 'utf8').catch(() => null);

/** Pone al día los bloques de OpenSpec si su contrato cambió. Si no puede, dice qué falta en vez de fallar. */
export async function followOpsxContract(before, targetRoot, toolsRoot = targetRoot) {
  const after = await readOpsxContract(targetRoot);
  if (before === null || after === null || before === after) return { init: false, notices: [], operations: [] };
  try {
    const { notices, plan } = await runOpsxAdapt({ targetRoot, toolsRoot });
    return { init: false, notices, operations: plan.operations };
  } catch (error) {
    return {
      // Desde 0.1.x faltan archivos que solo crea OpenSpec, esté instalado o no.
      init: await loadOpsxContract(targetRoot).then((contract) => buildOpsxAdaptPlan(targetRoot, contract))
        .then(() => false, ({ code }) => code === 'OPSX_GENERATED_FILES_MISSING'),
      notices: [`${OPSX_PENDING} ${error.message} ${error.remediation ?? ''} Después ejecuta ${adaptCommand(targetRoot)}.`],
      operations: [],
    };
  }
}

/** Al deshacer una operación que renovó el contrato, los archivos de OpenSpec vuelven de las copias de su adaptación. */
export async function restoreOpsxFiles(targetRoot, { id, operations }) {
  if (!operations.some(({ beforeHash, target }) => target === OPSX_CONTRACT_PATH && beforeHash !== null)) return [];
  const undone = await undoOpsxAdapt(targetRoot, id);
  const left = undone?.left ?? await findIrreversible(targetRoot);
  if (left.length === 0) return [];
  // Adaptar de nuevo cambiaría lo que acaba de volver: solo se hace si no volvió nada.
  const { notices } = undone?.returned ? { notices: [] } : await followOpsxContract('', targetRoot);
  return [...notices, `pueden no estar como antes estos archivos de OpenSpec, porque cambiaron después de esa operación o ya no está su copia: ${
    left.join(', ')}. Se conserva lo que escribiste. Compáralos con Git y, al terminar, ejecuta ${adaptCommand(targetRoot)}.`];
}
