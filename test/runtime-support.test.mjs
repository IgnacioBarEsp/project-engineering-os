import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { exactPackageEntry } from '../src/blueprint.mjs';
import { assertSupportedNode } from '../src/cli.mjs';
import { doctorInternals } from '../src/doctor.mjs';
import {
  isSupportedNode,
  SUPPORTED_NODE_RANGE,
} from '../src/runtime-support.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async (file) => (await readFile(path.join(root, file), 'utf8')).replaceAll('\r\n', '\n');
const readJson = async (file) => JSON.parse(await read(file));

test('the shared engine range accepts only the supported Node 22, 24 and 26 LTS floors', () => {
  assert.equal(SUPPORTED_NODE_RANGE, '^22.22.0 || ^24.18.0 || ^26.13.0');
  for (const version of [
    'v22.22.0', '22.22.1', '22.23.0', '24.18.0', 'v24.19.1', '24.18.0+vendor.1', '26.13.0', 'v26.15.1',
  ]) {
    assert.equal(isSupportedNode(version), true, version);
    assert.equal(doctorInternals.isSupportedNode(version), true, version);
    assert.doesNotThrow(() => assertSupportedNode(version), version);
  }
});

test('the CLI and doctor reject EOL, below-floor, non-LTS and malformed Node versions', () => {
  for (const version of [
    '20.20.0',
    '21.9.0',
    '22.21.9',
    '23.0.0',
    '24.17.99',
    '25.0.0',
    '26.0.0',
    '26.12.1',
    '26.13.0-rc.1',
    '27.0.0',
    '27.0.0-alpha.0.5.0',
    '24.18.0-rc.1',
    '24.18garbage',
    '224.18.0',
  ]) {
    assert.equal(isSupportedNode(version), false, version);
    assert.equal(doctorInternals.isSupportedNode(version), false, version);
    assert.throws(
      () => assertSupportedNode(version),
      (error) => error.code === 'NODE_VERSION_UNSUPPORTED'
        && error.message.includes(SUPPORTED_NODE_RANGE)
        && error.message.includes('2026-04-30')
        && error.message.includes('Node 24.18.0+ (recomendado)')
        && error.remediation.includes('Node 22.22.0')
        && error.remediation.includes('Node 24.18.0')
        && error.remediation.includes('Node 26.13.0'),
      version,
    );
  }
});

test('manifests, lockfiles and seeded metadata declare the enforced range', async () => {
  const name = 'create-project-engineering-os';
  const seedLock = await readJson('blueprint/core/package-lock.json');
  assert.deepEqual({
    'package.json': (await readJson('package.json')).engines.node,
    'package-lock.json': (await readJson('package-lock.json')).packages[''].engines.node,
    'blueprint/core/package.json': (await readJson('blueprint/core/package.json')).engines.node,
    'blueprint/core/package-lock.json': seedLock.packages[''].engines.node,
    'blueprint/core/package-lock.json (core)': seedLock.packages[`node_modules/${name}`].engines.node,
    'blueprint/core/project-os/openspec-lock.json': (await readJson('blueprint/core/project-os/openspec-lock.json')).nodeEngine,
    'src/blueprint.mjs': exactPackageEntry().engines.node,
  }, {
    'package.json': SUPPORTED_NODE_RANGE,
    'package-lock.json': SUPPORTED_NODE_RANGE,
    'blueprint/core/package.json': SUPPORTED_NODE_RANGE,
    'blueprint/core/package-lock.json': SUPPORTED_NODE_RANGE,
    'blueprint/core/package-lock.json (core)': SUPPORTED_NODE_RANGE,
    'blueprint/core/project-os/openspec-lock.json': SUPPORTED_NODE_RANGE,
    'src/blueprint.mjs': SUPPORTED_NODE_RANGE,
  });
});

// ADRs, the changelog and archived changes keep the range that was true when they were written. Tests
// assert ranges on purpose, and apps/ has its own runtime.
const HISTORICAL = /^(?:apps\/|docs\/adr\/|openspec\/|test\/|CHANGELOG\.md$)/;

test('no tracked or new file states another range', async () => {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  const stated = [];
  for (const file of listed.split('\n').filter((name) => name && !HISTORICAL.test(name) && existsSync(path.join(root, name)))) {
    for (const [range] of (await read(file)).matchAll(/\^22\.\d+\.\d+(?: \|\| [\^~>=]*\d+(?:\.\d+)*)*/g)) {
      stated.push(file);
      assert.equal(range, SUPPORTED_NODE_RANGE, file);
    }
  }
  assert.ok(stated.includes('docs/COMPATIBILITY.md') && stated.includes('README.md'), 'the guides state the range');
  assert.equal(isSupportedNode((await read('.nvmrc')).trim()), true, '.nvmrc');
});

test('core CI runs every line on three systems and the seeded workflow runs the recommended one', async () => {
  const [oldest, recommended, newest] = SUPPORTED_NODE_RANGE.split(' || ')
    .map((line, index) => (index === 0 ? line.slice(1) : `${line.slice(1).split('.')[0]}.x`));
  const expected = {
    '.github/workflows/ci.yml': [
      `        os: \${{ fromJSON(github.event_name == 'pull_request' && '["ubuntu-latest"]' || '["ubuntu-latest", "macos-latest"]') }}`,
      `        node: ["${oldest}", "${recommended}", "${newest}"]`, '        include:',
      ...[oldest, recommended, newest].flatMap((node) => ['1/2', '2/2'].map((part) => `          - { os: windows-latest, node: "${node}", part: "${part}" }`)),
      '    steps:', '',
    ],
    'blueprint/core/github/workflows/project-constructor.yml': [
      '        os: [ubuntu-latest, windows-latest, macos-latest]', `        node: ["${recommended}"]`, '        include:',
      ...[oldest, newest].flatMap((node) => ['          - os: ubuntu-latest', `            node: "${node}"`]), '    env:', '',
    ],
  };
  for (const [workflow, lines] of Object.entries(expected)) {
    assert.ok((await read(workflow)).includes(lines.join('\n')), `${workflow} must run:\n${lines.join('\n')}`);
  }
  const all = `${oldest}, ${recommended}, ${newest}`;
  const documented = {
    'docs/COMPATIBILITY.md': ['Ubuntu', 'Windows', 'macOS'].map((system) => `| ${system} | ${all} |`),
    'blueprint/core/docs/engineering/COMPATIBILITY_MATRIX.md': [
      `| Ubuntu | Node ${oldest}, ${recommended} and ${newest} |`, `| Windows | Node ${recommended} |`, `| macOS | Node ${recommended} |`,
    ],
  };
  for (const [guide, rows] of Object.entries(documented)) {
    const text = await read(guide);
    for (const row of rows) assert.ok(text.includes(row), `${guide} must state: ${row}`);
  }
});
