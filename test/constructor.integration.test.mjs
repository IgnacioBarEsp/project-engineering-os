import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import Ajv2020 from "ajv/dist/2020.js";
import {
  access,
  cp,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after, before } from "node:test";

import { CONSTRUCTOR_VERSION, PACKAGE_NAME } from "../src/constants.mjs";
import { SUPPORTED_NODE_RANGE } from "../src/runtime-support.mjs";
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceCli = path.join(packageRoot, "bin", "project-os.mjs");
const stateRelative = path.join(".project-constructor", "state.json");
const schemaRoot = path.join(packageRoot, "blueprint", "schema");
const formerRules = path.join(packageRoot, "test", "fixtures", "seeds-1.0.0", "path-rules.json");

let suiteRoot;
let baselineRoot;
let baselineBootstrap;

test('path rule retirement respects modifications and rollback restores owned files', async () => {
  const target = await cloneBaseline('path-rule-lifecycle');
  const canonicalFile = path.join(target, '.project-os/path-rules.json');
  const original = await readFile(formerRules, 'utf8');
  const canonical = JSON.parse(original);
  canonical.rules.push({ id: 'research', globs: ['docs/**/*'], instructions: ['Cite the exact reference.'] });
  await writeFile(canonicalFile, JSON.stringify(canonical));
  assertSuccessfulConstructor(await runInstalled(target, 'sync'), 'add scoped rule');
  for (const file of ['.claude/rules/project-os-research.md', '.cursor/rules/project-os-research.mdc', '.github/instructions/project-os-research.instructions.md']) {
    assert.ok((await readFile(path.join(target, file), 'utf8')).includes('Cite the exact reference.'));
  }
  canonical.rules = canonical.rules.filter((rule) => rule.id !== 'tests');
  const paths = ['.claude/rules/project-os-tests.md', '.cursor/rules/project-os-tests.mdc', '.github/instructions/project-os-tests.instructions.md'];
  const prior = await Promise.all(paths.map((file) => readFile(path.join(target, file), 'utf8')));
  await writeFile(canonicalFile, `${JSON.stringify(canonical)}\n`);
  const response = await runInstalled(target, 'sync');
  assertSuccessfulConstructor(response, 'retire rule');
  for (const file of paths) assert.equal(await exists(path.join(target, file)), false);
  assertSuccessfulConstructor(await runInstalled(target, 'sync', ['--check']), 'repeat unchanged rules');
  const transactionId = parseJson(response, 'retire rule').transaction.transactionId;
  assertSuccessfulConstructor(await runInstalled(target, 'rollback', ['--transaction', transactionId]), 'restore rule');
  for (let i = 0; i < paths.length; i++) assert.equal(await readFile(path.join(target, paths[i]), 'utf8'), prior[i]);
  await writeFile(path.join(target, paths[0]), `${prior[0]}Human addition.\n`);
  const before = await snapshot(target);
  const conflict = await runInstalled(target, 'sync', ['--check']);
  assert.notEqual(conflict.exitCode, 0);
  assert.ok(parseJson(conflict, 'modified retirement').plan.operations.some((item) => item.target === paths[0] && item.operation === 'conflict'));
  assert.deepEqual(await snapshot(target), before);
});

test('unsafe path selectors and dynamic-name collisions fail before writes', async () => {
  const target = await cloneBaseline('path-rule-invalid');
  const canonicalFile = path.join(target, '.project-os/path-rules.json');
  const original = JSON.parse(await readFile(formerRules, 'utf8'));
  for (const patch of [{ id: '../escape' }, { id: 'DOCUMENTATION' }, { globs: ['../**/*'] }, { globs: ['**/*,secrets/*'] }, { globs: ['**/*\nalwaysApply: true'] }, { globs: [] }]) {
    const candidate = structuredClone(original);
    Object.assign(candidate.rules[0], patch);
    await writeFile(canonicalFile, JSON.stringify(candidate));
    const before = await snapshot(target);
    const response = await runInstalled(target, 'sync', ['--check']);
    assert.notEqual(response.exitCode, 0);
    assert.equal(parseJson(response, 'invalid path rule').code, 'PROJECT_OS_PATH_RULE_INVALID');
    assert.deepEqual(await snapshot(target), before);
  }
  original.rules.push({ id: 'new-rule', globs: ['docs/**/*'], instructions: ['Keep a current source.'] });
  await writeFile(canonicalFile, JSON.stringify(original));
  const collisionFile = path.join(target, '.claude/rules/project-os-new-rule.md');
  await mkdir(path.dirname(collisionFile), { recursive: true });
  await writeFile(collisionFile, 'User-owned file.\n');
  const before = await snapshot(target);
  const response = await runInstalled(target, 'sync', ['--check']);
  assert.notEqual(response.exitCode, 0);
  assert.equal(await readFile(collisionFile, 'utf8'), 'User-owned file.\n');
  assert.deepEqual(await snapshot(target), before);
});

function hash(content) {
  return createHash("sha256").update(content).digest("hex");
}

function run(command, args, { cwd, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Timeout: ${path.basename(command)} ${args.join(" ")}`));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, stderr, stdout });
    });
  });
}

function parseJson(response, label) {
  const raw = response.stdout.trim() || response.stderr.trim();
  assert.notEqual(raw, "", `${label} no produjo salida JSON`);
  try {
    return JSON.parse(raw);
  } catch (error) {
    assert.fail(`${label} no produjo JSON válido: ${error.message}\n${raw}`);
  }
}

function assertSuccessfulConstructor(response, label) {
  assert.equal(response.exitCode, 0, `${label}: ${response.stderr || response.stdout}`);
  assert.equal(response.stderr, "", `${label} escribió stderr inesperado`);
}

async function exists(absolute) {
  try {
    await access(absolute);
    return true;
  } catch {
    return false;
  }
}

async function readJson(absolute) {
  return JSON.parse(await readFile(absolute, "utf8"));
}

async function assertConformsToSchema(schemaName, value, label) {
  const schema = await readJson(path.join(schemaRoot, schemaName));
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);
  assert.equal(
    validate(value),
    true,
    `${label}: ${ajv.errorsText(validate.errors, { separator: "; " })}`,
  );
}

async function initializeEmptyRepository(root) {
  await mkdir(root, { recursive: true });
  const response = await run("git", ["init", "--quiet"], { cwd: root });
  assert.equal(response.exitCode, 0, response.stderr);
}

async function makeEmptyRepository(name) {
  const root = path.join(suiteRoot, name);
  await initializeEmptyRepository(root);
  return root;
}

async function cloneBaseline(name) {
  const root = path.join(suiteRoot, name);
  await cp(baselineRoot, root, { recursive: true });
  return root;
}

async function runConstructor(cli, command, target, extra = []) {
  return run(
    process.execPath,
    [cli, command, "--target", target, ...extra, "--json"],
    { cwd: target },
  );
}

async function runInstalled(target, command, extra = []) {
  return runConstructor(sourceCli, command, target, extra);
}

function shellQuote(value) {
  return process.platform === "win32"
    ? `"${value}"`
    : `'${value.replaceAll("'", "'\\''")}'`;
}

async function configureProjectOsCheckScripts(target, cli) {
  const packagePath = path.join(target, "package.json");
  const consumerPackage = await readJson(packagePath);
  const invoke = (...args) => ["node", shellQuote(cli), ...args].join(" ");
  consumerPackage.scripts["project-os:sync:check"] = invoke(
    "sync", "--target", ".", "--check",
  );
  consumerPackage.scripts["project-os:opsx:check"] = invoke(
    "opsx-check", "--target", ".",
  );
  consumerPackage.scripts["debt:check"] = invoke(
    "debt", "check", "--root", ".",
  );
  consumerPackage.scripts["project-os:check"] =
    "npm run project-os:sync:check && npm run project-os:opsx:check && npm run debt:check";
  await writeFile(packagePath, `${JSON.stringify(consumerPackage, null, 2)}\n`);
}

async function runProjectOsCheck(target) {
  const npmCliCandidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(path.dirname(path.dirname(process.execPath)), "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ].filter(Boolean);
  let npmCli;
  for (const candidate of npmCliCandidates) {
    if (await exists(candidate)) {
      npmCli = candidate;
      break;
    }
  }
  assert.ok(npmCli, "npm-cli.js debe estar disponible para probar npm run");
  return run(process.execPath, [npmCli, "run", "project-os:check", "--silent"], {
    cwd: target,
  });
}

async function snapshot(root, relative = "") {
  const current = path.join(root, relative);
  const entries = await readdir(current, { withFileTypes: true });
  const output = {};
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (relative === "" && entry.name === ".git") {
      continue;
    }
    const child = path.join(relative, entry.name);
    const normalized = child.split(path.sep).join("/");
    if (normalized.startsWith(".project-constructor/transactions/")) {
      continue;
    }
    if (entry.isDirectory()) {
      Object.assign(output, await snapshot(root, child));
    } else if (entry.isFile()) {
      output[normalized] = hash(await readFile(path.join(root, child)));
    }
  }
  return output;
}

async function exactSnapshot(root, relative = "") {
  const current = path.join(root, relative);
  const entries = await readdir(current, { withFileTypes: true });
  const output = {};
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (relative === "" && entry.name === ".git") {
      continue;
    }
    const child = path.join(relative, entry.name);
    const normalized = child.split(path.sep).join("/");
    if (entry.isDirectory()) {
      Object.assign(output, await exactSnapshot(root, child));
    } else if (entry.isFile()) {
      output[normalized] = hash(await readFile(path.join(root, child)));
    }
  }
  return output;
}

async function convergedModel(root) {
  const files = await snapshot(root);
  delete files[".project-constructor/state.json"];
  const state = JSON.parse(await readFile(path.join(root, stateRelative), "utf8"));
  delete state.lastTransaction;
  return { files, state };
}

async function append(root, relative, content) {
  const absolute = path.join(root, relative);
  const current = await readFile(absolute, "utf8");
  await writeFile(absolute, `${current}${content}`);
}

async function writeRelative(root, relative, content) {
  const absolute = path.join(root, ...relative.split("/"));
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, content);
}

async function prepareOpsxFixture(name) {
  const target = await cloneBaseline(name);
  const contract = JSON.parse(await readFile(
    path.join(target, ".project-os", "openspec-ownership.json"),
    "utf8",
  ));
  assert.equal(contract.managedBlocks.length, 3);
  assert.equal(contract.managedBlocks.every((block) => block.targets.length === 5), true);
  const codexSkillByWorkflow = {
    apply: "openspec-apply-change",
    archive: "openspec-archive-change",
    explore: "openspec-explore",
    propose: "openspec-propose",
    sync: "openspec-sync-specs",
  };
  const generatedTargets = [
    "apply",
    "archive",
    "explore",
    "propose",
    "sync",
  ].flatMap((workflow) => [
    `.claude/commands/opsx/${workflow}.md`,
    `.codex/skills/${codexSkillByWorkflow[workflow]}/SKILL.md`,
    `.cursor/commands/opsx-${workflow}.md`,
    `.github/prompts/opsx-${workflow}.prompt.md`,
    `.opencode/commands/opsx-${workflow}.md`,
  ]);
  assert.equal(new Set(generatedTargets).size, 25);

  await writeRelative(
    target,
    "node_modules/@fission-ai/openspec/package.json",
    `${JSON.stringify({
      name: "@fission-ai/openspec",
      version: "1.6.0",
    }, null, 2)}\n`,
  );
  const localBin = process.platform === "win32"
    ? "node_modules/.bin/openspec.cmd"
    : "node_modules/.bin/openspec";
  await writeRelative(target, localBin, "local OpenSpec fixture\n");
  await writeRelative(target, "node_modules/@fission-ai/openspec/bin/openspec.js", "throw new Error('read-only checks must not execute this');\n");

  for (const relative of generatedTargets) {
    const workflow = Object.entries(codexSkillByWorkflow)
      .find(([, skill]) => relative.includes(skill))?.[0]
      ?? relative.match(/opsx[/-](apply|archive|explore|propose|sync)/)?.[1];
    await writeRelative(
      target,
      relative,
      [
        "---",
        `description: Official OpenSpec ${workflow} fixture`,
        "---",
        "",
        `# OpenSpec ${workflow}`,
        "",
        "Inspect with `openspec status` before continuing.",
        "",
      ].join("\n"),
    );
  }
  return { contract, generatedTargets, target };
}

async function targetHashes(root, targets) {
  return Object.fromEntries(await Promise.all(targets.map(async (relative) => [
    relative,
    hash(await readFile(path.join(root, ...relative.split("/")))),
  ])));
}

