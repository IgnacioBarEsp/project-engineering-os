import { createHash } from "node:crypto";
import { access, readFile, stat } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import {
  createReport,
  formatHuman,
  formatJson,
  reportExitCode,
  result,
} from "./report.mjs";
import { toolchainRecovery } from "./adoption.mjs";
import { CONSTRUCTOR_VERSION, PACKAGE_NAME, PACKAGE_ROOT } from "./constants.mjs";
import {
  assertNoSymlinkEscape,
  normalizeRelativePath,
  readBoundedFile,
  resolveInside,
} from "./paths.mjs";
import { start } from "../blueprint/core/project-constructor/run.mjs";
import {
  isSupportedNode,
  SUPPORTED_NODE_RANGE,
  supportedNodeRemediation,
  unsupportedNodeCause,
} from "./runtime-support.mjs";
import { matchesInstalledHash } from "./state.mjs";
import { readTransaction, rollbackPending, startedTransactions } from "./transaction.mjs";
import { checkState as checkDebtState } from "./debt/gates.mjs";
import { isConfigured as debtConfigured } from "./debt/store.mjs";
import {
  inspectLocalPackage,
  inspectLocalToolchain,
  PINNED_OPENSPEC_VERSION as OPEN_SPEC_VERSION,
  readProjectManifest,
  resolveLocalToolchain,
} from "../blueprint/core/project-constructor/toolchain.mjs";

const EVIDENCE_SCHEMA_VERSION = "1.0.0";
const PROJECT_RECEIPT = Object.freeze({
  keys: ["schemaVersion", "status", "optIn", "configHash", "issuedAt", "expiresAt", "source", "verification", "renewalCommand"],
  maxAge: 180 * 24 * 60 * 60 * 1000,
  maxBytes: 16 * 1024,
  // Una vista de solo lectura: el doctor la muestra, no la ejecuta.
  command: /^gh project view ([1-9][0-9]{0,8}) --owner ([A-Za-z0-9-]{1,39}) --format json$/,
  source: /^https:\/\/github\.com\/(?:users|orgs)\/([A-Za-z0-9-]{1,39})\/projects\/([1-9][0-9]{0,8})$/,
  secret: /(?:\bBearer\s+\S+|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|sk-[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{16}|\b(?:token|secret|password|api[_-]?key)\s*[=:]\s*\S+)/i,
});
const TECHNICAL_PROFILES = [
  "ui",
  "backend-api",
  "auth-security",
  "data-migration-sync",
  "ai",
  "infra-deploy",
  "library-cli",
];

const SAFE_COMMANDS = Object.freeze({
  nodeVersion: { command: process.execPath, args: ["--version"], timeoutMs: 5_000 },
  npmVersion: {
    command:
      process.platform === "win32"
        ? process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe"
        : "npm",
    args:
      process.platform === "win32"
        ? ["/d", "/s", "/c", "npm --version"]
        : ["--version"],
    timeoutMs: 5_000,
  },
  gitVersion: { command: "git", args: ["--version"], timeoutMs: 5_000 },
  gitRoot: {
    command: "git",
    args: ["rev-parse", "--is-inside-work-tree"],
    timeoutMs: 5_000,
  },
  gitStatus: {
    command: "git",
    args: ["status", "--porcelain=v1", "--untracked-files=normal"],
    timeoutMs: 8_000,
  },
  ghVersion: { command: "gh", args: ["--version"], timeoutMs: 5_000 },
});

async function exists(filePath) {
  try {
    await access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

function sha256(content) {
  return createHash("sha256").update(content).digest("hex");
}

function stableJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function normalizedRelative(target, absolutePath) {
  return path.relative(target, absolutePath).split(path.sep).join("/");
}

function spawnReadOnly(spec, { cwd, env = process.env } = {}) {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const output = ["", ""];
    let running;
    let settled = false;
    let timer;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running?.close();
      resolve({ exitCode: null, ok: false, stderr: output[1], stdout: output[0], timedOut: false, ...payload });
    };
    try {
      running = start(spec.command, spec.args, { cwd, env, signal: controller.signal }, (index, text) => {
        output[index] += text;
      });
    } catch (error) {
      finish({ error: error.code ?? error.name });
      return;
    }
    running.child.on("error", (error) => {
      finish({ error: error.code ?? error.name, timedOut: error.name === "AbortError" });
    });
    running.child.on("close", (exitCode) => {
      finish({ exitCode, ok: exitCode === 0 });
    });
    timer = setTimeout(() => {
      controller.abort();
    }, spec.timeoutMs);
  });
}

async function command(runner, id, cwd) {
  const spec = SAFE_COMMANDS[id];
  if (!spec) {
    throw new Error(`Probe fuera de allowlist: ${id}`);
  }
  return runner(spec, { cwd, id });
}

function installedStateEntries(state) {
  if (Array.isArray(state?.files)) return state.files;
  if (Array.isArray(state?.entries)) return state.entries;
  if (state?.files && typeof state.files === "object") {
    return Object.entries(state.files).map(([target, metadata]) => ({ target, ...metadata }));
  }
  return [];
}

