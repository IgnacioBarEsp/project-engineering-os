import { closeSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './hash.mjs';

const steps = ['Fuentes', 'Intención', 'Alcance', 'Prototipo', 'Datos y funciones'];
const marker = '<!-- peos-intake:v1 -->';

export function scopeDigest(text) {
  return sha256(text.replaceAll('\r\n', '\n').trimEnd());
}

function document(root, name) {
  const file = join(root, name);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return '';
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 256 * 1024) throw new Error('Invalid intake file');
  return readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
}

function agreed(root) {
  const record = document(root, 'DECISIONES.md').split('\n').findLast(line => line.includes('| Alcance |'));
  const match = record?.match(/^- (\d{4}-\d{2}-\d{2}) \| Alcance \| (v\d+) \| (aprobado|omitido) \| (.+)$/);
  if (!match) return false;
  const [, date, version, state, evidence] = match;
  if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return false;
  const scope = document(root, 'ALCANCE.md');
  if (state === 'omitido') return Boolean(evidence.trim()) && !scope.trim();
  const sections = scope.split(/^## /m);
  const includes = sections.filter(s => s.startsWith('Entra\n'));
  const rows = includes[0]?.split('\n').slice(1).filter(line => line.trim()) ?? [];
  return sections[0].split('\n')[0] === '# Alcance ' + version && includes.length === 1
    && rows.length > 0 && rows.every(line => /^- \[(dicho|decidido por el agente)\] \S/.test(line))
    && !/supuesto/i.test(includes[0]) && evidence === scopeDigest(scope);
}

// Report only known step names. Never put the contents of the agreement in agent startup text.
export function intake(root) {
  const off = { next: '', blocked: false };
  try {
    const file = join(root, 'ARRANQUE.md');
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1) return off;
    const prefix = Buffer.alloc(512);
    const fd = openSync(file, 'r');
    try {
      const count = readSync(fd, prefix);
      if (!prefix.toString('utf8', 0, count).includes(marker)) return off;
    } finally { closeSync(fd); }
    const text = document(root, 'ARRANQUE.md');
    const lines = text.split('\n');
    const pending = steps.filter(step => !lines.includes('- [x] ' + step)
      || lines.includes('- [ ] ' + step) || (step === 'Alcance' && !agreed(root)));
    return {
      next: pending.length ? 'Arranque · ' + pending.slice(0, 2).join(' → ') : '',
      blocked: pending.some(step => steps.indexOf(step) <= 2),
    };
  } catch {
    return { next: 'Arranque · revisa los archivos de inicio', blocked: true };
  }
}