async function setInstalledRelease(target, version) {
  const packagePath = path.join(target, "package.json");
  const manifest = await readJson(packagePath);
  manifest.devDependencies["create-project-engineering-os"] = version;
  await writeFile(packagePath, `${JSON.stringify(manifest, null, 2)}\n`);

  const lockPath = path.join(target, "package-lock.json");
  const lock = await readJson(lockPath);
  lock.packages[""].devDependencies["create-project-engineering-os"] = version;
  lock.packages["node_modules/create-project-engineering-os"].version = version;
  lock.packages["node_modules/create-project-engineering-os"].resolved =
    `https://registry.npmjs.org/create-project-engineering-os/-/create-project-engineering-os-${version}.tgz`;
  await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

  const statePath = path.join(target, stateRelative);
  const state = await readJson(statePath);
  state.packageVersion = version;
  await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);
}

before(async () => {
  suiteRoot = await mkdtemp(path.join(tmpdir(), "project-constructor-integration-"));
  baselineRoot = path.join(suiteRoot, "baseline-empty-git");
  await initializeEmptyRepository(baselineRoot);
  const response = await runConstructor(sourceCli, "bootstrap", baselineRoot);
  baselineBootstrap = parseJson(response, "bootstrap inicial");
  assertSuccessfulConstructor(response, "bootstrap inicial");
}, { timeout: 120_000 });

after(async () => {
  if (suiteRoot) {
    await rm(suiteRoot, { force: true, recursive: true });
  }
});

test("bootstrap prepara un repositorio Git vacío sin copiar un runtime editable", async () => {
  assert.equal(baselineBootstrap.command, "bootstrap");
  assert.equal(baselineBootstrap.status, "APPLIED");
  assert.equal(baselineBootstrap.mutationPerformed, true);
  assert.ok(baselineBootstrap.transaction.transactionId);
  assert.equal(
    await exists(path.join(baselineRoot, ".project-constructor", "runtime")),
    false,
  );
  const consumerPackage = await readJson(path.join(baselineRoot, "package.json"));
  assert.equal(consumerPackage.devDependencies["create-project-engineering-os"], CONSTRUCTOR_VERSION);
  assert.equal(consumerPackage.engines.node, SUPPORTED_NODE_RANGE);
  const consumerLock = await readJson(path.join(baselineRoot, "package-lock.json"));
  assert.equal(consumerLock.packages[""].engines.node, consumerPackage.engines.node);
  const consumerWorkflow = await readFile(
    path.join(baselineRoot, ".github", "workflows", "project-os-gate.yml"),
    "utf8",
  );
  assert.match(consumerWorkflow, /node-version: 24\.x/);
  assert.doesNotMatch(consumerWorkflow, /20\.20\.0/);
  assert.equal(await exists(path.join(baselineRoot, "AGENTS.md")), true);
  assert.equal(await exists(path.join(baselineRoot, "openspec", "config.yaml")), true);
  assert.equal(baselineBootstrap.plan.externalOwnership.owner, "external-openspec");
  assert.equal(
    baselineBootstrap.plan.externalOwnership.generatedGlobs.includes(
      ".*/skills/openspec-*/SKILL.md",
    ),
    true,
  );
  assert.match(
    baselineBootstrap.plan.externalOwnership.commands.init,
    /^npm run openspec:init$/,
  );
  assert.equal(
    baselineBootstrap.plan.operations.some(
      (operation) => operation.owner === "external-openspec",
    ),
    false,
  );
});

test("sync --check distingue procedencia de deriva y reporta campos de estado", {
  timeout: 180_000,
}, async () => {
  const { target } = await prepareOpsxFixture("sync-provenance-mismatch");
  const adapted = await runInstalled(target, "opsx-adapt");
  assertSuccessfulConstructor(adapted, "preparación OPSX para project-os:check");
  const alternateOrigin = path.join(suiteRoot, "sync-alternate-package-origin");
  await mkdir(alternateOrigin, { recursive: true });
  for (const directory of ["bin", "blueprint", "schema", "src"]) {
    await cp(path.join(packageRoot, directory), path.join(alternateOrigin, directory), {
      recursive: true,
    });
  }
  for (const file of [
    "CHANGELOG.md",
    "LICENSE",
    "MANAGED_FILES_NOTICE.md",
    "README.md",
    "THIRD_PARTY_NOTICES.md",
    "package.json",
    "package-lock.json",
  ]) {
    await cp(path.join(packageRoot, file), path.join(alternateOrigin, file));
  }
  await symlink(
    path.join(packageRoot, "node_modules"),
    path.join(alternateOrigin, "node_modules"),
    "junction",
  );
  const alternateReadme = await readFile(path.join(alternateOrigin, "README.md"), "utf8");
  await writeFile(
    path.join(alternateOrigin, "README.md"),
    `${alternateReadme}\n<!-- alternate package-origin fixture -->\n`,
  );
  const alternateCli = path.join(alternateOrigin, "bin", "project-os.mjs");
  const originalStatePath = path.join(target, stateRelative);
  const originalState = await readJson(originalStatePath);
  const originalPackageHash = originalState.packageHash;
  const beforeProvenanceCheck = await exactSnapshot(target);

  const provenance = await runConstructor(alternateCli, "sync", target, ["--check"]);
  assertSuccessfulConstructor(provenance, "check de procedencia");
  const provenancePayload = parseJson(provenance, "check de procedencia");
  assert.equal(provenancePayload.status, "PROVENANCE_MISMATCH");
  assert.equal(provenancePayload.exitCode, 0);
  assert.equal(provenancePayload.plan.hasDrift, false);
  assert.equal(provenancePayload.plan.summary.stateUpdate, false);
  assert.deepEqual(provenancePayload.plan.operations, []);
  assert.equal(provenancePayload.plan.stateChanges.length, 1);
  assert.equal(provenancePayload.plan.stateChanges[0].field, "packageHash");
  assert.equal(provenancePayload.plan.stateChanges[0].saved, originalPackageHash);
  assert.notEqual(provenancePayload.plan.stateChanges[0].observed, originalPackageHash);
  assert.deepEqual(await exactSnapshot(target), beforeProvenanceCheck);

  const human = await run(
    process.execPath,
    [alternateCli, "sync", "--target", target, "--check"],
    { cwd: target },
  );
  assert.equal(human.exitCode, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /\[PROVENANCE_MISMATCH\] sync/);
  assert.match(human.stdout, /packageHash guardado=/);
  assert.match(human.stdout, /no se propone reparar ni escribir/);
  assert.doesNotMatch(human.stdout, /state=update(?:\s|$)/);

  await configureProjectOsCheckScripts(target, alternateCli);
  const convergedScripts = await runInstalled(target, "sync");
  assertSuccessfulConstructor(convergedScripts, "sync tras configurar scripts de fixture");
  const projectCheckBefore = await exactSnapshot(target);
  const projectCheck = await runProjectOsCheck(target);
  assert.equal(projectCheck.exitCode, 0, projectCheck.stderr || projectCheck.stdout);
  assert.match(projectCheck.stdout, /\[PROVENANCE_MISMATCH\] sync/);
  assert.match(projectCheck.stdout, /PASS|SKIP/);
  assert.deepEqual(await exactSnapshot(target), projectCheckBefore);

  const settingsPath = path.join(target, ".claude", "settings.json");
  const originalSettings = await readFile(settingsPath, "utf8");
  await writeFile(settingsPath, "Consumer settings edit.\n");
  const conflictBefore = await exactSnapshot(target);
  const conflict = await runConstructor(alternateCli, "sync", target, ["--check"]);
  assert.equal(conflict.exitCode, 1);
  const conflictPayload = parseJson(conflict, "conflicto con procedencia distinta");
  assert.equal(conflictPayload.status, "DRIFT");
  assert.ok(
    conflictPayload.plan.operations.some(
      (operation) => operation.target === ".claude/settings.json" && operation.operation === "conflict",
    ),
  );
  assert.deepEqual(await exactSnapshot(target), conflictBefore);
  await writeFile(settingsPath, originalSettings);

  await writeFile(path.join(target, "AGENTS.md"), "Consumer-owned edit for drift fixture.\n");
  const driftBefore = await exactSnapshot(target);
  const realDrift = await runProjectOsCheck(target);
  assert.equal(realDrift.exitCode, 1, realDrift.stderr || realDrift.stdout);
  assert.match(realDrift.stdout, /\[DRIFT\] sync/);
  const driftPayload = await runConstructor(alternateCli, "sync", target, ["--check"]);
  assert.equal(driftPayload.exitCode, 1);
  const driftJson = parseJson(driftPayload, "deriva con procedencia distinta");
  assert.ok(driftJson.plan.operations.some((operation) => operation.target === "AGENTS.md"));
  assert.equal(driftJson.plan.stateChanges.some((change) => change.field === "packageHash"), true);
  assert.deepEqual(await exactSnapshot(target), driftBefore);
});

test("sync --check nombra diferencias de perfiles y estado legado", {
  timeout: 120_000,
}, async () => {
  const target = await cloneBaseline("sync-state-field-deltas");
  const statePath = path.join(target, stateRelative);
  const original = await readJson(statePath);
  const cases = [
    ["activeProfiles", []],
    ["blueprintHash", "saved-blueprint-hash"],
    ["configurationHash", "saved-configuration-hash"],
    ["stateFormatVersion", 1],
  ];

  for (const [field, saved] of cases) {
    await writeFile(statePath, `${JSON.stringify({ ...original, [field]: saved }, null, 2)}\n`);
    const before = await exactSnapshot(target);
    const response = await runInstalled(target, "sync", ["--check"]);
    assert.equal(response.exitCode, 1, `${field}: ${response.stderr || response.stdout}`);
    const payload = parseJson(response, `diferencia ${field}`);
    assert.equal(payload.status, "DRIFT", field);
    assert.ok(
      payload.plan.stateChanges.some((change) => change.field === field),
      `${field} debe aparecer en el delta: ${JSON.stringify(payload.plan.stateChanges)}`,
    );
    const change = payload.plan.stateChanges.find((item) => item.field === field);
    assert.deepEqual(change.saved, saved);
    assert.notEqual(JSON.stringify(change.observed), JSON.stringify(saved));
    if (field === "activeProfiles") {
      const human = await run(
        process.execPath,
        [sourceCli, "sync", "--target", target, "--check"],
        { cwd: target },
      );
      assert.equal(human.exitCode, 1, human.stderr || human.stdout);
      assert.match(human.stdout, /state=update \(activeProfiles\)/);
      assert.match(human.stdout, /Estado: activeProfiles guardado=/);
    }
    assert.deepEqual(await exactSnapshot(target), before);
  }
});