async function checkInstalledHashes(target, state) {
  const mismatches = [];
  const checked = [];
  for (const entry of installedStateEntries(state)) {
    const relative = entry.target ?? entry.path;
    const expected = entry.hash ?? entry.sha256 ?? entry.renderedHash;
    if (!relative || !expected || entry.owner !== "constructor") {
      continue;
    }
    const absolute = path.resolve(target, relative);
    try {
      const content = await readFile(absolute);
      checked.push(relative.split("\\").join("/"));
      if (!matchesInstalledHash(content, expected)) {
        mismatches.push(relative.split("\\").join("/"));
      }
    } catch {
      mismatches.push(relative.split("\\").join("/"));
    }
  }
  return { checked: checked.sort(), mismatches: mismatches.sort() };
}

async function checkHarnessPlan(target) {
  const { runBootstrapOrSync } = await import("./commands.mjs");
  return runBootstrapOrSync({
    targetRoot: target,
    command: "sync",
    check: true,
  });
}

function mcpServers(config) {
  if (Array.isArray(config?.servers)) return config.servers;
  if (config?.servers && typeof config.servers === "object") {
    return Object.entries(config.servers).map(([id, server]) => ({ id, ...server }));
  }
  return [];
}

function containsLiteralSecret(value, key = "") {
  if (Array.isArray(value)) return value.some((entry) => containsLiteralSecret(entry, key));
  if (value && typeof value === "object") {
    return Object.entries(value).some(([childKey, child]) => containsLiteralSecret(child, childKey));
  }
  if (typeof value !== "string") return false;
  if (/\b(?:Bearer\s+[A-Za-z0-9._~+/=-]+|gh[pousr]_[A-Za-z0-9]{16,}|sk-[A-Za-z0-9_-]{12,})\b/i.test(value)) {
    return true;
  }
  const assignment = value.match(
    /\b(?:api[_-]?key|password|secret|token|credential)\s*[=:]\s*([^\s,;]+)/i,
  );
  if (
    assignment
    && !/^(\$\{?[A-Z][A-Z0-9_]*\}?|env:[A-Z][A-Z0-9_]*)$/.test(assignment[1])
  ) {
    return true;
  }
  if (!/(?:token|password|secret|api.?key)/i.test(key)) return false;
  if (/envRefs?$/i.test(key) && /^[A-Z][A-Z0-9_]*$/.test(value)) return false;
  if (key === "secrets" && value === "environment-references-only") return false;
  return !/^(\$\{?[A-Z][A-Z0-9_]*\}?|env:[A-Z][A-Z0-9_]*)$/.test(value);
}

async function readFirstJson(target, candidates) {
  for (const relative of candidates) {
    const value = await readJson(path.join(target, relative));
    if (value) return { value, relative };
  }
  return { value: null, relative: candidates[0] };
}

function activeProfiles(config, profileCatalog) {
  const active =
    config?.activeProfiles ??
    profileCatalog?.active ??
    profileCatalog?.profiles?.filter((profile) => profile.active).map((profile) => profile.id) ??
    [];
  return new Set(active);
}

function profileScripts(catalog, profileId) {
  const entries = Array.isArray(catalog?.profiles) ? catalog.profiles : [];
  const scripts = entries.find((entry) => entry?.id === profileId)?.projectScripts;
  return Array.isArray(scripts) && scripts.length > 0 && scripts.every((name) => typeof name === "string")
    ? scripts
    : null;
}

// npm init escribe un script test que solo falla con este texto; no es una prueba.
function declaresScript(manifest, name) {
  const script = manifest?.scripts?.[name];
  return typeof script === "string" && script.trim() !== "" && !script.includes("no test specified");
}

// Qué escribir cuando falta un comando cuyo contenido no es evidente. Sin nombrar un framework.
const SCRIPT_HINTS = Object.freeze({
  test: 'test: el comando que corre tus pruebas una vez y termina; con el corredor de Node, "node --test".',
  typecheck: "typecheck: el comando de tu lenguaje que revisa los tipos sin generar archivos.",
});

function technicalEvidenceReadCause(error) {
  if (error?.code === "PATH_TRAVERSAL") return "La ruta intenta salir de la raíz del repositorio.";
  if (error?.code === "PATH_INVALID") return "La ruta no es relativa o no usa una forma admitida.";
  if (error?.code === "SYMLINK_ESCAPE") return "La ruta apunta fuera del repositorio mediante un enlace.";
  if (error?.code === "EVIDENCE_SIZE_LIMIT") return "El registro o un artefacto excede el límite de lectura.";
  if (error?.code === "EVIDENCE_NOT_REGULAR") return "La referencia no es un archivo regular.";
  return "El registro o uno de sus artefactos no se pudo leer de forma segura.";
}

