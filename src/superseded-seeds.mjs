import { readFile } from 'node:fs/promises';

import { normalizeLf, sha256 } from './hash.mjs';
import { runOpsxAdapt } from './opsx-adapt.mjs';
import { OPSX_CONTRACT_PATH } from './opsx-check.mjs';
import { resolveInside } from './paths.mjs';

// Son del proyecto y sync no los toca, pero 1.0.0 los sembró pidiendo archivos que el cierre ya no usa.
// El hash es el del archivo tal como lo dejó 1.0.0.
const SEEDS_1_0_0 = {
  [OPSX_CONTRACT_PATH]: '4ba61920e71d959a904eb95e78f999e8207b71a23ee25dc52a88c45709c9e42c',
  'openspec/config.yaml': '8d61b2b0455258aab84e83bca59a73aec7dd359c2ab7803ce264611ea8ff9a26',
};
const RETIRED = /TLDR\.md|brownfield-baseline\.md|readiness\.json|readiness metadata|Do not propose before `npm run sdd:ready:propose -- --issue <number>`/g;
const ADAPT = '«npx project-os opsx-adapt --target .»';
export const OPSX_PENDING = 'Los comandos de OpenSpec de tus agentes siguen como antes:';

/** Las semillas intactas, para renovarlas, y qué quitar de las que el proyecto editó. */
export async function reviewSupersededSeeds(entries, targetRoot) {
  const intact = [];
  const notices = [];
  for (const [target, hash] of Object.entries(SEEDS_1_0_0)) {
    const entry = entries.find((item) => item.target === target);
    const raw = await readFile(resolveInside(targetRoot, target)).catch(() => null);
    if (!entry || raw === null) continue;
    const text = normalizeLf(raw.toString('utf8'));
    if (sha256(Buffer.from(text)) === hash) {
      intact.push({ content: entry.content, raw, target });
      continue;
    }
    const lines = text.split('\n').flatMap((line, index) => {
      const names = [...new Set(line.match(RETIRED))];
      return names.length > 0 ? `línea ${index + 1} (${names.join(', ')})` : [];
    });
    if (lines.length > 0) {
      notices.push(`${target} tiene cambios tuyos y no lo toqué, pero aún pide papeleo retirado: ${lines.join('; ')}. Quítalo; `
        + `la versión actual está en node_modules/create-project-engineering-os/blueprint/${entry.source}.`
        + `${target === OPSX_CONTRACT_PATH ? ` Después ejecuta ${ADAPT}.` : ''}`);
    }
  }
  return { intact, notices };
}

export const readOpsxContract = (targetRoot) => readFile(resolveInside(targetRoot, OPSX_CONTRACT_PATH), 'utf8').catch(() => null);

/** Pone al día los bloques de OpenSpec si su contrato cambió. Si no puede, dice qué falta en vez de fallar. */
export async function followOpsxContract(before, targetRoot) {
  const after = await readOpsxContract(targetRoot);
  if (before === null || after === null || before === after) return { notices: [], operations: [] };
  try {
    const { notices, plan } = await runOpsxAdapt({ targetRoot });
    return { notices, operations: plan.operations };
  } catch (error) {
    return {
      notices: [`${OPSX_PENDING} ${error.message} ${error.remediation ?? ''} Después ejecuta ${ADAPT}.`],
      operations: [],
    };
  }
}