test("checks read-only omiten el upstream reconocido pero conservan los gates de consumidor y apply", {
  timeout: 120_000,
}, async () => {
  const upstream = await cloneBaseline("upstream-check-applicability");
  const packagePath = path.join(upstream, "package.json");
  const packageManifest = await readJson(packagePath);
  packageManifest.name = PACKAGE_NAME;
  await writeFile(packagePath, `${JSON.stringify(packageManifest, null, 2)}\n`);
  await writeFile(
    path.join(upstream, ".project-os", "repository-governance.json"),
    `${JSON.stringify({ repositoryKind: "upstream" }, null, 2)}\n`,
  );
  await copyFile(
    path.join(packageRoot, ".project-os", "profiles.json"),
    path.join(upstream, ".project-os", "profiles.json"),
  );
  await rm(path.join(upstream, ".project-constructor", "config.json"), { force: true });

  const before = await exactSnapshot(upstream);
  for (const [command, args] of [
    ["sync", ["--check"]],
    ["upgrade", ["--check"]],
  ]) {
    const response = await runInstalled(upstream, command, args);
    assert.equal(response.exitCode, 0, response.stderr || response.stdout);
    const payload = parseJson(response, `${command} upstream`);
    assert.equal(payload.status, "SKIP");
    assert.equal(payload.skipReason, "El upstream no consume el layout gestionado; valida este check en un fixture consumidor.");
    assert.equal(payload.mutationPerformed, false);
    assert.equal(payload.plan, undefined);
    assert.deepEqual(await exactSnapshot(upstream), before);
  }
  const humanSkip = await run(
    process.execPath,
    [sourceCli, "sync", "--target", upstream, "--check"],
    { cwd: upstream },
  );
  assert.equal(humanSkip.exitCode, 0, humanSkip.stderr || humanSkip.stdout);
  assert.match(humanSkip.stdout, /^\[SKIP\] sync/m);
  assert.match(humanSkip.stdout, /fixture consumidor/);

  for (const [command, args] of [
    ["sync", ["--dry-run"]],
    ["sync", []],
    ["upgrade", ["--apply"]],
  ]) {
    const response = await runInstalled(upstream, command, args);
    assert.equal(response.exitCode, 2, `${command} ${args.join(" ")}: ${response.stderr || response.stdout}`);
    assert.equal(parseJson(response, `${command} mutation guard`).code, "PROJECT_OS_PROFILE_SELECTION_DRIFT");
    assert.deepEqual(await exactSnapshot(upstream), before);
  }

  const markerOnly = await cloneBaseline("upstream-marker-with-consumer-identity");
  await copyFile(
    path.join(packageRoot, ".project-os", "profiles.json"),
    path.join(markerOnly, ".project-os", "profiles.json"),
  );
  await writeFile(
    path.join(markerOnly, ".project-os", "repository-governance.json"),
    `${JSON.stringify({ repositoryKind: "upstream" }, null, 2)}\n`,
  );
  const markerBefore = await exactSnapshot(markerOnly);
  for (const command of ["sync", "upgrade"]) {
    const markerMismatch = await runInstalled(markerOnly, command, ["--check"]);
    assert.equal(markerMismatch.exitCode, 2);
    const payload = parseJson(markerMismatch, `marker sin package identity: ${command}`);
    assert.equal(payload.code, "PROJECT_OS_PROFILE_SELECTION_DRIFT");
    assert.ok(payload.details.some((detail) => detail.includes("documentation,harness-tooling")));
    assert.ok(payload.details.some((detail) => detail.includes("auth-security")));
    assert.deepEqual(await exactSnapshot(markerOnly), markerBefore);
  }

  const packageOnly = await cloneBaseline("upstream-package-without-marker");
  const consumerManifest = await readJson(path.join(packageOnly, "package.json"));
  consumerManifest.name = PACKAGE_NAME;
  await writeFile(path.join(packageOnly, "package.json"), `${JSON.stringify(consumerManifest, null, 2)}\n`);
  await copyFile(
    path.join(packageRoot, ".project-os", "profiles.json"),
    path.join(packageOnly, ".project-os", "profiles.json"),
  );
  await rm(path.join(packageOnly, ".project-os", "repository-governance.json"), { force: true });
  const packageBefore = await exactSnapshot(packageOnly);
  for (const command of ["sync", "upgrade"]) {
    const packageMismatch = await runInstalled(packageOnly, command, ["--check"]);
    assert.equal(packageMismatch.exitCode, 2);
    assert.equal(parseJson(packageMismatch, `package sin upstream marker: ${command}`).code, "PROJECT_OS_PROFILE_SELECTION_DRIFT");
    assert.deepEqual(await exactSnapshot(packageOnly), packageBefore);
  }
});

test("bootstrap inicializa deuda vacía y el namespace debt usa la misma release", async () => {
  const registry = await readJson(path.join(
    baselineRoot,
    ".project-os",
    "debt",
    "registry.json",
  ));
  assert.deepEqual(registry, { schemaVersion: 1, items: [] });
  const response = await run(
    process.execPath,
    [sourceCli, "debt", "check", "--root", baselineRoot, "--json"],
    { cwd: baselineRoot },
  );
  assert.equal(response.exitCode, 0, response.stderr || response.stdout);
  const report = parseJson(response, "project-os debt check");
  assert.equal(report.verdict, "PASS");
  assert.equal(report.evaluation.openDebtCount, 0);

  const version = await run(process.execPath, [sourceCli, "--version"], { cwd: baselineRoot });
  const debtVersion = await run(
    process.execPath,
    [sourceCli, "debt", "--version"],
    { cwd: baselineRoot },
  );
  assert.equal(version.stdout, debtVersion.stdout);
});

test("bootstrap conserva la licencia del consumidor y no inventa una", async () => {
  const licensed = await makeEmptyRepository("consumer-license");
  const original = "Consumer license selected by its owner.\n";
  await writeFile(path.join(licensed, "LICENSE"), original);
  const first = await runConstructor(sourceCli, "bootstrap", licensed);
  assertSuccessfulConstructor(first, "bootstrap con licencia de consumidor");
  assert.equal(await readFile(path.join(licensed, "LICENSE"), "utf8"), original);

  const unlicensed = await makeEmptyRepository("consumer-without-license");
  const second = await runConstructor(sourceCli, "bootstrap", unlicensed);
  assertSuccessfulConstructor(second, "bootstrap sin licencia de producto");
  assert.equal(await exists(path.join(unlicensed, "LICENSE")), false);
  assert.match(await readFile(path.join(unlicensed, "README.md"), "utf8"), /La licencia de tu proyecto la eliges tú\./);
});

test("la política de deuda seed-once se conserva y el segundo sync queda sin drift", async () => {
  const target = await cloneBaseline("debt-policy-seed-once");
  const policyPath = path.join(target, ".project-os", "debt", "config.json");
  const policy = await readJson(policyPath);
  policy.budget.threshold = 7;
  await writeFile(policyPath, `${JSON.stringify(policy, null, 2)}\n`);

  const first = await runInstalled(target, "sync");
  assertSuccessfulConstructor(first, "sync tras personalizar policy");
  assert.equal((await readJson(policyPath)).budget.threshold, 7);
  const second = await runInstalled(target, "sync", ["--check"]);
  assertSuccessfulConstructor(second, "check tras estabilizar policy");
  assert.equal(parseJson(second, "policy seed-once").plan.hasDrift, false);
});

test("schemas JSON 2020-12 compilan en strict y validan artefactos reales", async () => {
  const schemaFiles = (await readdir(schemaRoot))
    .filter((file) => file.endsWith(".schema.json"))
    .sort();
  assert.equal(schemaFiles.length, 6);

  const ajv = new Ajv2020({ allErrors: true, strict: true });
  for (const schemaFile of schemaFiles) {
    ajv.compile(await readJson(path.join(schemaRoot, schemaFile)));
  }

  const state = await readJson(path.join(baselineRoot, stateRelative));
  assert.ok(state.lastTransaction);
  const journal = await readJson(path.join(
    baselineRoot,
    ".project-constructor",
    "transactions",
    state.lastTransaction,
    "journal.json",
  ));
  const cases = [
    ["config.schema.json", ".project-constructor/config.json"],
    ["profiles.schema.json", ".project-os/profiles.json"],
  ];
  for (const [schemaName, relative] of cases) {
    await assertConformsToSchema(
      schemaName,
      await readJson(path.join(baselineRoot, ...relative.split("/"))),
      `${relative} contra ${schemaName}`,
    );
  }
  await assertConformsToSchema(
    "manifest.schema.json",
    await readJson(path.join(packageRoot, "blueprint", "manifest.json")),
    "manifest de la release",
  );
  await assertConformsToSchema(
    "state.schema.json",
    state,
    "state real",
  );
  await assertConformsToSchema(
    "transaction.schema.json",
    journal,
    "journal real",
  );

  const invalidState = { ...state };
  delete invalidState.schemaVersion;
  const stateValidator = ajv.getSchema("https://project-os.local/schema/state.schema.json");
  assert.ok(stateValidator);
  assert.equal(stateValidator(invalidState), false);
});

test("segundo bootstrap, sync --check y doctor reutilizan la release exacta sin source embebido", { timeout: 120_000 }, async () => {
  const beforeSecondRun = await exactSnapshot(baselineRoot);
  const second = await runInstalled(baselineRoot, "bootstrap");
  const secondPayload = parseJson(second, "segundo bootstrap instalado");
  const afterSecondRun = await exactSnapshot(baselineRoot);

  assertSuccessfulConstructor(second, "segundo bootstrap instalado");
  assert.equal(secondPayload.mutationPerformed, false);
  assert.equal(secondPayload.transaction.transactionId, null);
  assert.equal(secondPayload.plan.hasDrift, false);
  assert.deepEqual(afterSecondRun, beforeSecondRun);

  const syncBefore = await exactSnapshot(baselineRoot);
  const sync = await runInstalled(baselineRoot, "sync", ["--check"]);
  const syncPayload = parseJson(sync, "sync --check instalado");
  assertSuccessfulConstructor(sync, "sync --check instalado");
  assert.equal(syncPayload.status, "IN_SYNC");
  assert.equal(syncPayload.mutationPerformed, false);
  assert.deepEqual(await exactSnapshot(baselineRoot), syncBefore);

  const doctorBefore = await exactSnapshot(baselineRoot);
  const doctor = await runInstalled(baselineRoot, "doctor");
  const doctorPayload = parseJson(doctor, "doctor instalado");
  await assertConformsToSchema(
    "doctor-result.schema.json",
    doctorPayload,
    "salida real de doctor",
  );
  assert.equal(doctorPayload.results.some((result) => result.id === "sdd.openspec-local"), true);
  assert.equal(
    doctorPayload.results.find((result) => result.id === "sdd.openspec-local").status,
    "FAIL",
    "sin npm ci, el doctor debe reportar la dependencia local ausente en vez de repararla",
  );
  assert.equal(doctorPayload.results.find((result) => result.id === "harness.parity").status, "PASS");
  assert.deepEqual(await exactSnapshot(baselineRoot), doctorBefore);
});

async function assertParity(target, expected, label) {
  const doctor = parseJson(await runInstalled(target, "doctor"), `doctor ${label}`);
  const parity = doctor.results.find((result) => result.id === "harness.parity");
  assert.equal(parity.status, expected, label);
  return parity;
}

async function assertOnlyConflict(target, relative, label) {
  const response = await runInstalled(target, "sync", ["--check"]);
  assert.equal(response.exitCode, 1, label);
  const { plan } = parseJson(response, label);
  assert.deepEqual(
    plan.operations.filter((item) => item.operation === "conflict").map((item) => item.target),
    [relative],
    label,
  );
  const parity = await assertParity(target, "FAIL", label);
  assert.deepEqual(parity.evidence.mismatches, [relative], label);
}

test("editar archivos del proyecto no es deriva y editar uno gobernado sí", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("project-edits");
  await append(target, "README.md", "\nNota del proyecto.\n");
  for (const relative of ["package.json", "package-lock.json"]) {
    const manifest = await readJson(path.join(target, relative));
    const owner = relative === "package.json" ? manifest : manifest.packages[""];
    owner.dependencies = { "una-dependencia": "1.0.0" };
    await writeFile(path.join(target, relative), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  await append(target, "openspec/config.yaml", "\n# Nota del proyecto.\n");

  const before = await exactSnapshot(target);
  const check = await runInstalled(target, "sync", ["--check"]);
  assertSuccessfulConstructor(check, "sync --check tras trabajo normal");
  assert.equal(parseJson(check, "trabajo normal").status, "IN_SYNC");
  await assertParity(target, "PASS", "trabajo normal");
  const sync = await runInstalled(target, "sync");
  assertSuccessfulConstructor(sync, "sync tras trabajo normal");
  assert.equal(parseJson(sync, "sync tras trabajo normal").mutationPerformed, false);
  assert.deepEqual(await exactSnapshot(target), before);

  // Borrar sí se informa, hasta que un sync lo acepta: esta configuración enciende el control de deuda.
  await rm(path.join(target, ".project-os", "debt", "config.json"));
  const removed = await runInstalled(target, "sync", ["--check"]);
  assert.equal(removed.exitCode, 1);
  assert.equal(parseJson(removed, "archivo del proyecto borrado").status, "DRIFT");
  await assertParity(target, "FAIL", "archivo del proyecto borrado");
  assertSuccessfulConstructor(await runInstalled(target, "sync"), "sync acepta el borrado");
  assertSuccessfulConstructor(await runInstalled(target, "sync", ["--check"]), "borrado aceptado");

  await append(target, "AGENTS.md", "\nEdición ajena.\n");
  await assertOnlyConflict(target, "AGENTS.md", "AGENTS.md editado");
});

test("un clon y un worktree con autocrlf no son deriva y conservan la detección", { timeout: 120_000 }, async () => {
  const source = await cloneBaseline("autocrlf-source");
  await copyFile(formerRules, path.join(source, ".project-os", "path-rules.json"));
  assertSuccessfulConstructor(await runInstalled(source, "sync"), "reglas propias");
  const attributes = "*.png binary\n";
  await writeFile(path.join(source, ".gitattributes"), attributes);
  const git = async (...args) => {
    const response = await run("git", [
      "-c", "core.autocrlf=true",
      "-c", "user.name=Prueba",
      "-c", "user.email=prueba@example.invalid",
      "-c", "commit.gpgsign=false",
      ...args,
    ], { cwd: source });
    assert.equal(response.exitCode, 0, response.stderr);
    return response;
  };
  await git("check-ignore", ".project-constructor/opsx-transactions/id/journal.json");
  await git("add", "-A");
  await git("commit", "--quiet", "-m", "base");
  const clone = path.join(suiteRoot, "autocrlf-clone");
  const worktree = path.join(suiteRoot, "autocrlf-worktree");
  await git("clone", "--quiet", source, clone);
  await git("worktree", "add", "--quiet", "-b", "otra", worktree);

  for (const checkout of [clone, worktree]) {
    const label = path.basename(checkout);
    assert.match(await readFile(path.join(checkout, "AGENTS.md"), "utf8"), /\r\n/, `${label} debe tener CRLF`);
    const check = await runInstalled(checkout, "sync", ["--check"]);
    assertSuccessfulConstructor(check, `sync --check en ${label}`);
    assert.equal(parseJson(check, label).status, "IN_SYNC");
    await assertParity(checkout, "PASS", label);
  }
  assert.equal((await readFile(path.join(clone, ".gitattributes"), "utf8")).replaceAll("\r\n", "\n"), attributes);

  const rulesFile = path.join(clone, ".project-os", "path-rules.json");
  const rules = await readJson(rulesFile);
  rules.rules = rules.rules.filter((rule) => rule.id !== "tests");
  await writeFile(rulesFile, `${JSON.stringify(rules, null, 2)}\n`);
  assertSuccessfulConstructor(await runInstalled(clone, "sync"), "retirar una regla con CRLF");
  assert.equal(await exists(path.join(clone, ".claude", "rules", "project-os-tests.md")), false);

  await append(clone, "AGENTS.md", "\r\nEdición ajena.\r\n");
  await assertOnlyConflict(clone, "AGENTS.md", "AGENTS.md editado con CRLF");
  const cursorRule = path.join(worktree, ".cursor", "rules", "project-os-universal.mdc");
  await writeFile(cursorRule, (await readFile(cursorRule, "utf8")).replace("\r\n", "\r"));
  await assertOnlyConflict(worktree, ".cursor/rules/project-os-universal.mdc", "CR suelto");
});

test("github-plan produce un plan remoto neutral y permanece estrictamente read-only", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("github-plan");
  const beforePlan = await exactSnapshot(target);
  const response = await runInstalled(target, "github-plan");
  const payload = parseJson(response, "github-plan instalado");

  assertSuccessfulConstructor(response, "github-plan instalado");
  assert.equal(payload.command, "github-plan");
  assert.equal(payload.mutationPerformed, false);
  assert.equal(payload.plan.mode, "dry-run");
  assert.equal(payload.plan.mutationPerformed, false);
  assert.equal(payload.plan.remote.status, "not-verified");
  assert.equal(payload.plan.source, ".project-os/github/product-os.json");
  assert.equal(payload.plan.provenance.kind, "target");
  assert.equal(payload.plan.resources.discoveryIssues.length, 10);
  for (const resource of ["labels", "statuses", "fields", "templates"]) {
    assert.ok(payload.plan.resources[resource].length > 0, resource);
  }
  assert.ok(payload.plan.manualGates.length > 0);
  for (const gate of payload.plan.manualGates) {
    assert.equal(typeof gate.description, "string");
    assert.notEqual(gate.description, "");
    assert.equal(gate.status, "pending-manual");
    assert.equal(Object.keys(gate).some((key) => /^\d+$/.test(key)), false);
  }
  assert.deepEqual(await exactSnapshot(target), beforePlan);
});