async function readBoundedRootFile(target, relativePath, maxBytes, label) {
  const normalized = normalizeRelativePath(relativePath, label);
  if (normalized !== relativePath) {
    const error = new Error("La ruta debe usar una forma relativa canónica.");
    error.code = "PATH_TRAVERSAL";
    throw error;
  }
  await assertNoSymlinkEscape(target, normalized);
  const absolutePath = resolveInside(target, normalized, label);
  try {
    return await readBoundedFile(absolutePath, maxBytes, label);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

const canonicalTime = (value) => {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : null;
};

/** Qué tiene mal el recibo del Project del repositorio de PEOS, o null. Que coincida y no esté vencido ya se miró. */
function projectReceiptProblem(receipt) {
  const { command, keys, maxAge, secret, source } = PROJECT_RECEIPT;
  if (Object.keys(receipt).length !== keys.length || keys.some((key) => !Object.hasOwn(receipt, key)) || receipt.optIn !== true) {
    return "El recibo no tiene exactamente los campos fijos con optIn=true.";
  }
  const [, owner, number] = String(receipt.source).match(source) ?? [];
  if (!owner) return "La fuente del recibo no es una URL de GitHub Project permitida.";
  const { verification } = receipt;
  if (typeof verification !== "string" || verification.trim() === "" || verification.length > 512 || secret.test(verification)) {
    return "El detalle de verificación está vacío, excede el límite o parece contener un secreto.";
  }
  const view = String(receipt.renewalCommand).match(command);
  if (!view) return "El comando de renovación debe ser una vista fija y read-only de GitHub Project.";
  if (view[1] !== number || view[2] !== owner) {
    return "La URL fuente y el comando de renovación deben referirse al mismo owner y Project.";
  }
  const [issued, expires] = [canonicalTime(receipt.issuedAt), canonicalTime(receipt.expiresAt)];
  return issued === null || expires === null || issued > Date.now() || expires <= issued || expires - issued > maxAge
    ? "Las fechas deben ser UTC canónicas, no futuras y con vigencia máxima de 180 días."
    : null;
}

async function evidenceReceipt(target, name, expectedConfigHash, { maxBytes, canonicalOnly = false } = {}) {
  const candidates = [`.project-os/evidence/${name}.json`];
  if (!canonicalOnly) candidates.push(`.project-constructor/evidence/${name}.json`);
  let relative = candidates[0];
  for (const candidate of candidates) {
    if (await exists(path.join(target, candidate))) { relative = candidate; break; }
  }
  let receipt;
  if (maxBytes !== undefined) {
    try {
      const bytes = await readBoundedRootFile(target, relative, maxBytes, `recibo ${name}`);
      if (bytes === null) return { state: "missing", relative };
      receipt = JSON.parse(bytes.toString("utf8"));
    } catch (error) {
      return {
        state: "invalid",
        relative,
        cause: technicalEvidenceReadCause(error) ?? "El recibo no contiene JSON legible.",
      };
    }
  } else {
    receipt = await readJson(path.join(target, relative));
  }
  if (!receipt) {
    if (await exists(path.join(target, relative))) return { state: 'invalid', relative, cause: 'El recibo no contiene JSON legible.' };
    return { state: "missing", relative };
  }
  if (receipt.schemaVersion !== EVIDENCE_SCHEMA_VERSION) {
    return {
      state: "invalid",
      relative,
      cause: `schemaVersion debe ser ${EVIDENCE_SCHEMA_VERSION}.`,
    };
  }
  if (receipt.configHash !== expectedConfigHash) {
    return { state: "invalid", outdated: true, relative, cause: "El hash de configuración no coincide." };
  }
  if (receipt.expiresAt) {
    const expiresAt = Date.parse(receipt.expiresAt);
    if (!Number.isFinite(expiresAt)) {
      return { state: "invalid", relative, cause: "expiresAt no contiene una fecha válida." };
    }
    if (expiresAt <= Date.now()) {
      return { state: "invalid", relative, cause: "La evidencia está vencida." };
    }
  }
  if (receipt.status !== "PASS") {
    return { state: "invalid", relative, cause: "La evidencia no contiene un PASS explícito." };
  }
  return { state: "valid", relative, ...(maxBytes === undefined ? {} : { document: receipt }) };
}

function receiptResult({
  id,
  profile,
  label,
  receipt,
  missingStatus = "SKIP",
}) {
  if (receipt.state === "valid") {
    return result({
      id,
      profile,
      status: "PASS",
      summary: `${label} demostrado por evidencia vigente`,
      cause: "El recibo coincide con la configuración actual y declara PASS.",
      remediation: "Renueva el smoke opt-in cuando cambie la configuración o venza la evidencia.",
      evidence: { receipt: receipt.relative },
    });
  }
  if (receipt.state === "invalid") {
    return result({
      id,
      profile,
      status: "FAIL",
      summary: `${label} tiene evidencia inválida`,
      cause: receipt.cause,
      remediation: "Ejecuta manualmente el smoke read-only separado y aporta un recibo vigente y redactado.",
      evidence: { receipt: receipt.relative },
    });
  }
  return result({
    id,
    profile,
    status: missingStatus,
    summary: `${label} no ejecutado por el doctor`,
    cause: "No existe evidencia opt-in vigente; la configuración por sí sola no prueba operación.",
    remediation: receipt.outdated
      ? `El recibo guardado no dice que sea de este workflow. Borra ${receipt.relative} o guarda uno nuevo.`
      : "Usa el runbook para ejecutar el smoke read-only separado y guardar su recibo redactado.",
    evidence: { expectedReceipt: receipt.relative },
  });
}

async function inspectTransactionJournals(target) {
  const relativeRoot = ".project-constructor/transactions";
  const corrupt = [];
  const incomplete = [];
  let ids;
  try {
    ids = await startedTransactions(target);
  } catch {
    return {
      corrupt: [`${relativeRoot}: unreadable`],
      incomplete,
      journalCount: 0,
    };
  }

  let remediation;
  for (const id of ids) {
    const journal = await readTransaction(target, id).catch((error) => {
      remediation ??= error.remediation;
      return null;
    });
    if (["applying", "failed"].includes(journal?.status) || (journal && await rollbackPending(target, journal))) {
      incomplete.push(id);
    } else if (!["completed", "rolled-back", "rolling-back"].includes(journal?.status)) {
      corrupt.push(`${relativeRoot}/${id}/journal.json`);
    }
  }
  return { corrupt, incomplete, journalCount: ids.length, remediation };
}

export async function collectDoctorReport({
  target,
  env = process.env,
  runner = spawnReadOnly,
  parityChecker = checkHarnessPlan,
} = {}) {
  if (!target) throw new TypeError("doctor requiere target");
  const root = path.resolve(target);
  const results = [];

  const nodeResponse = await command(runner, "nodeVersion", root);
  const nodeVersion = nodeResponse.stdout.trim();
  results.push(
    result({
      id: "runtime.node",
      status: nodeResponse.ok && isSupportedNode(nodeVersion) ? "PASS" : "FAIL",
      summary: "Runtime Node compatible con el núcleo",
      cause:
        nodeResponse.ok && isSupportedNode(nodeVersion)
          ? `Node ${nodeVersion} satisface ${SUPPORTED_NODE_RANGE}.`
          : nodeResponse.ok
            ? unsupportedNodeCause(nodeVersion)
            : `Node no está disponible. ${unsupportedNodeCause('desconocido')}`,
      remediation: supportedNodeRemediation(),
      evidence: { version: nodeVersion || "no disponible" },
    }),
  );

  const npmResponse = await command(runner, "npmVersion", root);
  results.push(
    result({
      id: "runtime.package-manager",
      status: npmResponse.ok ? "PASS" : "FAIL",
      summary: "Package manager npm disponible",
      cause: npmResponse.ok ? "npm respondió al probe de versión." : "npm no respondió al probe read-only.",
      remediation: "Restaura npm desde la misma distribución de Node; no uses el doctor para instalarlo.",
      evidence: { version: npmResponse.stdout.trim() || "no disponible" },
    }),
  );

  let rootPackage;
  try { rootPackage = readProjectManifest(root); }
  catch { rootPackage = null; }
  const governance = await readJson(path.join(root, '.project-os/repository-governance.json'));
  const upstream = governance?.repositoryKind === 'upstream' && rootPackage?.name === PACKAGE_NAME;
  let location, packageJson, packageLock, toolchainError;
  try {
    location = resolveLocalToolchain(root);
    ({ manifest: packageJson, lockfile: packageLock } = inspectLocalToolchain(location));
  } catch (error) { toolchainError = error.message; }
  const inspectEngineeringPackage = (name, version) => {
    if (toolchainError) return { ok: false, reasons: [toolchainError] };
    try { return inspectLocalPackage(location, name, version); }
    catch (error) { return { ok: false, reasons: [error.message] }; }
  };
  const recovery = toolchainRecovery(root);
  const foreign = location && location.manager !== "npm";
  const lockMatchesPackage =
    packageJson &&
    (foreign || (packageLock &&
    packageJson.name === packageLock.name &&
    Number.isInteger(packageLock.lockfileVersion)));
  results.push(
    result({
      id: "dependencies.lockfile",
      status: lockMatchesPackage ? "PASS" : "FAIL",
      summary: "Lockfile reproducible presente",
      cause: lockMatchesPackage
        ? foreign ? `El lock es de ${location.manager}: lo revisa ${location.manager}, no PEOS.` : `package-lock.json lockfileVersion ${packageLock.lockfileVersion} corresponde al paquete.`
        : toolchainError ?? "Falta package.json/package-lock.json coherente en la ubicación seleccionada.",
      remediation: recovery,
      evidence: { lockfileVersion: packageLock?.lockfileVersion ?? "ausente", location: location?.relative ?? "inválida" },
    }),
  );

  const gitRoot = await command(runner, "gitRoot", root);
  results.push(
    result({
      id: "git.repository",
      status: gitRoot.ok && gitRoot.stdout.trim() === "true" ? "PASS" : "FAIL",
      summary: "Destino bajo control de Git",
      cause:
        gitRoot.ok && gitRoot.stdout.trim() === "true"
          ? "git rev-parse confirmó el repositorio."
          : "El destino no es un repositorio Git válido.",
      remediation: "Inicializa o restaura Git manualmente antes del bootstrap.",
      evidence: { isWorkTree: gitRoot.stdout.trim() === "true" },
    }),
  );
  const gitStatus = await command(runner, "gitStatus", root);
  const changedPaths = gitStatus.ok
    ? gitStatus.stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => line.slice(3).split("\\").join("/"))
        .sort()
    : [];
  results.push(
    result({
      id: "git.working-tree",
      status: !gitStatus.ok ? "FAIL" : changedPaths.length === 0 ? "PASS" : "WARN",
      summary: changedPaths.length === 0 ? "Working tree clasificado y limpio" : "Working tree contiene cambios",
      cause: !gitStatus.ok
        ? "Git no pudo clasificar el working tree."
        : changedPaths.length === 0
          ? "No hay cambios reportados por Git."
          : "Los cambios deben clasificarse antes de iniciar un change que se superponga.",
      remediation: "Conserva, aísla o registra los cambios manualmente; el doctor no limpia ni revierte archivos.",
      evidence: { paths: changedPaths },
    }),
  );

  const openSpec = inspectEngineeringPackage("@fission-ai/openspec", OPEN_SPEC_VERSION);
  const openSpecHealthy = openSpec.ok;
  results.push(
    result({
      id: "sdd.openspec-local",
      status: openSpecHealthy ? "PASS" : "FAIL",
      summary: "OpenSpec local fijado y resuelto",
      cause: openSpecHealthy
        ? `Manifiesto, lockfile, instalación y entrada local resuelven OpenSpec ${OPEN_SPEC_VERSION} en ${location.relative}.`
        : `OpenSpec local exacto no está demostrado: ${openSpec.reasons.join('; ')}.`,
      remediation: `${recovery} Nunca uses una CLI global ni @latest.`,
      evidence: {
        manifest: openSpec.declared ?? "ausente",
        lockfile: openSpec.locked ?? "ausente",
        installed: openSpec.installed?.version ?? "ausente",
        entryPresent: openSpec.entryPresent ?? false,
        location: location?.relative ?? "inválida",
      },
    }),
  );

  const state = await readJson(path.join(root, ".project-constructor", "state.json"));
  const core = inspectEngineeringPackage(PACKAGE_NAME, CONSTRUCTOR_VERSION);
  const duplicateSources = [];
  for (const relative of [
    ".project-constructor/runtime",
    "tools/project-constructor",
    "tools/debt-control",
  ]) {
    if (await exists(path.join(root, relative))) duplicateSources.push(relative);
  }
  const releaseHealthy =
    state?.packageName === PACKAGE_NAME
    && state?.packageVersion === CONSTRUCTOR_VERSION
    && core.ok
    && duplicateSources.length === 0;
  results.push(
    result({
      id: "release.identity",
      profile: "harness-tooling",
      status: releaseHealthy ? "PASS" : "FAIL",
      summary: releaseHealthy
        ? "Release exacta instalada sin source duplicado"
        : "La identidad del paquete no coincide o existe un runtime duplicado",
      cause: releaseHealthy
        ? `${PACKAGE_NAME}@${CONSTRUCTOR_VERSION} coincide en state, manifest, lockfile, instalación y entrada local en ${location.relative}.`
        : `State, manifest, lockfile, instalación y entrada local deben fijar la misma release. ${core.reasons.join('; ')}`,
      remediation:
        `${recovery} Debe quedar ${PACKAGE_NAME}@${CONSTRUCTOR_VERSION}. Retira copias solo mediante un upgrade/PR reversible.`,
      evidence: {
        declared: core.declared ?? "ausente",
        installed: core.installed?.version ?? "ausente",
        locked: core.locked ?? "ausente",
        entryPresent: core.entryPresent ?? false,
        location: location?.relative ?? "inválida",
        stateName: state?.packageName ?? "ausente",
        stateVersion: state?.packageVersion ?? "ausente",
        duplicateSources,
      },
    }),
  );

  let debtState;
  try {
    debtState = checkDebtState({ root });
  } catch (error) {
    debtState = { internalError: error instanceof Error ? error.message : String(error) };
  }
  const debtFailures = debtState?.checks?.filter(
    (entry) => entry.status === "FAIL" && !entry.id.startsWith("plan-"),
  ) ?? [];
  const pausedPlans = debtState?.evaluation?.pausedPlans ?? [];
  const debtHealthy = !debtState?.internalError && debtFailures.length === 0;
  results.push(
    result({
      id: "debt.health",
      profile: "harness-tooling",
      status: !debtHealthy ? "FAIL" : !debtConfigured(root) ? "SKIP" : pausedPlans.length > 0 ? "WARN" : "PASS",
      summary: !debtHealthy
        ? "El estado local de deuda es inválido o incompleto"
        : !debtConfigured(root) ? "El motor de deuda no está configurado"
        : pausedPlans.length > 0
          ? "El registro es válido y contiene planes pausados"
          : "El registro de deuda es válido",
      cause: !debtConfigured(root) ? "El motor de deuda no está configurado; no se ha verificado salud de deuda." : debtState?.internalError
        ?? (debtFailures.length > 0
          ? debtFailures.map((entry) => entry.summary).join("; ")
          : pausedPlans.length > 0
            ? `Pausas gobernadas: ${pausedPlans.join(", ")}.`
            : "Policy, registry y assessments son coherentes; el check fue read-only."),
      remediation: !debtHealthy
        ? "Ejecuta project-os debt check --json y corrige o restaura el estado; el doctor no captura ni repara."
        : pausedPlans.length > 0
          ? "Usa project-os debt handoff para ejecutar el saneamiento trazable."
          : "Ninguna.",
      evidence: {
        failedChecks: debtFailures.map((entry) => entry.id),
        pausedPlans,
      },
    }),
  );
  const debtGithubMode = debtState?.config?.github?.mode ?? "unconfigured";
  results.push(
    result({
      id: "debt.github",
      profile: "harness-tooling",
      status: debtGithubMode === "off" ? "SKIP" : debtHealthy ? "WARN" : "FAIL",
      summary: debtGithubMode === "off"
        ? "Sincronización GitHub de deuda desactivada"
        : "El doctor no ejecuta sincronización GitHub",
      cause: debtGithubMode === "off"
        ? "La política local declara github.mode=off."
        : `Modo configurado: ${debtGithubMode}; configuración no demuestra autenticación ni sync.`,
      remediation: debtGithubMode === "off"
        ? "Ninguna; cambia la política mediante una decisión del consumidor si necesita integración."
        : "Ejecuta project-os debt sync de forma explícita y aporta evidencia; el doctor no autentica ni crea issues.",
      evidence: { mode: debtGithubMode },
    }),
  );
  const stateHashes = state ? await checkInstalledHashes(root, state) : { checked: [], mismatches: ["state.json"] };
  let parity;
  let parityError = null;
  try {
    parity = await parityChecker(root);
  } catch (error) {
    parityError = error instanceof Error ? error.message : String(error);
  }
  const parityHealthy =
    parityError === null &&
    parity?.exitCode === 0 &&
    parity?.plan?.hasDrift === false &&
    stateHashes.checked.length > 0 &&
    stateHashes.mismatches.length === 0;
  results.push(
    result({
      id: "harness.parity",
      profile: "harness-tooling",
      status: parityHealthy ? "PASS" : "FAIL",
      summary: "Fuente canónica y espejos administrados están en paridad",
      cause: parityHealthy
        ? "El plan read-only produjo cero drift y los hashes constructor-owned coinciden."
        : parityError ?? "Falta estado comprobable, el plan detectó drift o un hash administrado no coincide.",
      remediation: "Ejecuta `npm run project-os:sync:check` para ver qué archivos cambiaron, y con `-- --diff` su contenido; resuelve fuentes o colisiones y después ejecuta sync explícitamente.",
      evidence: {
        checked: stateHashes.checked,
        mismatches: stateHashes.mismatches,
        planSummary: parity?.plan?.summary ?? "no disponible",
      },
    }),
  );

  const profileData = await readFirstJson(root, [
    ".project-os/profiles.json",
    ".project-os/profiles/catalog.json",
  ]);
  const config = location?.configuration ?? null;
  const catalogReadable = Array.isArray(profileData.value?.profiles)
    && (profileData.value.active === undefined || Array.isArray(profileData.value.active));
  const catalogBroken = !catalogReadable && await exists(path.join(root, profileData.relative));
  if (catalogBroken) {
    results.push(result({
      id: "profiles.catalog",
      status: "FAIL",
      summary: "No se pudo leer el catálogo de perfiles",
      cause: `${profileData.relative} existe, pero no es JSON válido o no declara la lista profiles. No se sabe qué perfiles están activos.`,
      remediation: `Corrige ${profileData.relative} o recupéralo de Git.`,
      evidence: { catalog: profileData.relative },
    }));
  }
  const active = catalogBroken ? new Set() : activeProfiles(config, profileData.value);
  const canonicalProfileCatalog = await readJson(
    path.join(PACKAGE_ROOT, "blueprint/core/project-os/profiles.json"),
  );
  for (const profile of catalogBroken ? [] : TECHNICAL_PROFILES) {
    if (!active.has(profile)) {
      results.push(result({
        id: `profile.${profile}`,
        profile,
        status: "SKIP",
        summary: `Perfil ${profile} inactivo antes del discovery`,
        cause: "El perfil requiere una decisión posterior al discovery.",
        remediation: `Cuando el proyecto lo necesite, ejecuta project-os profile enable ${profile}.`,
        evidence: { active: false, catalog: profileData.relative },
      }));
      continue;
    }

    // La lista del proyecto manda; un catálogo sembrado por una versión anterior usa la del paquete.
    const scripts = profileScripts(profileData.value, profile) ?? profileScripts(canonicalProfileCatalog, profile);
    if (!scripts) {
      results.push(result({
        id: `profile.${profile}`,
        profile,
        status: "SKIP",
        summary: `Perfil ${profile} activo sin comprobación automática`,
        cause: "El doctor no puede verificar los requisitos de este perfil y no los da por cumplidos.",
        remediation: `Revisa en cada cambio los requisitos de ${profile} en ${profileData.relative}.`,
        evidence: { active: true, catalog: profileData.relative },
      }));
      continue;
    }
    const missing = scripts.filter((name) => !declaresScript(rootPackage, name));
    results.push(result({
      id: `profile.${profile}`,
      profile,
      status: missing.length > 0 ? "WARN" : "PASS",
      summary: missing.length > 0
        ? `Perfil ${profile} activo; faltan comandos del proyecto`
        : `Perfil ${profile} activo con los comandos del proyecto`,
      cause: missing.length > 0
        ? `package.json no declara: ${missing.join(", ")}.`
        : `package.json declara ${scripts.join(", ")}. El doctor no los ejecuta.`,
      remediation: missing.length > 0
        ? `Agrega ${missing.join(", ")} a scripts en package.json, o deja en projectScripts de ${profileData.relative} solo los que el proyecto usa. ${missing.map((name) => SCRIPT_HINTS[name]).filter(Boolean).join(" ")}`.trim()
        : "Ninguna.",
      evidence: { active: true, catalog: profileData.relative, missing, scripts },
    }));
  }

  const mcpData = await readFirstJson(root, [".project-os/mcp.json", ".project-os/mcp/servers.json"]);
  const servers = mcpServers(mcpData.value);
  const activeMcp = servers.filter(
    (server) => server.enabled !== false && server.active !== false,
  );
  const graphifyConfigured = activeMcp.some((server) => /graphify/i.test(server.id ?? server.name ?? ""));
  const literalSecret = containsLiteralSecret(mcpData.value);
  const mcpConfigHash = mcpData.value ? sha256(`${stableJson(mcpData.value)}\n`) : "missing";
  results.push(
    result({
      id: "mcp.configuration",
      profile: "harness-tooling",
      status: !mcpData.value || graphifyConfigured || literalSecret ? "FAIL" : "PASS",
      summary: "Configuración MCP estructurada",
      cause: !mcpData.value
        ? "No existe configuración MCP canónica."
        : graphifyConfigured
          ? "Graphify aparece como MCP activo aunque está retirado del runtime."
          : literalSecret
            ? "La configuración contiene una credencial literal."
            : "Los servidores se obtuvieron del schema canónico sin secretos literales.",
      remediation: "Corrige .project-os/mcp.json; usa referencias de entorno y mantén Graphify fuera del MCP activo.",
      evidence: { source: mcpData.relative, servers: activeMcp.map((server) => server.id ?? server.name).sort() },
    }),
  );
  for (const signal of [
    ["mcp.startup", "mcp-startup", "Startup/handshake MCP"],
    ["mcp.tools-list", "mcp-tools", "Listado de herramientas MCP"],
    ["mcp.auth-smoke", "mcp-smoke", "Smoke autenticado MCP"],
  ]) {
    results.push(
      receiptResult({
        id: signal[0],
        profile: "harness-tooling",
        label: signal[2],
        receipt: await evidenceReceipt(root, signal[1], mcpConfigHash),
      }),
    );
  }

  const codeIndexable = config?.codeIndexable === true;
  for (const tool of ["gitnexus", "codegraph"]) {
    if (codeIndexable) {
      const name = `code-intelligence-${tool}`;
      const receipt = await evidenceReceipt(root, name, sha256(stableJson(config)));
      const source = await readJson(path.join(root, receipt.relative));
      const issued = Date.parse(source?.issuedAt);
      const expires = Date.parse(source?.expiresAt);
      const now = Date.now();
      if (receipt.state === "valid" && (source?.optIn !== true || !Number.isFinite(issued)
        || !Number.isFinite(expires) || issued > now || now - issued > 30 * 86400000
        || expires <= issued || expires - issued > 30 * 86400000)) {
        receipt.state = "invalid";
        receipt.cause = "El recibo estructural exige optIn=true y una ventana issuedAt/expiresAt vigente de hasta 30 días.";
      }
      results.push(receiptResult({ id: `code-intelligence.${tool}`, profile: "harness-tooling",
        label: tool, receipt, missingStatus: "FAIL" }));
      continue;
    }
    results.push(
      result({
        id: `code-intelligence.${tool}`,
        profile: "harness-tooling",
        status: codeIndexable ? "FAIL" : "SKIP",
        summary: codeIndexable
          ? `${tool} requerido pero no demostrado por Ola 0`
          : `${tool} no está habilitado por la política de indexación`,
        cause: codeIndexable
          ? "El perfil declara código indexable y no existe evidencia estructural vigente."
          : "codeIndexable no está activado; esto no afirma que falte código fuente.",
        remediation: codeIndexable
          ? `Ejecuta el smoke read-only separado de ${tool}; no reindexes ni repares desde el doctor.`
          : "Activa el check solo cuando exista código y una política de indexación aprobada.",
        evidence: { codeIndexable },
      }),
    );
  }
  results.push(
    result({
      id: "code-intelligence.graphify",
      profile: "harness-tooling",
      status: "SKIP",
      summary: "Graphify retirado del runtime activo",
      cause: "retirado/manual",
      remediation: "Ninguna; auditoría opcional fuera del bootstrap con instalación y rebuild explícitos.",
      evidence: { active: false },
    }),
  );

  const ghVersion = await command(runner, "ghVersion", root);
  results.push(
    result({
      id: "github.cli",
      status: ghVersion.ok ? "PASS" : "WARN",
      summary: ghVersion.ok ? "GitHub CLI disponible" : "GitHub CLI no disponible",
      cause: ghVersion.ok
        ? "gh respondió al probe local de versión."
        : "El bootstrap local funciona, pero la preparación remota requerirá instalación manual.",
      remediation: "Instala y autentica GitHub CLI manualmente si vas a enviar la deuda a GitHub o a pedirle issues y PR a tu agente.",
      evidence: { version: ghVersion.stdout.split(/\r?\n/)[0] || "no disponible" },
    }),
  );
  const productOs = await readJson(path.join(root, ".project-os", "github", "product-os.json"));
  const productOsHash = productOs
    ? sha256(`${stableJson(productOs)}\n`)
    : "missing";
  const {
    document: projectReceiptDocument,
    ...checkedProjectReceipt
  } = await evidenceReceipt(root, "github-project", productOsHash, upstream
    ? { maxBytes: PROJECT_RECEIPT.maxBytes, canonicalOnly: true }
    : undefined);
  let projectReceipt = checkedProjectReceipt;
  if (upstream && projectReceipt.state === "valid") {
    const cause = projectReceiptProblem(projectReceiptDocument);
    if (cause) projectReceipt = { state: "invalid", relative: projectReceipt.relative, cause };
  }
  results.push(productOs
    ? receiptResult({
      id: "github.project",
      label: "GitHub Project",
      missingStatus: "WARN",
      receipt: projectReceipt,
    })
    : result({
      id: "github.project",
      status: upstream ? "FAIL" : "SKIP",
      summary: upstream ? "Falta el manifiesto Product OS" : "Sin tablero de GitHub declarado",
      cause: "No existe .project-os/github/product-os.json.",
      remediation: upstream
        ? "Restaura el manifiesto canónico antes de verificar GitHub Project."
        : "Ninguna; PEOS no necesita un tablero.",
      evidence: { manifest: "ausente" },
    }));

  const ciCandidates = [
    ".github/workflows/project-constructor.yml",
    ".github/workflows/project-constructor.yaml",
  ];
  const ciPath = (
    await Promise.all(ciCandidates.map(async (relative) => ((await exists(path.join(root, relative))) ? relative : null)))
  ).find(Boolean);
  const ciContent = ciPath
    ? await readFile(path.join(root, ciPath), "utf8")
    : null;
  const ciHash = ciContent === null
    ? "missing"
    : sha256(ciContent.replace(/\r\n?/g, "\n"));
  const ciReceipt = await evidenceReceipt(root, "ci-local", ciHash);
  results.push(
    result({
      id: "ci.configuration",
      profile: "harness-tooling",
      status: ciPath ? "PASS" : location?.isolated ? "SKIP" : "FAIL",
      summary: ciPath ? "CI del constructor declarada" : "Falta CI del constructor",
      cause: ciPath
        ? "Existe un workflow versionado del núcleo."
        : location?.isolated
          ? "El workflow del núcleo todavía no admite herramientas en una carpeta separada."
          : "No se encontró el workflow esperado.",
      remediation: "Recupera .github/workflows/project-constructor.yml desde el historial de Git.",
      evidence: { workflow: ciPath ?? "ausente" },
    }),
  );
  results.push(receiptResult({
    id: "ci.execution",
    profile: "harness-tooling",
    label: "Ejecución CI local",
    missingStatus: "WARN",
    // Un recibo de otro workflow no prueba nada, igual que no tenerlo: actualizar PEOS cambia el workflow.
    receipt: ciReceipt.outdated ? { ...ciReceipt, state: "missing" } : ciReceipt,
  }));

  const requiredVariables = Array.isArray(config?.requiredEnvironmentVariables)
    ? config.requiredEnvironmentVariables
    : [];
  for (const variable of requiredVariables.sort()) {
    const name = typeof variable === "string" ? variable : variable.name;
    const required = typeof variable === "string" ? true : variable.required !== false;
    const present = Boolean(env[name]);
    results.push(
      result({
        id: `environment.${name}`,
        status: present ? "PASS" : required ? "FAIL" : "WARN",
        summary: present ? `${name} está presente` : `${name} está ausente`,
        cause: present
          ? "La variable requerida existe; su valor no fue leído ni mostrado."
          : required
            ? "El perfil activo declara esta variable como obligatoria."
            : "La variable es opcional para el perfil activo.",
        remediation: `Configura ${name} manualmente en el entorno correspondiente; no publiques su valor.`,
        evidence: { name, present },
      }),
    );
  }

  const transactions = await inspectTransactionJournals(root);
  const transactionFailure = transactions.incomplete.length > 0
    || transactions.corrupt.length > 0;
  results.push(
    result({
      id: "constructor.transactions",
      profile: "harness-tooling",
      status: transactionFailure ? "FAIL" : "PASS",
      summary: transactionFailure
        ? "Hay journals incompletos o corruptos"
        : "Los journals de transacción están en estado terminal",
      cause: transactions.corrupt.length > 0
        ? "Uno o más journals faltan, son ilegibles o declaran un estado desconocido."
        : transactions.incomplete.length > 1
          ? "Hay múltiples transacciones incompletas; no es seguro elegir una automáticamente."
          : transactions.incomplete.length === 1
            ? "Existe una ejecución parcial que requiere una decisión explícita."
            : "No se encontraron transacciones incompletas.",
      remediation: transactions.remediation
        ?? "Ejecuta rollback o reanuda el comando mutante de forma explícita; el doctor no repara.",
      evidence: {
        corruptJournals: transactions.corrupt,
        incompleteTransactionIds: transactions.incomplete,
        journalCount: transactions.journalCount,
      },
    }),
  );

  const consumerShape = new Set(['release.identity', 'harness.parity', 'mcp.configuration', 'ci.configuration']);
  return createReport(results.map((entry) => {
    const category = consumerShape.has(entry.id) ? 'consumer-shape' : 'published-obligation';
    const notApplicable = upstream && category === 'consumer-shape';
    return {
      ...entry,
      ...(notApplicable ? { status: 'SKIP', cause: 'El upstream no consume el layout que genera.',
        remediation: 'Valida esta superficie en el fixture de consumidor; no bootstrapees el upstream.' } : {}),
      evidence: { ...entry.evidence, category, applicability: notApplicable ? 'not-applicable' : 'applicable',
        ...(notApplicable ? { originalStatus: entry.status } : {}) },
    };
  }));
}

export async function runDoctor({
  target,
  targetRoot,
  json = false,
  env,
  runner,
  parityChecker,
} = {}) {
  const report = await collectDoctorReport({
    target: target ?? targetRoot,
    env,
    runner,
    parityChecker,
  });
  return {
    report,
    output: json ? formatJson(report) : formatHuman(report),
    exitCode: reportExitCode(report),
  };
}

export const doctorInternals = Object.freeze({
  SAFE_COMMANDS,
  isSupportedNode,
  containsLiteralSecret,
  mcpServers,
  sha256,
  stableStringify: stableJson,
  spawnReadOnly,
  normalizedRelative,
});
