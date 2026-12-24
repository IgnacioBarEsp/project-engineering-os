// Único lugar que define el rango. El motivo de cada mínimo está en docs/COMPATIBILITY.md, y
// test/runtime-support.test.mjs compara con este módulo los archivos que no pueden importarlo.
const NODE_FLOORS = ['22.22.0', '24.18.0', '26.13.0'];
const RECOMMENDED_FLOOR = '24.18.0';

export const SUPPORTED_NODE_RANGE = NODE_FLOORS.map((floor) => `^${floor}`).join(' || ');

const CHOICES = new Intl.ListFormat('es', { type: 'disjunction' }).format(
  NODE_FLOORS.map((floor) => `Node ${floor}+${floor === RECOMMENDED_FLOOR ? ' (recomendado)' : ''}`),
);
const STABLE_NODE_VERSION = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function isSupportedNode(actual) {
  const match = String(actual).match(STABLE_NODE_VERSION);
  if (!match) return false;
  const [major, minor, patch] = match.slice(1, 4).map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) return false;
  return NODE_FLOORS.some((floor) => {
    const [floorMajor, floorMinor, floorPatch] = floor.split('.').map(Number);
    return major === floorMajor
      && (minor > floorMinor || (minor === floorMinor && patch >= floorPatch));
  });
}

export function supportedNodeRemediation() {
  return `Active ${CHOICES}, sin salir de esa línea, y vuelva a ejecutar.`;
}

export function unsupportedNodeCause(version) {
  return `Node ${version} no cumple ${SUPPORTED_NODE_RANGE}. Node 20 llegó a fin de vida el 2026-04-30; use ${CHOICES}.`;
}