test("onboarding-plan instalado clasifica brownfield y permanece estrictamente read-only", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("onboarding-plan");
  const answersRelative = path.join(".project-os", "onboarding-answers.json");
  await writeFile(path.join(target, answersRelative), JSON.stringify({
    schemaVersion: "1.0.0",
    project: "new",
    guidance: "brief",
    tracker: "defer",
    agent: "codex",
    remoteSetup: "local-only",
  }, null, 2));
  const beforePlan = await exactSnapshot(target);
  const response = await runInstalled(target, "onboarding-plan", [
    "--answers",
    answersRelative,
  ]);
  const payload = parseJson(response, "onboarding-plan instalado");

  assertSuccessfulConstructor(response, "onboarding-plan instalado");
  assert.equal(payload.command, "onboarding-plan");
  assert.equal(payload.mode, "read-only");
  assert.equal(payload.mutationPerformed, false);
  assert.equal(payload.remote.status, "not-contacted");
  assert.equal(payload.remote.mutationPerformed, false);
  assert.equal(payload.questions.length, 5);
  assert.equal(payload.state.route, "brownfield");
  assert.equal(payload.state.rebootstrapAllowed, false);
  assert.deepEqual(payload.state.deferredDecisions, ["tracker"]);

  const schema = await readJson(path.join(packageRoot, "schema", "onboarding-state.schema.json"));
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);
  assert.equal(
    validate(payload.state),
    true,
    ajv.errorsText(validate.errors, { separator: "; " }),
  );
  assert.deepEqual(await exactSnapshot(target), beforePlan);
});

test("una colisión preexistente aborta antes de cualquier escritura parcial", { timeout: 120_000 }, async () => {
  const target = await makeEmptyRepository("collision");
  await writeFile(path.join(target, "README.md"), "# Trabajo humano preexistente\n");
  const beforeCollision = await exactSnapshot(target);

  const response = await runConstructor(sourceCli, "bootstrap", target);
  const payload = parseJson(response, "bootstrap con colisión");

  assert.equal(response.exitCode, 2);
  assert.equal(payload.code, "PLAN_CONFLICT");
  assert.match(payload.cause, /colisiones/i);
  assert.deepEqual(await exactSnapshot(target), beforeCollision);
  assert.equal(await exists(path.join(target, stateRelative)), false);
});

test("un fallo inyectado deja journal y la reanudación converge al estado limpio", { timeout: 120_000 }, async () => {
  const target = await makeEmptyRepository("resume");
  const interrupted = await runConstructor(
    sourceCli,
    "bootstrap",
    target,
    ["--inject-failure-after", "3"],
  );
  const interruptedPayload = parseJson(interrupted, "bootstrap interrumpido");

  assert.equal(interrupted.exitCode, 3);
  assert.equal(interruptedPayload.code, "INJECTED_FAILURE");
  const transactionDetail = interruptedPayload.details.find((detail) => /^transaction=/.test(detail));
  assert.ok(transactionDetail);
  const transactionId = transactionDetail.slice("transaction=".length);
  const journalPath = path.join(
    target,
    ".project-constructor",
    "transactions",
    transactionId,
    "journal.json",
  );
  assert.equal(JSON.parse(await readFile(journalPath, "utf8")).status, "failed");

  const resumed = await runConstructor(sourceCli, "bootstrap", target);
  const resumedPayload = parseJson(resumed, "bootstrap reanudado");
  assertSuccessfulConstructor(resumed, "bootstrap reanudado");
  assert.equal(resumedPayload.transaction.resumed, true);
  assert.equal(resumedPayload.transaction.transactionId, transactionId);
  assert.equal(JSON.parse(await readFile(journalPath, "utf8")).status, "completed");

  const parity = await runInstalled(target, "sync", ["--check"]);
  assertSuccessfulConstructor(parity, "paridad tras reanudación");
  assert.equal(parseJson(parity, "paridad tras reanudación").plan.hasDrift, false);
  assert.deepEqual(await convergedModel(target), await convergedModel(baselineRoot));
});

test("rollback normal restaura el repositorio previo y conserva evidencia del journal", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("rollback-normal");
  const state = JSON.parse(await readFile(path.join(target, stateRelative), "utf8"));
  const transactionId = state.lastTransaction;
  const journalPath = path.join(
    target,
    ".project-constructor",
    "transactions",
    transactionId,
    "journal.json",
  );
  const journalBefore = JSON.parse(await readFile(journalPath, "utf8"));

  const response = await runInstalled(target, "rollback", ["--transaction", transactionId]);
  const payload = parseJson(response, "rollback normal");

  assertSuccessfulConstructor(response, "rollback normal");
  assert.equal(payload.status, "ROLLED_BACK");
  assert.equal(payload.transactionId, transactionId);
  assert.equal(await exists(path.join(target, stateRelative)), false);
  for (const operation of journalBefore.operations.filter((item) => item.status === "applied")) {
    assert.equal(
      await exists(path.join(target, ...operation.target.split("/"))),
      false,
      `${operation.target} debía desaparecer al restaurar la fixture vacía`,
    );
  }
  const journalAfter = JSON.parse(await readFile(journalPath, "utf8"));
  assert.equal(journalAfter.status, "rolled-back");
  assert.equal(
    journalAfter.operations.every((operation) => operation.status === "rolled-back"),
    true,
  );
  assert.equal(journalAfter.state.status, "rolled-back");
});

test("rollback rechaza una edición humana sin aplicar una restauración parcial", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("rollback-human-edit");
  const state = JSON.parse(await readFile(path.join(target, stateRelative), "utf8"));
  const transactionId = state.lastTransaction;
  await append(target, "AGENTS.md", "\nEdición humana posterior.\n");
  const beforeRollback = await exactSnapshot(target);

  const response = await runInstalled(target, "rollback", ["--transaction", transactionId]);
  const payload = parseJson(response, "rollback con edición humana");

  assert.equal(response.exitCode, 2);
  assert.equal(payload.code, "ROLLBACK_CONFLICT");
  assert.match(payload.cause, /No se tocó nada/i);
  assert.deepEqual(await exactSnapshot(target), beforeRollback);
  assert.equal(await exists(path.join(target, "CLAUDE.md")), true);
  assert.equal(await exists(path.join(target, stateRelative)), true);
  const journal = JSON.parse(await readFile(
    path.join(
      target,
      ".project-constructor",
      "transactions",
      transactionId,
      "journal.json",
    ),
    "utf8",
  ));
  assert.equal(journal.status, "completed");
});

test("editar las reglas del proyecto las lleva a AGENTS.md y a ningún otro archivo", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("canonical-sync");
  const marker = "PROJECT_OS_CANONICAL_MARKER_2026";
  await append(target, ".project-os/instructions.md", `\n${marker}\n`);

  const response = await runInstalled(target, "sync");
  const payload = parseJson(response, "sync de fuente canónica");
  assertSuccessfulConstructor(response, "sync de fuente canónica");
  assert.equal(payload.status, "APPLIED");
  assert.deepEqual(
    payload.plan.operations.filter((operation) => operation.operation === "update").map((operation) => operation.target),
    ["AGENTS.md"],
  );
  assert.match(await readFile(path.join(target, "AGENTS.md"), "utf8"), new RegExp(marker));
  const check = await runInstalled(target, "sync", ["--check"]);
  assertSuccessfulConstructor(check, "check posterior al render");
  assert.equal(parseJson(check, "check posterior al render").plan.hasDrift, false);
});

test("el par sembrado se deriva del runtime aunque la plantilla quede desactualizada", { timeout: 120_000 }, async () => {
  const target = await makeEmptyRepository("seeded-identity");
  const blueprintRoot = path.join(suiteRoot, "stale-seed-blueprint");
  await cp(path.join(packageRoot, "blueprint"), blueprintRoot, { recursive: true });

  // Reproduce el descuido que rompió 0.1.5, y lo empeora: manifest y lock sembrados quedan en
  // versiones distintas entre sí y ninguna coincide con el runtime que ejecuta el bootstrap.
  const key = "create-project-engineering-os";
  const seedPackagePath = path.join(blueprintRoot, "core", "package.json");
  const seedPackage = await readJson(seedPackagePath);
  seedPackage.devDependencies[key] = "0.0.1";
  await writeFile(seedPackagePath, `${JSON.stringify(seedPackage, null, 2)}\n`);

  const seedLockPath = path.join(blueprintRoot, "core", "package-lock.json");
  const seedLock = await readJson(seedLockPath);
  seedLock.packages[""].devDependencies[key] = "0.0.2";
  seedLock.packages[`node_modules/${key}`].version = "0.0.2";
  await writeFile(seedLockPath, `${JSON.stringify(seedLock, null, 2)}\n`);

  const bootstrap = await runConstructor(
    sourceCli,
    "bootstrap",
    target,
    ["--blueprint", blueprintRoot],
  );
  assertSuccessfulConstructor(bootstrap, "bootstrap con plantilla desactualizada");

  const { version } = await readJson(path.join(packageRoot, "package.json"));
  const consumerPackage = await readJson(path.join(target, "package.json"));
  const consumerLock = await readJson(path.join(target, "package-lock.json"));
  assert.equal(consumerPackage.devDependencies[key], version);
  assert.equal(consumerLock.packages[""].devDependencies[key], version);
  assert.equal(consumerLock.packages[`node_modules/${key}`].version, version);
  assert.equal(
    consumerLock.packages[`node_modules/${key}`].resolved,
    `https://registry.npmjs.org/${key}/-/${key}-${version}.tgz`,
  );
});

test("human-overlay actualiza solo el bloque administrado y preserva contenido local", { timeout: 120_000 }, async () => {
  const target = await makeEmptyRepository("human-overlay");
  const blueprintRoot = path.join(suiteRoot, "human-overlay-blueprint");
  await cp(path.join(packageRoot, "blueprint"), blueprintRoot, { recursive: true });
  const manifestPath = path.join(blueprintRoot, "manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.files.push({
    id: "human-overlay-fixture",
    source: "core/human-overlay-fixture.md",
    target: "LOCAL_INSTRUCTIONS.md",
    owner: "human-overlay",
    mode: "text",
    lineEndings: "lf",
    managedSection: {
      start: "<!-- PROJECT_OS_CORE:START -->",
      end: "<!-- PROJECT_OS_CORE:END -->",
    },
    required: true,
  });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const sourceRelative = "core/human-overlay-fixture.md";
  await writeRelative(
    blueprintRoot,
    sourceRelative,
    [
      "# Instrucciones locales",
      "",
      "<!-- PROJECT_OS_CORE:START -->",
      "Núcleo canónico v1.",
      "<!-- PROJECT_OS_CORE:END -->",
      "",
    ].join("\n"),
  );

  const bootstrap = await runConstructor(
    sourceCli,
    "bootstrap",
    target,
    ["--blueprint", blueprintRoot],
  );
  assertSuccessfulConstructor(bootstrap, "bootstrap human-overlay");
  await append(
    target,
    "LOCAL_INSTRUCTIONS.md",
    "\nContenido humano fuera del bloque.\n",
  );
  await writeRelative(
    blueprintRoot,
    sourceRelative,
    [
      "# Instrucciones locales",
      "",
      "<!-- PROJECT_OS_CORE:START -->",
      "Núcleo canónico v2.",
      "<!-- PROJECT_OS_CORE:END -->",
      "",
    ].join("\n"),
  );

  const sync = await runConstructor(
    sourceCli,
    "sync",
    target,
    ["--blueprint", blueprintRoot],
  );
  assertSuccessfulConstructor(sync, "sync human-overlay");
  const synced = await readFile(path.join(target, "LOCAL_INSTRUCTIONS.md"), "utf8");
  assert.match(synced, /Núcleo canónico v2\./);
  assert.match(synced, /Contenido humano fuera del bloque\./);
  const state = await readJson(path.join(target, stateRelative));
  assert.equal(state.files["LOCAL_INSTRUCTIONS.md"].owner, "human-overlay");

  await writeFile(
    path.join(target, "LOCAL_INSTRUCTIONS.md"),
    synced.replace("Núcleo canónico v2.", "Edición humana dentro del bloque."),
  );
  const beforeConflict = await exactSnapshot(target);
  const conflict = await runConstructor(
    sourceCli,
    "sync",
    target,
    ["--blueprint", blueprintRoot, "--check"],
  );
  const conflictPayload = parseJson(conflict, "conflicto human-overlay");
  assert.equal(conflict.exitCode, 1);
  assert.equal(
    conflictPayload.plan.operations.some((operation) => (
      operation.target === "LOCAL_INSTRUCTIONS.md"
      && operation.operation === "conflict"
    )),
    true,
  );
  assert.deepEqual(await exactSnapshot(target), beforeConflict);
});

test("drift en cada harness hace fallar --check sin mutar la fixture", { timeout: 120_000 }, async () => {
  const harnesses = [
    ["claude-code", "CLAUDE.md"],
    ["codex", "AGENTS.md"],
    ["cursor", ".cursor/mcp.json"],
    ["github-copilot", ".github/copilot-instructions.md"],
    ["opencode", "opencode.json"],
  ];

  await Promise.all(harnesses.map(async ([harness, relative]) => {
    const target = await cloneBaseline(`drift-${harness}`);
    await append(target, relative, `\nDrift de fixture ${harness}.\n`);
    const beforeCheck = await exactSnapshot(target);
    const response = await runInstalled(target, "sync", ["--check"]);
    const payload = parseJson(response, `drift ${harness}`);

    assert.equal(response.exitCode, 1, harness);
    assert.equal(payload.status, "DRIFT", harness);
    assert.equal(payload.mutationPerformed, false, harness);
    assert.equal(payload.plan.hasDrift, true, harness);
    assert.equal(
      payload.plan.operations.some((operation) => (
        operation.target === relative.split(path.sep).join("/")
        && operation.operation === "conflict"
      )),
      true,
      harness,
    );
    assert.deepEqual(await exactSnapshot(target), beforeCheck, harness);
  }));
});

test("las subtables TOML de un MCP no se cuentan como servidores adicionales", async () => {
  const harnessModule = await import(pathToFileURL(path.join(packageRoot, "src", "harness.mjs")).href);
  const toml = [
    "[mcp_servers.documentation]",
    'command = "node"',
    "",
    "[mcp_servers.documentation.env]",
    'DOCUMENTATION_TOKEN = "${DOCUMENTATION_TOKEN}"',
    "",
    "[mcp_servers.documentation.metadata]",
    'owner = "project"',
    "",
  ].join("\n");

  assert.deepEqual(harnessModule.parseCodexMcpServerIds(toml), ["documentation"]);
});

test("OpenCode recibe MCP local y remoto en su schema real", async () => {
  const harnessModule = await import(pathToFileURL(path.join(
    packageRoot,
    "src",
    "harness.mjs",
  )).href);
  const servers = [
    {
      id: "docs-local",
      enabled: true,
      command: "npx",
      args: ["-y", "docs-mcp"],
      env: { DOCS_TOKEN: "${DOCS_TOKEN}" },
      headers: {},
      url: null,
    },
    {
      id: "github-remote",
      enabled: true,
      command: null,
      args: [],
      env: {},
      headers: { Authorization: "${GITHUB_TOKEN}" },
      url: "https://mcp.example.test",
    },
  ];

  assert.deepEqual(harnessModule.jsonMcpServers(servers, "opencode.json"), {
    "docs-local": {
      command: ["npx", "-y", "docs-mcp"],
      enabled: true,
      environment: { DOCS_TOKEN: "${DOCS_TOKEN}" },
      type: "local",
    },
    "github-remote": {
      enabled: true,
      headers: { Authorization: "${GITHUB_TOKEN}" },
      type: "remote",
      url: "https://mcp.example.test",
    },
  });
  assert.deepEqual(harnessModule.jsonMcpServers(servers, ".cursor/mcp.json"), {
    "docs-local": {
      args: ["-y", "docs-mcp"],
      command: "npx",
      env: { DOCS_TOKEN: "${DOCS_TOKEN}" },
    },
    "github-remote": {
      headers: { Authorization: "${GITHUB_TOKEN}" },
      url: "https://mcp.example.test",
    },
  });
});

test("sync renderiza MCP local y remoto con shapes exactos en los cinco harnesses", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("mcp-non-empty");
  const canonicalPath = path.join(target, ".project-os", "mcp.json");
  const canonical = JSON.parse(await readFile(canonicalPath, "utf8"));
  canonical.servers = [
    {
      id: "docs-local",
      enabled: true,
      command: "node",
      args: ["./tools/docs-server.mjs", "--stdio"],
      env: {
        DOCS_TOKEN: "${DOCS_TOKEN}",
      },
    },
    {
      id: "reference-remote",
      enabled: true,
      url: "https://mcp.example.test",
    },
  ];
  await writeFile(canonicalPath, `${JSON.stringify(canonical, null, 2)}\n`);

  const response = await runInstalled(target, "sync");
  const payload = parseJson(response, "sync MCP no vacío");
  assertSuccessfulConstructor(response, "sync MCP no vacío");
  assert.equal(payload.status, "APPLIED");
  const expectedIds = ["docs-local", "reference-remote"];

  const claude = JSON.parse(await readFile(path.join(target, ".mcp.json"), "utf8"));
  const cursor = JSON.parse(await readFile(path.join(target, ".cursor", "mcp.json"), "utf8"));
  const opencode = JSON.parse(await readFile(path.join(target, "opencode.json"), "utf8"));
  for (const adapter of [claude.mcpServers, cursor.mcpServers, opencode.mcp]) {
    assert.deepEqual(Object.keys(adapter).sort(), expectedIds);
  }
  assert.deepEqual(claude.mcpServers["docs-local"], {
    args: ["./tools/docs-server.mjs", "--stdio"],
    command: "node",
    env: { DOCS_TOKEN: "${DOCS_TOKEN}" },
  });
  assert.deepEqual(cursor.mcpServers, claude.mcpServers);
  assert.deepEqual(opencode.mcp["docs-local"], {
    command: ["node", "./tools/docs-server.mjs", "--stdio"],
    enabled: true,
    environment: { DOCS_TOKEN: "${DOCS_TOKEN}" },
    type: "local",
  });
  assert.deepEqual(opencode.mcp["reference-remote"], {
    enabled: true,
    type: "remote",
    url: "https://mcp.example.test",
  });

  const codexText = await readFile(path.join(target, ".codex", "config.toml"), "utf8");
  const installedHarness = await import(pathToFileURL(path.join(packageRoot, "src", "harness.mjs")).href);
  assert.deepEqual(installedHarness.parseCodexMcpServerIds(codexText), expectedIds);
  assert.match(codexText, /command = "node"/);
  assert.match(codexText, /args = \["\.\/tools\/docs-server\.mjs", "--stdio"\]/);
  assert.match(codexText, /DOCS_TOKEN = "\$\{DOCS_TOKEN\}"/);
  assert.match(codexText, /url = "https:\/\/mcp\.example\.test"/);

  const rendered = [
    await readFile(path.join(target, ".mcp.json"), "utf8"),
    await readFile(path.join(target, ".cursor", "mcp.json"), "utf8"),
    codexText,
    await readFile(path.join(target, "opencode.json"), "utf8"),
  ].join("\n");
  assert.doesNotMatch(rendered, /super-secret-value/);
  const check = await runInstalled(target, "sync", ["--check"]);
  assertSuccessfulConstructor(check, "sync --check MCP no vacío");
  assert.equal(parseJson(check, "sync --check MCP no vacío").plan.hasDrift, false);
});

test("opsx-adapt estabiliza 25 archivos externos y opsx-check detecta shape drift sin repararlo", { timeout: 120_000 }, async () => {
  const { contract, generatedTargets, target } = await prepareOpsxFixture("opsx-cycle");
  const statePath = path.join(target, stateRelative);
  const stateBefore = await readFile(statePath);

  const adapted = await runInstalled(target, "opsx-adapt");
  const adaptedPayload = parseJson(adapted, "opsx-adapt inicial");
  assertSuccessfulConstructor(adapted, "opsx-adapt inicial");
  assert.equal(adaptedPayload.status, "APPLIED");
  assert.equal(adaptedPayload.plan.generatedFileCount, 25);
  assert.equal(adaptedPayload.plan.summary.updates, 25);
  assert.equal(adaptedPayload.plan.operations.every((operation) => (
    operation.owner === "external-openspec"
  )), true);
  assert.deepEqual(await readFile(statePath), stateBefore);

  for (const block of contract.managedBlocks) {
    for (const relative of block.targets) {
      const content = await readFile(path.join(target, ...relative.split("/")), "utf8");
      assert.equal(content.split(block.start).length - 1, 1, relative);
      assert.equal(content.split(block.end).length - 1, 1, relative);
      assert.match(content, /node \.\/\.project-constructor\/openspec\.mjs status/, relative);
      assert.match(content, new RegExp(block.content.split("\n")[0]), relative);
    }
  }

  const beforeCheck = await exactSnapshot(target);
  const checked = await runInstalled(target, "opsx-check");
  const checkedPayload = parseJson(checked, "opsx-check sano");
  assertSuccessfulConstructor(checked, "opsx-check sano");
  assert.equal(checkedPayload.status, "PASS");
  assert.equal(checkedPayload.mutationPerformed, false);
  assert.equal(checkedPayload.checks.some((item) => item.status === "FAIL"), false);
  assert.deepEqual(await exactSnapshot(target), beforeCheck);

  const beforeSecondAdapt = await exactSnapshot(target);
  const secondAdapt = await runInstalled(target, "opsx-adapt");
  const secondPayload = parseJson(secondAdapt, "segundo opsx-adapt");
  assertSuccessfulConstructor(secondAdapt, "segundo opsx-adapt");
  assert.equal(secondPayload.status, "IN_SYNC");
  assert.equal(secondPayload.mutationPerformed, false);
  assert.equal(secondPayload.transaction, null);
  assert.deepEqual(await exactSnapshot(target), beforeSecondAdapt);

  const beforeGeneralSync = await exactSnapshot(target);
  const generalSync = await runInstalled(target, "sync");
  const generalPayload = parseJson(generalSync, "sync general con OPSX");
  assertSuccessfulConstructor(generalSync, "sync general con OPSX");
  assert.equal(generalPayload.mutationPerformed, false);
  assert.deepEqual(await exactSnapshot(target), beforeGeneralSync);

  const driftBlock = contract.managedBlocks[0];
  const driftTarget = driftBlock.targets[0];
  await append(target, driftTarget, `\n${driftBlock.start}\n`);
  const beforeDriftAdapt = await exactSnapshot(target);
  const driftAdapt = await runInstalled(target, "opsx-adapt");
  const driftAdaptPayload = parseJson(driftAdapt, "opsx-adapt con shape drift");
  assert.equal(driftAdapt.exitCode, 2);
  assert.equal(driftAdaptPayload.code, "OPSX_BLOCK_SHAPE_DRIFT");
  assert.deepEqual(await exactSnapshot(target), beforeDriftAdapt);

  const beforeDriftCheck = await exactSnapshot(target);
  const driftCheck = await runInstalled(target, "opsx-check");
  const driftCheckPayload = parseJson(driftCheck, "opsx-check con shape drift");
  assert.equal(driftCheck.exitCode, 1);
  assert.equal(driftCheckPayload.status, "FAIL");
  assert.equal(driftCheckPayload.mutationPerformed, false);
  assert.equal(driftCheckPayload.checks.some((item) => (
    item.id.includes(driftBlock.id) && item.status === "FAIL"
  )), true);
  assert.deepEqual(await exactSnapshot(target), beforeDriftCheck);

  const state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(generatedTargets.some((relative) => Object.hasOwn(state.files, relative)), false);
});

test("opsx-adapt revierte automáticamente un fallo inyectado y deja journal terminal", { timeout: 120_000 }, async () => {
  const { generatedTargets, target } = await prepareOpsxFixture("opsx-injected-rollback");
  const beforeTargets = await targetHashes(target, generatedTargets);
  const stateBefore = await readFile(path.join(target, stateRelative));

  const interrupted = await runInstalled(
    target,
    "opsx-adapt",
    ["--inject-failure-after", "2"],
  );
  const interruptedPayload = parseJson(interrupted, "opsx-adapt interrumpido");
  assert.equal(interrupted.exitCode, 2);
  assert.equal(interruptedPayload.code, "OPSX_INJECTED_FAILURE");
  assert.deepEqual(await targetHashes(target, generatedTargets), beforeTargets);
  assert.deepEqual(await readFile(path.join(target, stateRelative)), stateBefore);

  const transactionRoot = path.join(target, ".project-constructor", "opsx-transactions");
  const transactionIds = await readdir(transactionRoot);
  assert.equal(transactionIds.length, 1);
  const journal = JSON.parse(await readFile(
    path.join(transactionRoot, transactionIds[0], "journal.json"),
    "utf8",
  ));
  assert.equal(journal.status, "rolled-back");
  assert.equal(journal.operations.some((operation) => operation.status === "applied"), false);

  const retry = await runInstalled(target, "opsx-adapt");
  const retryPayload = parseJson(retry, "opsx-adapt tras rollback automático");
  assertSuccessfulConstructor(retry, "opsx-adapt tras rollback automático");
  assert.equal(retryPayload.status, "APPLIED");
  const check = await runInstalled(target, "opsx-check");
  assertSuccessfulConstructor(check, "opsx-check tras recuperación");
  assert.equal(parseJson(check, "opsx-check tras recuperación").status, "PASS");
});

// Mata el proceso de verdad la vez número `turn` que va a dar nombre definitivo a un archivo terminado en `suffix`.
function cutOpsxAdapt(target, suffix, turn = 1) {
  const preload = `import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    const { rename } = fs;
    let turn = 0;
    fs.rename = (from, to) => (String(to).endsWith(${JSON.stringify(suffix)}) && (turn += 1) === ${turn}
      ? process.kill(process.pid, "SIGKILL") : rename(from, to));
    syncBuiltinESMExports();`;
  return run(process.execPath, [
    "--import", `data:text/javascript,${encodeURIComponent(preload)}`, sourceCli, "opsx-adapt", "--target", target,
  ], { cwd: target });
}

const opsxAdvice = (transactionId) => (
  `Mueva .project-constructor/opsx-transactions/${transactionId} fuera de .project-constructor/opsx-transactions y repita la misma orden.`
);
const temporaries = async (target) => (
  (await readdir(target, { recursive: true })).filter((name) => /\.tmp$/.test(name) && !/opsx-transactions/.test(name))
);

async function transactionAdvice(target) {
  const { checks } = parseJson(await runInstalled(target, "opsx-check"), "opsx-check con transacción rota");
  const { remediation, status } = checks.find((item) => item.id === "opsx.transactions");
  assert.equal(status, "FAIL");
  return remediation;
}

test("opsx-adapt sigue tras un corte real anterior al journal, aunque ya hubiera copias", { timeout: 120_000 }, async () => {
  const { generatedTargets, target } = await prepareOpsxFixture("opsx-cut-before-journal");
  const beforeTargets = await targetHashes(target, generatedTargets);
  const transactionRoot = path.join(target, ".project-constructor", "opsx-transactions");
  for (const suffix of [".bak", "journal.json"]) {
    const cut = await cutOpsxAdapt(target, suffix);
    assert.equal(cut.stdout + cut.stderr, "");
  }
  const folders = await readdir(transactionRoot);
  assert.equal(folders.length, 2);
  for (const folder of folders) {
    const names = await readdir(path.join(transactionRoot, folder));
    assert.ok(names.includes("backups") && !names.includes("journal.json"));
  }
  assert.deepEqual(await targetHashes(target, generatedTargets), beforeTargets);

  const pending = parseJson(await runInstalled(target, "opsx-check"), "opsx-check tras el corte");
  assert.equal(pending.checks.find((item) => item.id === "opsx.transactions").status, "PASS");
  const failures = pending.checks.filter((item) => item.status === "FAIL");
  assert.ok(failures.some((item) => item.id === "opsx.local-cli-references"));
  for (const { remediation } of failures) {
    // Aquí PEOS no está instalado y el lanzador no arrancaría; `project-os` suelto no está en el PATH.
    assert.equal(remediation, `Ejecuta \`npx --yes create-project-engineering-os@${CONSTRUCTOR_VERSION} opsx-adapt --target .\`.`);
  }

  // Una transacción incompleta real, entre carpetas sin journal más antiguas y más nuevas, no queda oculta.
  // Se corta con varios archivos cambiados, y se vuelve a cortar mientras la siguiente ejecución los revierte.
  await cutOpsxAdapt(target, "opsx-apply.md");
  const partial = await targetHashes(target, generatedTargets);
  assert.equal((await temporaries(target)).length, 1);
  await cutOpsxAdapt(target, "journal.json", 2);
  const reverting = await targetHashes(target, generatedTargets);
  assert.notDeepEqual(reverting, partial);
  assert.notDeepEqual(reverting, beforeTargets);
  const [incomplete] = (await readdir(transactionRoot)).filter((folder) => !folders.includes(folder));
  assert.equal((await readJson(path.join(transactionRoot, incomplete, "journal.json"))).status, "rolling-back");
  await mkdir(path.join(transactionRoot, "9999999999999-vacia"));
  assert.equal(await transactionAdvice(target), failures[0].remediation);
  const retry = await runInstalled(target, "opsx-adapt");
  assertSuccessfulConstructor(retry, "opsx-adapt tras el corte");
  const retried = parseJson(retry, "opsx-adapt tras el corte");
  assert.equal(retried.status, "APPLIED");
  assert.deepEqual(retried.recoveredTransactions, [incomplete]);
  assert.deepEqual(await temporaries(target), []);
  assertSuccessfulConstructor(await runInstalled(target, "opsx-check"), "opsx-check tras repetir");
  assert.deepEqual((await readdir(transactionRoot)).filter((folder) => folders.includes(folder)), folders);
});

test("si opsx-adapt no puede revertir, no cambia nada y seguir su consejo deja opsx-check en PASS", { timeout: 120_000 }, async () => {
  const { generatedTargets, target } = await prepareOpsxFixture("opsx-unreadable-journal");
  const beforeTargets = await targetHashes(target, generatedTargets);
  await cutOpsxAdapt(target, "opsx-apply.md");
  const partial = await targetHashes(target, generatedTargets);
  assert.notDeepEqual(partial, beforeTargets);
  assert.equal((await temporaries(target)).length, 1);
  const relativeRoot = ".project-constructor/opsx-transactions";
  const [transactionId] = await readdir(path.join(target, relativeRoot));
  const journal = `${relativeRoot}/${transactionId}/journal.json`;
  const valid = await readFile(path.join(target, journal), "utf8");
  const stopped = async (code, remediation) => {
    const files = await targetHashes(target, generatedTargets);
    const response = await runInstalled(target, "opsx-adapt");
    const payload = parseJson(response, `opsx-adapt con ${code}`);
    assert.deepEqual([response.exitCode, payload.code, payload.remediation], [2, code, remediation]);
    assert.deepEqual(await targetHashes(target, generatedTargets), files);
  };

  // Junto a una transacción más antigua con el journal roto, tampoco se revierte la incompleta.
  await writeRelative(target, `${relativeRoot}/0-rota/journal.json`, "{");
  await stopped("OPSX_TRANSACTION_CORRUPT", opsxAdvice("0-rota"));
  await rm(path.join(target, relativeRoot, "0-rota"), { recursive: true });

  for (const broken of [
    '{"id":"',
    "null",
    JSON.stringify({ command: "opsx-adapt", id: transactionId, schemaVersion: "1.0.0", status: "completed" }),
  ]) {
    await writeRelative(target, journal, broken);
    await stopped("OPSX_TRANSACTION_CORRUPT", opsxAdvice(transactionId));
    assert.equal(await transactionAdvice(target), opsxAdvice(transactionId));
  }

  // Con el journal sano tampoco se puede revertir una copia dañada ni un archivo editado: mismo consejo.
  await writeRelative(target, journal, valid);
  const changed = generatedTargets.find((relative) => partial[relative] !== beforeTargets[relative]);
  const { backup } = JSON.parse(valid).operations.find((operation) => operation.target === changed);
  await writeRelative(target, backup, "copia dañada");
  await stopped("OPSX_BACKUP_INVALID", opsxAdvice(transactionId));
  const halfway = await readFile(path.join(target, changed), "utf8");
  await rm(path.join(target, changed));
  assert.equal(parseJson(await runInstalled(target, "opsx-adapt"), "opsx-adapt con uno borrado").code, "OPSX_ROLLBACK_CONFLICT");
  await writeRelative(target, changed, `${halfway}\nMi nota.\n`);
  await stopped("OPSX_ROLLBACK_CONFLICT", `${opsxAdvice(transactionId)} Su edición se conserva.`);

  const folder = `${relativeRoot}/${transactionId}`;
  await rename(path.join(target, folder), path.join(target, "apartada"));
  assertSuccessfulConstructor(await runInstalled(target, "opsx-adapt"), "la misma orden tras el consejo");
  assert.match(await readFile(path.join(target, changed), "utf8"), /\nMi nota\.\n/);
  assert.deepEqual(await temporaries(target), []);
  assertSuccessfulConstructor(await runInstalled(target, "opsx-check"), "opsx-check tras seguir el consejo");

  await rm(path.join(target, relativeRoot), { recursive: true });
  await writeRelative(target, relativeRoot, "no es una carpeta");
  assert.match(await transactionAdvice(target), /^Compruebe que \S+ sea una carpeta/);
});

test("upgrade es determinista, preserva deuda y admite rollback explícito", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("upgrade-deterministic");
  const previousVersion = "0.0.9";
  await setInstalledRelease(target, previousVersion);
  await writeRelative(
    target,
    ".project-os/debt/assessments/existing.json",
    '{"fixture":"must-remain-byte-identical"}\n',
  );
  const debtTargets = [
    ".project-os/debt/assessments/existing.json",
    ".project-os/debt/config.json",
    ".project-os/debt/registry.json",
  ];
  const debtBefore = await targetHashes(target, debtTargets);
  const beforeCheck = await exactSnapshot(target);

  const firstCheck = await runInstalled(target, "upgrade", ["--check"]);
  const firstPayload = parseJson(firstCheck, "upgrade --check inicial");
  assert.equal(firstCheck.exitCode, 1);
  assert.equal(firstPayload.status, "DRIFT");
  assert.equal(firstPayload.targetVersion, CONSTRUCTOR_VERSION);
  assert.equal(firstPayload.mutationPerformed, false);
  assert.deepEqual(await exactSnapshot(target), beforeCheck);

  const secondCheck = await runInstalled(target, "upgrade", ["--check"]);
  const secondPayload = parseJson(secondCheck, "segundo upgrade --check");
  assert.equal(secondCheck.exitCode, 1);
  assert.deepEqual(secondPayload.plan, firstPayload.plan);
  assert.deepEqual(await exactSnapshot(target), beforeCheck);

  const applied = await runInstalled(target, "upgrade", ["--apply"]);
  const appliedPayload = parseJson(applied, "upgrade --apply");
  assertSuccessfulConstructor(applied, "upgrade --apply");
  assert.equal(appliedPayload.status, "APPLIED");
  assert.ok(appliedPayload.transaction.transactionId);
  assert.equal(appliedPayload.rollback, `npx --yes create-project-engineering-os@${CONSTRUCTOR_VERSION} rollback --target . --transaction ${appliedPayload.transaction.transactionId}`);
  assert.equal(
    (await readJson(path.join(target, "package.json")))
      .devDependencies["create-project-engineering-os"],
    CONSTRUCTOR_VERSION,
  );
  assert.equal(
    (await readJson(path.join(target, "package-lock.json")))
      .packages["node_modules/create-project-engineering-os"].version,
    CONSTRUCTOR_VERSION,
  );
  assert.equal((await readJson(path.join(target, stateRelative))).packageVersion, CONSTRUCTOR_VERSION);
  assert.deepEqual(await targetHashes(target, debtTargets), debtBefore);

  const stateAfterUpgrade = await readJson(path.join(target, stateRelative));
  const baselineState = await readJson(path.join(baselineRoot, stateRelative));
  for (const relative of ["package.json", "package-lock.json"]) {
    assert.equal(stateAfterUpgrade.files[relative].owner, "project");
    assert.equal(
      stateAfterUpgrade.files[relative].source,
      baselineState.files[relative].source,
    );
    assert.equal(
      stateAfterUpgrade.files[relative].sourceHash,
      baselineState.files[relative].sourceHash,
    );
  }
  const syncConverged = await runInstalled(target, "sync", ["--check"]);
  assertSuccessfulConstructor(syncConverged, "sync --check después de upgrade");
  assert.equal(parseJson(syncConverged, "sync tras upgrade").status, "IN_SYNC");
  assert.equal(
    parseJson(syncConverged, "sync tras upgrade").plan.summary.stateUpdate,
    false,
  );

  const converged = await runInstalled(target, "upgrade", ["--check"]);
  assertSuccessfulConstructor(converged, "upgrade --check convergente");
  assert.equal(parseJson(converged, "upgrade convergente").status, "IN_SYNC");

  const rolledBack = await runInstalled(
    target,
    "rollback",
    ["--transaction", appliedPayload.transaction.transactionId],
  );
  assertSuccessfulConstructor(rolledBack, "rollback de upgrade");
  assert.equal(
    (await readJson(path.join(target, "package.json")))
      .devDependencies["create-project-engineering-os"],
    previousVersion,
  );
  assert.equal((await readJson(path.join(target, stateRelative))).packageVersion, previousVersion);
  assert.deepEqual(await targetHashes(target, debtTargets), debtBefore);
});

test("npm install no es deriva para upgrade, que en package.json y el lock solo cambia su versión", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("upgrade-after-npm-install");
  const self = "node_modules/create-project-engineering-os";
  const [manifestPath, lockPath] = ["package.json", "package-lock.json"].map((relative) => path.join(target, relative));
  // Como los deja npm: otro orden de claves, la sangría del proyecto, lo que instaló y el integrity de cada paquete.
  const npmInstall = async () => {
    const { devDependencies, ...manifest } = await readJson(manifestPath);
    await writeFile(manifestPath, `${JSON.stringify({ ...manifest, devDependencies, dependencies: { propia: "1.0.0" } }, null, 4)}\n`);
    const { packages, ...lock } = await readJson(lockPath);
    packages[self].integrity = "sha512-registro";
    await writeFile(lockPath, `${JSON.stringify({ packages: { ...packages, "node_modules/propia": { version: "1.0.0" } }, ...lock }, null, 4)}\n`);
  };
  await npmInstall();
  // Y lo que alguien dejó escrito en una sola línea.
  await writeFile(manifestPath, (await readFile(manifestPath, "utf8")).replace("{", '{\n    "files": ["dist"],'));
  const check = await runInstalled(target, "upgrade", ["--check"]);
  assertSuccessfulConstructor(check, "upgrade --check tras npm install");
  assert.equal(parseJson(check, "upgrade --check tras npm install").status, "IN_SYNC");

  await setInstalledRelease(target, "0.0.9");
  await npmInstall();
  const [manifest, lock] = [await readFile(manifestPath, "utf8"), await readJson(lockPath)];
  assertSuccessfulConstructor(await runInstalled(target, "upgrade", ["--apply"]), "upgrade --apply tras npm install");
  assert.equal(await readFile(manifestPath, "utf8"), manifest.replace('"0.0.9"', `"${CONSTRUCTOR_VERSION}"`));
  const updated = await readJson(lockPath);
  assert.equal(updated.packages[self].version, CONSTRUCTOR_VERSION);
  assert.equal(updated.packages[self].integrity, undefined, "ese integrity era de la versión anterior");
  assert.equal(updated.packages[""].devDependencies["create-project-engineering-os"], CONSTRUCTOR_VERSION);
  for (const { packages } of [lock, updated]) { delete packages[self]; delete packages[""].devDependencies; }
  assert.equal(JSON.stringify(updated), JSON.stringify(lock));
});

// Los dos archivos tal como los dejó la 1.0.0 publicada, con los comandos de OpenSpec ya adaptados.
async function prepareFormerSeeds(name) {
  const { generatedTargets, target } = await prepareOpsxFixture(name);
  const state = await readJson(path.join(target, stateRelative));
  const seeds = { "openspec/config.yaml": "config.yaml", ".project-os/openspec-ownership.json": "openspec-ownership.json" };
  for (const [relative, fixture] of Object.entries(seeds)) {
    const content = (await readFile(path.join(packageRoot, "test/fixtures/seeds-1.0.0", fixture), "utf8")).replaceAll("\r\n", "\n");
    await writeRelative(target, relative, content);
    state.files[relative].hash = state.files[relative].sourceHash = hash(Buffer.from(content));
  }
  await writeRelative(target, stateRelative, JSON.stringify(state));
  assertSuccessfulConstructor(await runInstalled(target, "opsx-adapt"), "opsx-adapt de 1.0.0");
  const asksFor = async () => {
    const texts = await Promise.all([...Object.keys(seeds), ...generatedTargets].map(async (relative) => (
      [relative, await readFile(path.join(target, relative), "utf8")]
    )));
    return texts.filter(([, text]) => /TLDR|brownfield|readiness\.json/.test(text)).map(([relative]) => relative);
  };
  return { asksFor, target };
}

test("upgrade renueva las semillas intactas de 1.0.0 que piden lo retirado y rollback las devuelve", { timeout: 120_000 }, async () => {
  const { asksFor, target } = await prepareFormerSeeds("upgrade-former-seeds");
  const config = path.join(target, "openspec/config.yaml");
  const former = await readFile(config, "utf8");
  // Un clon de Windows cambia los fines de línea sin que nadie lo haya editado.
  await writeFile(config, former.replaceAll("\n", "\r\n"));
  await writeRelative(target, ".claude/skills/propia/SKILL.md", 'mv "<changeRoot>" archivo\n');
  const before = await asksFor();
  assert.ok(before.includes("openspec/config.yaml") && before.includes(".claude/commands/opsx/propose.md"));

  const planned = parseJson(await runInstalled(target, "upgrade", ["--check"]), "upgrade --check con semillas de 1.0.0").plan;
  const applied = parseJson(await runInstalled(target, "upgrade", ["--apply"]), "upgrade con semillas de 1.0.0");
  assert.equal(applied.notices.length, 1);
  assert.match(applied.notices[0], /\.claude\/skills\/propia\/SKILL\.md\. No los toqué/);
  // Lo que cambia sin estar en el plan cabe en los patrones que anuncia el check.
  const announced = planned.externalOwnership.generatedGlobs.map((glob) => new RegExp(`^${glob.replaceAll(".", "\\.").replaceAll("*", "[^/]+")}$`));
  const updates = ({ operations }) => operations.filter(({ operation }) => operation === "update").map(({ target: file }) => file);
  const extra = updates(applied.plan).filter((file) => !updates(planned).includes(file));
  assert.ok(extra.length > 0);
  assert.deepEqual(extra.filter((file) => !announced.some((pattern) => pattern.test(file))), []);
  assert.deepEqual(await asksFor(), []);
  assert.ok(applied.plan.operations.some(({ operation, target: file }) => operation === "update" && file === ".claude/commands/opsx/propose.md"));
  assert.equal((await readJson(path.join(target, stateRelative))).files["openspec/config.yaml"].owner, "project");
  assertSuccessfulConstructor(await runInstalled(target, "opsx-check"), "opsx-check tras upgrade");
  assertSuccessfulConstructor(await runInstalled(target, "sync", ["--check"]), "sync --check tras upgrade");
  assertSuccessfulConstructor(await runInstalled(target, "upgrade", ["--check"]), "upgrade --check convergente");

  const rolledBack = await runInstalled(target, "rollback", ["--transaction", applied.transaction.transactionId]);
  assertSuccessfulConstructor(rolledBack, "rollback de las semillas");
  assert.deepEqual(await asksFor(), before);
  assertSuccessfulConstructor(await runInstalled(target, "opsx-check"), "opsx-check tras rollback");
});

test("upgrade reanudado también pone al día los comandos de OpenSpec", { timeout: 120_000 }, async () => {
  const { asksFor, target } = await prepareFormerSeeds("upgrade-former-seeds-resume");
  const planned = parseJson(await runInstalled(target, "upgrade", ["--check"]), "upgrade --check con semillas de 1.0.0").plan.operations
    .filter(({ operation }) => !/^(?:noop|preserve)/.test(operation));
  const contract = ".project-os/openspec-ownership.json";
  const interrupted = await runInstalled(target, "upgrade", ["--apply", "--inject-failure-after", String(planned.length)]);
  assert.equal(parseJson(interrupted, "upgrade interrumpido").code, "INJECTED_FAILURE");
  assert.ok(!(await asksFor()).includes(contract), "el corte llega después de cambiar el contrato");
  assert.ok((await asksFor()).includes(".claude/commands/opsx/propose.md"));

  const resumed = await runInstalled(target, "upgrade", ["--apply"]);
  assertSuccessfulConstructor(resumed, "upgrade reanudado con semillas de 1.0.0");
  assert.equal(parseJson(resumed, "upgrade reanudado con semillas de 1.0.0").transaction.resumed, true);
  assert.deepEqual(await asksFor(), []);
  assertSuccessfulConstructor(await runInstalled(target, "opsx-check"), "opsx-check tras reanudar");
});

test("upgrade no toca una semilla editada y dice al final qué quitarle", { timeout: 120_000 }, async () => {
  const { target } = await prepareFormerSeeds("upgrade-edited-seeds");
  await append(target, "openspec/config.yaml", "# mío\n");
  await rm(path.join(target, "node_modules/@fission-ai"), { recursive: true });
  const edited = await readFile(path.join(target, "openspec/config.yaml"), "utf8");
  const text = (await run(process.execPath, [sourceCli, "upgrade", "--target", target, "--apply"], { cwd: target })).stdout.trim().split("\n").slice(-2);
  assert.equal(await readFile(path.join(target, "openspec/config.yaml"), "utf8"), edited);
  assert.match(text[0], /^Falta un paso: openspec\/config\.yaml .*línea 20 \(TLDR\.md, brownfield-baseline\.md, readiness metadata\); línea 21 \(Do not propose before [^)]*--issue <number>`\)\./);
  assert.match(text[1], /^Falta un paso: .*`npx --yes create-project-engineering-os@\S+ opsx-adapt --target \.`\.$/);

  // Al quitar esas reglas deja de avisar, aunque el resto siga siendo distinto.
  await writeRelative(target, "openspec/config.yaml", edited.split("\n").filter((line) => !/TLDR|Do not propose before/.test(line)).join("\n"));
  assert.deepEqual(parseJson(await runInstalled(target, "upgrade", ["--check"]), "upgrade --check").notices, []);
});

test("upgrade reanuda un fallo parcial sin tocar deuda", { timeout: 120_000 }, async () => {
  const target = await cloneBaseline("upgrade-resume");
  await setInstalledRelease(target, "0.0.9");
  const debtTargets = [
    ".project-os/debt/config.json",
    ".project-os/debt/registry.json",
  ];
  const debtBefore = await targetHashes(target, debtTargets);

  const interrupted = await runInstalled(
    target,
    "upgrade",
    ["--apply", "--inject-failure-after", "1"],
  );
  const interruptedPayload = parseJson(interrupted, "upgrade interrumpido");
  assert.equal(interrupted.exitCode, 3);
  assert.equal(interruptedPayload.code, "INJECTED_FAILURE");

  const resumed = await runInstalled(target, "upgrade", ["--apply"]);
  const resumedPayload = parseJson(resumed, "upgrade reanudado");
  assertSuccessfulConstructor(resumed, "upgrade reanudado");
  assert.equal(resumedPayload.status, "APPLIED");
  assert.equal(resumedPayload.transaction.resumed, true);
  assert.deepEqual(await targetHashes(target, debtTargets), debtBefore);

  const check = await runInstalled(target, "upgrade", ["--check"]);
  assertSuccessfulConstructor(check, "upgrade tras reanudación");
  assert.equal(parseJson(check, "upgrade tras reanudación").status, "IN_SYNC");
});

test("upgrade rechaza colisiones y estados futuros antes de escribir", { timeout: 120_000 }, async () => {
  const collisionTarget = await cloneBaseline("upgrade-collision");
  await setInstalledRelease(collisionTarget, "0.0.9");
  const packagePath = path.join(collisionTarget, "package.json");
  const manifest = await readJson(packagePath);
  manifest.devDependencies["create-project-engineering-os"] = "0.4.0";
  await writeFile(packagePath, `${JSON.stringify(manifest, null, 2)}\n`);
  const beforeCollision = await exactSnapshot(collisionTarget);

  const collision = await runInstalled(collisionTarget, "upgrade", ["--apply"]);
  const collisionPayload = parseJson(collision, "upgrade con colisión");
  assert.equal(collision.exitCode, 2);
  assert.equal(collisionPayload.code, "UPGRADE_DEPENDENCY_COLLISION");
  assert.deepEqual(await exactSnapshot(collisionTarget), beforeCollision);

  const futureTarget = await cloneBaseline("upgrade-future");
  const futureStatePath = path.join(futureTarget, stateRelative);
  const futureState = await readJson(futureStatePath);
  futureState.stateFormatVersion = 999;
  await writeFile(futureStatePath, `${JSON.stringify(futureState, null, 2)}\n`);
  const beforeFuture = await exactSnapshot(futureTarget);

  const future = await runInstalled(futureTarget, "upgrade", ["--check"]);
  const futurePayload = parseJson(future, "upgrade con estado futuro");
  assert.equal(future.exitCode, 2);
  assert.equal(futurePayload.code, "STATE_FROM_FUTURE");
  assert.deepEqual(await exactSnapshot(futureTarget), beforeFuture);
});

test("el bootstrap normaliza a LF todos los artefactos de texto instalados", async () => {
  const textExtensions = new Set([
    "",
    ".cjs",
    ".css",
    ".html",
    ".js",
    ".json",
    ".jsx",
    ".md",
    ".mdc",
    ".mjs",
    ".toml",
    ".ts",
    ".tsx",
    ".txt",
    ".yaml",
    ".yml",
  ]);
  const violations = [];

  async function inspect(relative = "") {
    const absolute = path.join(baselineRoot, relative);
    const entries = await readdir(absolute, { withFileTypes: true });
    for (const entry of entries) {
      if (relative === "" && entry.name === ".git") {
        continue;
      }
      const child = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        await inspect(child);
      } else if (entry.isFile()) {
        const extension = path.extname(entry.name).toLowerCase();
        if (textExtensions.has(extension) && (await readFile(path.join(baselineRoot, child))).includes(13)) {
          violations.push(child.split(path.sep).join("/"));
        }
      }
    }
  }

  await inspect();
  assert.deepEqual(violations, []);
});

test("estado futuro se rechaza sin mutación y estado antiguo compatible migra a la versión vigente", { timeout: 120_000 }, async () => {
  const futureTarget = await cloneBaseline("state-future");
  const futureStatePath = path.join(futureTarget, stateRelative);
  const futureState = JSON.parse(await readFile(futureStatePath, "utf8"));
  futureState.stateFormatVersion = 999;
  await writeFile(futureStatePath, `${JSON.stringify(futureState, null, 2)}\n`);
  const beforeFutureCheck = await exactSnapshot(futureTarget);

  const futureResponse = await runInstalled(futureTarget, "sync", ["--check"]);
  const futurePayload = parseJson(futureResponse, "estado futuro");
  assert.equal(futureResponse.exitCode, 2);
  assert.equal(futurePayload.code, "STATE_FROM_FUTURE");
  assert.deepEqual(await exactSnapshot(futureTarget), beforeFutureCheck);

  const legacyTarget = await cloneBaseline("state-compatible-legacy");
  const legacyStatePath = path.join(legacyTarget, stateRelative);
  const legacyState = JSON.parse(await readFile(legacyStatePath, "utf8"));
  legacyState.stateFormatVersion = 0;
  await writeFile(legacyStatePath, `${JSON.stringify(legacyState, null, 2)}\n`);
  const beforeLegacyMigration = await snapshot(legacyTarget);

  const migration = await runInstalled(legacyTarget, "sync");
  const migrationPayload = parseJson(migration, "migración compatible");
  assertSuccessfulConstructor(migration, "migración compatible");
  assert.equal(migrationPayload.status, "APPLIED");
  assert.equal(JSON.parse(await readFile(legacyStatePath, "utf8")).stateFormatVersion, 2);
  const check = await runInstalled(legacyTarget, "sync", ["--check"]);
  assertSuccessfulConstructor(check, "check tras migración");
  assert.equal(parseJson(check, "check tras migración").plan.hasDrift, false);

  const rollback = await runInstalled(legacyTarget, "rollback", [
    "--transaction",
    migrationPayload.transaction.transactionId,
  ]);
  assertSuccessfulConstructor(rollback, "rollback de la migración de estado");
  assert.deepEqual(await snapshot(legacyTarget), beforeLegacyMigration);
  assert.equal(JSON.parse(await readFile(legacyStatePath, "utf8")).stateFormatVersion, 0);
});

test("opsx-check observa el Purpose de las capabilities publicadas y solo cuando existen", { timeout: 180_000 }, async () => {
  const { target } = await prepareOpsxFixture("opsx-spec-purpose");
  const adapted = await runInstalled(target, "opsx-adapt");
  assertSuccessfulConstructor(adapted, "opsx-adapt para el gate de Purpose");

  const purposeChecks = (payload) => payload.checks
    .filter((item) => item.id === "opsx.spec-purpose" || item.id.startsWith("opsx.spec-purpose."));

  // Un repositorio bootstrapeado que aún no archivó nada no tiene árbol de specs. Eso no autoriza un PASS
  // inventado ni justifica un FAIL: no hay capability publicada sobre la que afirmar nada.
  const absent = await runInstalled(target, "opsx-check");
  const absentPayload = parseJson(absent, "opsx-check sin árbol de specs");
  assertSuccessfulConstructor(absent, "opsx-check sin árbol de specs");
  assert.equal(absentPayload.status, "PASS");
  assert.deepEqual(
    purposeChecks(absentPayload).map((item) => [item.id, item.status]),
    [["opsx.spec-purpose", "SKIP"]],
  );

  await mkdir(path.join(target, "openspec", "specs"), { recursive: true });
  const empty = parseJson(await runInstalled(target, "opsx-check"), "opsx-check con árbol vacío");
  assert.equal(empty.status, "PASS");
  assert.deepEqual(
    purposeChecks(empty).map((item) => [item.id, item.status]),
    [["opsx.spec-purpose", "SKIP"]],
  );

  // Un delta de change legítimamente no declara Purpose y debe quedar fuera del gate.
  await writeRelative(
    target,
    "openspec/changes/active/specs/seeded/spec.md",
    "## ADDED Requirements\n\n### Requirement: Something\n\nIt SHALL do something.\n",
  );
  await writeRelative(
    target,
    "openspec/specs/seeded/spec.md",
    [
      "# seeded Specification",
      "",
      "## Purpose",
      "TBD - created by archiving change add-seeded. Update Purpose after archive.",
      "",
      "## Requirements",
      "",
    ].join("\n"),
  );
  await writeRelative(
    target,
    "openspec/specs/redacted/spec.md",
    [
      "# redacted Specification",
      "",
      "## Purpose",
      "Definir el contrato observable de la capacidad publicada.",
      "",
      "## Requirements",
      "",
    ].join("\n"),
  );

  const beforeSeeded = await exactSnapshot(target);
  const seeded = await runInstalled(target, "opsx-check");
  const seededPayload = parseJson(seeded, "opsx-check con texto sembrado");
  assert.equal(seeded.exitCode, 1);
  assert.equal(seededPayload.status, "FAIL");
  assert.equal(seededPayload.mutationPerformed, false);
  assert.deepEqual(await exactSnapshot(target), beforeSeeded);

  const seededCheck = seededPayload.checks.find((item) => item.id === "opsx.spec-purpose.seeded");
  assert.equal(seededCheck.status, "FAIL");
  assert.equal(seededCheck.cause, "purpose-placeholder");
  assert.equal(seededCheck.evidence.path, "openspec/specs/seeded/spec.md");
  assert.match(seededCheck.remediation, /openspec\/specs\/seeded\/spec\.md/);
  assert.match(seededCheck.remediation, /## Purpose/);
  assert.equal(
    seededPayload.checks.find((item) => item.id === "opsx.spec-purpose.redacted").status,
    "PASS",
  );
  assert.equal(
    seededPayload.checks.some((item) => item.id.includes("active")),
    false,
  );

  await writeRelative(
    target,
    "openspec/specs/seeded/spec.md",
    [
      "# seeded Specification",
      "",
      "## Purpose",
      "Definir el contrato observable que la capacidad sembrada gobierna.",
      "",
      "## Requirements",
      "",
    ].join("\n"),
  );
  const redacted = await runInstalled(target, "opsx-check");
  const redactedPayload = parseJson(redacted, "opsx-check tras redactar");
  assertSuccessfulConstructor(redacted, "opsx-check tras redactar");
  assert.equal(redactedPayload.status, "PASS");
  assert.deepEqual(
    purposeChecks(redactedPayload).map((item) => [item.id, item.status]),
    [
      ["opsx.spec-purpose.redacted", "PASS"],
      ["opsx.spec-purpose.seeded", "PASS"],
    ],
  );

  // Una sección ausente y una vacía fallan por separado y no contagian al resto.
  await writeRelative(
    target,
    "openspec/specs/seeded/spec.md",
    "# seeded Specification\n\n## Requirements\n",
  );
  await writeRelative(
    target,
    "openspec/specs/redacted/spec.md",
    "# redacted Specification\n\n## Purpose\n\n## Requirements\n",
  );
  await mkdir(path.join(target, "openspec", "specs", "headless"), { recursive: true });
  const degraded = parseJson(await runInstalled(target, "opsx-check"), "opsx-check degradado");
  assert.equal(degraded.status, "FAIL");
  assert.deepEqual(
    purposeChecks(degraded).map((item) => [item.id, item.status, item.cause]),
    [
      ["opsx.spec-purpose.headless", "FAIL", "spec-unreadable"],
      ["opsx.spec-purpose.redacted", "FAIL", "purpose-empty"],
      ["opsx.spec-purpose.seeded", "FAIL", "purpose-missing"],
    ],
  );

  // Un árbol de specs que existe y no se puede recorrer no autoriza inferir cero capabilities.
  await rm(path.join(target, "openspec", "specs"), { force: true, recursive: true });
  await writeRelative(target, "openspec/specs", "no es un directorio\n");
  const unreadable = parseJson(await runInstalled(target, "opsx-check"), "opsx-check ilegible");
  assert.equal(unreadable.status, "FAIL");
  assert.deepEqual(
    purposeChecks(unreadable).map((item) => [item.id, item.status, item.cause]),
    [["opsx.spec-purpose", "FAIL", "specs-root-unreadable"]],
  );
});

test("un árbol de specs enlazado fuera del repositorio se rechaza antes de leerlo", { timeout: 120_000 }, async (t) => {
  const { target } = await prepareOpsxFixture("opsx-spec-purpose-symlink");
  const outside = path.join(suiteRoot, "opsx-spec-purpose-outside");
  await mkdir(path.join(outside, "leaked-capability"), { recursive: true });
  await writeFile(
    path.join(outside, "leaked-capability", "spec.md"),
    "# leaked\n\n## Purpose\nContenido ajeno al repositorio.\n",
  );

  await mkdir(path.join(target, "openspec"), { recursive: true });
  try {
    await symlink(
      outside,
      path.join(target, "openspec", "specs"),
      process.platform === "win32" ? "junction" : "dir",
    );
  } catch (error) {
    if (["EPERM", "EACCES"].includes(error?.code)) {
      t.skip("El runner no permite crear symlinks/junctions.");
      return;
    }
    throw error;
  }

  const response = await runInstalled(target, "opsx-check");
  const payload = parseJson(response, "opsx-check con specs enlazadas fuera");
  assert.notEqual(response.exitCode, 0);
  assert.equal(payload.code, "SYMLINK_ESCAPE");
  assert.equal(JSON.stringify(payload).includes("leaked-capability"), false);
});
