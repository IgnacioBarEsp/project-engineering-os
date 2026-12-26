import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test('doctor diferencia upstream explícito de consumidor sin ocultar obligaciones', async (t) => {
  const root=await createHealthyFixture(t);
  await rm(path.join(root,'.project-constructor/state.json'));
  await rm(path.join(root,'.github/workflows/project-os-gate.yml'));
  const options={target:root,runner:healthyRunner(),parityChecker:healthyParity,env:{}};
  const consumer=await collectDoctorReport(options);
  assert.equal(consumer.results.find(r=>r.id==='release.identity').status,'FAIL');
  const [,script]=consumer.results.find(r=>r.id==='harness.parity').remediation.match(/`npm run (\S+)`/);
  assert.ok(JSON.parse(await readFile(new URL('../blueprint/core/package.json',import.meta.url),'utf8')).scripts[script]);
  const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
  pkg.name='create-project-engineering-os';await json(root,'package.json',pkg);
  await json(root,'.project-os/repository-governance.json',{repositoryKind:'upstream'});
  await rm(path.join(root,'.project-os/github/product-os.json'));
  const upstream=await collectDoctorReport(options);
  for(const id of ['release.identity','harness.parity','mcp.configuration','ci.configuration']) {
    const r=upstream.results.find(r=>r.id===id);assert.equal(r.status,'SKIP');assert.equal(r.evidence.category,'consumer-shape');
  }
  assert.equal(upstream.results.find(r=>r.id==='github.project').status,'FAIL');
  assert.ok(upstream.results.every(r=>r.evidence.category && r.evidence.applicability));
  await rm(path.join(root,'.project-os/debt/config.json'));
  assert.equal((await collectDoctorReport(options)).results.find(r=>r.id==='debt.health').status,'SKIP');
});

test('doctor no pide el tablero de GitHub a un proyecto que no lo tiene (P1)', async t => {
  const root=await createHealthyFixture(t);
  await rm(path.join(root,'.project-os/github/product-os.json'));
  const inspect=async()=>(await collectDoctorReport({target:root,runner:healthyRunner(),parityChecker:healthyParity,env:{}})).results.find(entry=>entry.id==='github.project');
  const board=await inspect();
  assert.equal(board.status,'SKIP');
  assert.match(board.remediation,/Ninguna/);
  // Uno que está y no se puede leer no es «no hay».
  await writeFile(path.join(root,'.project-os/github/product-os.json'),'{');
  const broken=await inspect();
  assert.equal(broken.status,'FAIL');
  assert.match(broken.cause,/no es JSON válido/);
});

test('doctor exige contrato fijo y fechado para el recibo de GitHub Project sin ejecutar renovaciones', async t => {
  const root=await createHealthyFixture(t);
  const config=JSON.parse(await readFile(path.join(root,'.project-os/github/product-os.json'),'utf8'));
  const legacyReceipt={
    schemaVersion:'1.0.0',status:'PASS',optIn:true,
    configHash:doctorInternals.sha256(`${doctorInternals.stableStringify(config)}\n`),
    issuedAt:new Date(Date.now()-1000).toISOString(),
    expiresAt:new Date(Date.now()+30*24*60*60*1000).toISOString(),
  };
  await json(root,'.project-os/evidence/github-project.json',legacyReceipt);
  const calls=[];
  const options={target:root,runner:healthyRunner(calls),parityChecker:healthyParity,env:{}};
  const status=async()=> (await collectDoctorReport(options)).results.find(r=>r.id==='github.project');
  assert.equal((await status()).status,'PASS');
  const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
  pkg.name='create-project-engineering-os';
  await json(root,'package.json',pkg);
  const lock=JSON.parse(await readFile(path.join(root,'package-lock.json'),'utf8'));
  lock.name=pkg.name;lock.packages[''].name=pkg.name;
  await json(root,'package-lock.json',lock);
  await json(root,'.project-os/repository-governance.json',{repositoryKind:'upstream'});
  assert.equal((await status()).status,'FAIL');
  const receipt={
    ...legacyReceipt,
    source:'https://github.com/users/Owner/projects/3',
    verification:'Read-only project view matched the configured owner and title.',
    renewalCommand:'gh project view 3 --owner Owner --format json',
    };
    await json(root,'.project-os/evidence/github-project.json',receipt);
    assert.equal((await status()).status,'PASS');
    await mkdir(path.join(root,'.project-constructor/evidence'),{recursive:true});
    await json(root,'.project-constructor/evidence/github-project.json',receipt);
    await rm(path.join(root,'.project-os/evidence/github-project.json'));
    const legacyUpstream=await status();
    assert.equal(legacyUpstream.status,'WARN');
    assert.equal(legacyUpstream.evidence.expectedReceipt,'.project-os/evidence/github-project.json');
    await json(root,'.project-os/evidence/github-project.json',receipt);
    assert.equal((await status()).status,'PASS');
    await json(root,'.project-os/evidence/github-project.json',{
      ...receipt,
      verification:'x'.repeat(17*1024),
    });
    const oversized=await status();
    assert.equal(oversized.status,'FAIL');
    assert.match(oversized.cause,/límite de lectura/);
    for(const change of [
      {renewalCommand:'gh project delete 3 --owner Owner'},
    {verification:''},
    {expiresAt:new Date(Date.now()+181*24*60*60*1000).toISOString()},
    {issuedAt:new Date(Date.now()+60*60*1000).toISOString()},
  ]) {
    await json(root,'.project-os/evidence/github-project.json',{...receipt,...change});
    assert.equal((await status()).status,'FAIL');
  }
    assert.equal(calls.filter(call=>call==='ghVersion').length,10);
  assert.ok(calls.every(call=>['nodeVersion','npmVersion','gitRoot','gitStatus','ghVersion'].includes(call)));
});

test('el recibo de GitHub Project del upstream rechaza forma, fechas, secreto, comando y enlace fuera de lo fijo', async t => {
  const root=await createHealthyFixture(t);
  const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
  await json(root,'package.json',{...pkg,name:'create-project-engineering-os'});
  await json(root,'.project-os/repository-governance.json',{repositoryKind:'upstream'});
  const config=JSON.parse(await readFile(path.join(root,'.project-os/github/product-os.json'),'utf8'));
  const relative='.project-os/evidence/github-project.json';
  const day=24*60*60*1000;
  const from=(days)=>new Date(Date.now()+days*day).toISOString();
  const receipt={
    schemaVersion:'1.0.0',status:'PASS',optIn:true,
    configHash:doctorInternals.sha256(`${doctorInternals.stableStringify(config)}\n`),
    issuedAt:from(-1),expiresAt:from(30),
    source:'https://github.com/users/Owner/projects/3',
    verification:'La vista devolvió el owner y título configurados; sin mutación remota.',
    renewalCommand:'gh project view 3 --owner Owner --format json',
  };
  const status=async (value)=>{
    await json(root,relative,value);
    return (await collectDoctorReport({target:root,runner:healthyRunner(),parityChecker:healthyParity,env:{}})).results.find(r=>r.id==='github.project');
  };
  assert.equal((await status(receipt)).status,'PASS');
  assert.equal((await status({...receipt,source:'https://github.com/orgs/Org/projects/42',renewalCommand:'gh project view 42 --owner Org --format json'})).status,'PASS');
  const {verification,...incomplete}=receipt;
  for(const [value,cause] of [
    [{...receipt,extra:true},/campos fijos/],
    [incomplete,/campos fijos/],
    [{...receipt,optIn:false},/campos fijos/],
    [{...receipt,source:'https://example.test/users/Owner/projects/3'},/fuente/],
    [{...receipt,renewalCommand:`${receipt.renewalCommand}; whoami`},/comando de renovación/],
    [{...receipt,renewalCommand:'gh project view 2 --owner Owner --format json'},/mismo owner/],
    [{...receipt,renewalCommand:'gh project view 3 --owner SomeoneElse --format json'},/mismo owner/],
    [{...receipt,expiresAt:from(30).slice(0,10)},/UTC canónicas/],
    [{...receipt,issuedAt:from(1)},/UTC canónicas/],
    [{...receipt,issuedAt:from(-1),expiresAt:from(181)},/180 días/],
    [{...receipt,expiresAt:from(-0.5)},/vencida/],
    [{...receipt,configHash:'0'.repeat(64)},/hash/],
    [{...receipt,verification:' '},/verificación/],
    [{...receipt,verification:'x'.repeat(513)},/verificación/],
    [{...receipt,verification:'Bearer abcdefghijklmnop'},/secreto/],
    [{...receipt,verification:'credential evidence: sk-abcdefghijklmnop'},/secreto/],
    [{...receipt,verification:'github_pat_1234567890123456'},/secreto/],
  ]) {
    const result=await status(value);
    assert.equal(result.status,'FAIL',JSON.stringify(value));
    assert.match(result.cause,cause);
  }
  const elsewhere=await mkdtemp(path.join(tmpdir(),'peos-fuera-'));
  t.after(()=>rm(elsewhere,{recursive:true,force:true}));
  const outside=path.join(elsewhere,'fuera.json');
  await json(elsewhere,'fuera.json',receipt);
  await rm(path.join(root,relative));
  try { await symlink(outside,path.join(root,relative),'file'); }
  catch(error) { if(['EPERM','EACCES','ENOSYS','EOPNOTSUPP'].includes(error.code)) return t.diagnostic(`sin enlaces: ${error.code}`); throw error; }
  const linked=(await collectDoctorReport({target:root,runner:healthyRunner(),parityChecker:healthyParity,env:{}})).results.find(r=>r.id==='github.project');
  assert.equal(linked.status,'FAIL');
});

test('doctor conserva la ruta heredada del recibo de GitHub Project para consumidores', async t => {
  const root=await createHealthyFixture(t);
  const config=JSON.parse(await readFile(path.join(root,'.project-os/github/product-os.json'),'utf8'));
  const legacyReceipt={
    schemaVersion:'1.0.0',
    status:'PASS',
    configHash:doctorInternals.sha256(`${doctorInternals.stableStringify(config)}\n`),
    expiresAt:new Date(Date.now()+30*24*60*60*1000).toISOString(),
  };
  await mkdir(path.join(root,'.project-constructor/evidence'),{recursive:true});
  await json(root,'.project-constructor/evidence/github-project.json',legacyReceipt);
  await rm(path.join(root,'.project-os/evidence/github-project.json'),{force:true});
  const report=await collectDoctorReport({
    target:root,
    runner:healthyRunner(),
    parityChecker:healthyParity,
    env:{},
  });
  const project=report.results.find(entry=>entry.id==='github.project');
  assert.equal(project.status,'PASS');
  assert.equal(project.evidence.receipt,'.project-constructor/evidence/github-project.json');
});

test('indexación opt-in valida recibos independientes, recientes y ligados al config', async (t) => {
  const root=await createHealthyFixture(t);
  const config={codeIndexable:true,activeProfiles:['documentation','harness-tooling']};
  await json(root,'.project-constructor/config.json',config);
  const receipt={schemaVersion:'1.0.0',optIn:true,status:'PASS',
    configHash:doctorInternals.sha256(doctorInternals.stableStringify(config)),
    issuedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString()};
  const target='.project-os/evidence/code-intelligence-gitnexus.json';
  const options={target:root,runner:healthyRunner(),parityChecker:healthyParity,env:{}};
  const status=async()=> (await collectDoctorReport(options)).results.find(r=>r.id==='code-intelligence.gitnexus').status;
  assert.equal(await status(),'FAIL');await json(root,target,receipt);
  const before=await snapshot(root);assert.equal(await status(),'PASS');assert.deepEqual(await snapshot(root),before);
  assert.equal((await collectDoctorReport(options)).results.find(r=>r.id==='code-intelligence.codegraph').status,'FAIL');
  for(const change of [{optIn:false},{configHash:'wrong'},{expiresAt:'2020-01-01'},
    {issuedAt:'2020-01-01'},{expiresAt:null},{issuedAt:new Date(Date.now()+86400000).toISOString()}]) {
    await json(root,target,{...receipt,...change});assert.equal(await status(),'FAIL');
  }
  await write(root,target,'{broken');assert.equal(await status(),'FAIL');
  await json(root,'.project-constructor/config.json',{...config,codeIndexable:false});
  assert.equal(await status(),'SKIP');
});
import { CONSTRUCTOR_VERSION } from "../src/constants.mjs";
import { collectDoctorReport, doctorInternals, runDoctor } from "../src/doctor.mjs";
import { createReport, formatHuman, formatJson, result } from "../src/report.mjs";

function hash(content) {
  return createHash("sha256").update(content).digest("hex");
}

async function write(root, relative, content) {
  const absolute = path.join(root, relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, content);
}

async function json(root, relative, value) {
  await write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

async function snapshot(root, relative = "") {
  const current = path.join(root, relative);
  const entries = await readdir(current, { withFileTypes: true });
  const output = {};
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) {
      Object.assign(output, await snapshot(root, child));
    } else {
      output[child.split(path.sep).join("/")] = hash(await readFile(path.join(root, child)));
    }
  }
  return output;
}

function healthyRunner(calls = [], overrides = {}) {
  return async (_spec, { id }) => {
    calls.push(id);
    const outputs = {
      nodeVersion: "v22.22.0\n",
      npmVersion: "10.9.2\n",
      gitRoot: "true\n",
      gitStatus: "",
      ghVersion: "gh version 2.75.0\n",
      gitVersion: "git version 2.50.0\n",
      ...overrides,
    };
    return { ok: true, exitCode: 0, stdout: outputs[id] ?? "", stderr: "", timedOut: false };
  };
}

async function healthyParity() {
  return {
    exitCode: 0,
    plan: {
      hasDrift: false,
      summary: {
        conflicts: 0,
        creates: 0,
        deletes: 0,
        preserves: 1,
        stateUpdate: false,
        updates: 0,
      },
    },
  };
}

async function createHealthyFixture(t, { graphify = false, literalSecret = false } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "project-constructor-doctor-"));
  t.after(async () => {
    await rm(root, { force: true, recursive: true });
  });
  await mkdir(path.join(root, ".git"), { recursive: true });
  await json(root, "package.json", {
    name: "fixture-project",
    private: true,
    devDependencies: {
      "@fission-ai/openspec": "1.6.0",
      "create-project-engineering-os": CONSTRUCTOR_VERSION,
    },
  });
  await json(root, "package-lock.json", {
    name: "fixture-project",
    lockfileVersion: 3,
    packages: {
      "": {
        name: "fixture-project",
        devDependencies: {
          "@fission-ai/openspec": "1.6.0",
          "create-project-engineering-os": CONSTRUCTOR_VERSION,
        },
      },
      "node_modules/@fission-ai/openspec": { version: "1.6.0" },
      "node_modules/create-project-engineering-os": {
        name: "create-project-engineering-os",
        version: CONSTRUCTOR_VERSION,
      },
    },
  });
  await json(root, "node_modules/@fission-ai/openspec/package.json", {
    name: "@fission-ai/openspec",
    version: "1.6.0",
  });
  await json(root, "node_modules/create-project-engineering-os/package.json", {
    name: "create-project-engineering-os",
    version: CONSTRUCTOR_VERSION,
  });
  await write(root, "node_modules/@fission-ai/openspec/bin/openspec.js", "throw new Error('doctor must not execute this');\n");
  await write(root, "node_modules/create-project-engineering-os/bin/project-os.mjs", "throw new Error('doctor must not execute this');\n");
  const agents = "# Universal agent guide\n";
  await write(root, "AGENTS.md", agents);
  await json(root, ".project-constructor/state.json", {
    packageName: "create-project-engineering-os",
    packageVersion: CONSTRUCTOR_VERSION,
    schemaVersion: "1.0.0",
    files: [{ target: "AGENTS.md", owner: "constructor", hash: hash(agents) }],
  });
  await json(root, ".project-constructor/config.json", {
    activeProfiles: ["documentation", "harness-tooling"],
    codeIndexable: false,
    requiredEnvironmentVariables: [],
  });
  await json(root, ".project-os/profiles.json", {
    active: ["documentation", "harness-tooling"],
    profiles: [],
  });
  await json(root, ".project-os/mcp.json", {
    servers: [
      {
        id: graphify ? "graphify" : "context-docs",
        active: true,
        command: "connector",
        token: literalSecret
          ? ["ghp", "_", "1234567890abcdefghijklmnop"].join("")
          : "${CONTEXT_DOCS_TOKEN}",
      },
    ],
  });
  await json(root, ".project-os/debt/config.json", {
    schemaVersion: 1,
    budget: { threshold: 5, minorUnits: 1, escalatedMinorUnits: 2 },
    triggers: { flowsWithResidualDebt: 5, recurrenceFlows: 3 },
    github: { mode: "off" },
    plans: [{ id: "product-roadmap", title: "Product roadmap" }],
    planRouting: { labelMap: {}, default: "product-roadmap" },
    allowlistLabels: ["debt-remediation", "security", "incident", "rollback"],
  });
  await json(root, ".project-os/debt/registry.json", {
    schemaVersion: 1,
    items: [],
  });
  await json(root, ".project-os/github/product-os.json", {
    labels: [],
    fields: [],
    statuses: [],
  });
  await write(root, ".github/workflows/project-os-gate.yml", "name: Project Constructor\n");
  return root;
}

test("doctor sano no produce FAIL y conserva señales no demostradas como SKIP/WARN", async (t) => {
  const root = await createHealthyFixture(t);
  const calls = [];
  const report = await collectDoctorReport({
    target: root,
    runner: healthyRunner(calls),
    parityChecker: healthyParity,
    env: {},
  });

  assert.equal(report.verdict, "PASS");
  assert.equal(report.counts.FAIL, 0);
  assert.equal(report.results.find((entry) => entry.id === "mcp.configuration").status, "PASS");
  assert.equal(report.results.find((entry) => entry.id === "mcp.startup").status, "SKIP");
  assert.equal(report.results.find((entry) => entry.id === "github.project").status, "WARN");
  assert.equal(report.results.find((entry) => entry.id === "code-intelligence.graphify").status, "SKIP");
  assert.deepEqual(calls, ["nodeVersion", "npmVersion", "gitRoot", "gitStatus", "ghVersion"]);
});

test('doctor verifies isolated engineering packages and preserves product metadata and all file hashes', async t => {
  const root = await createHealthyFixture(t);
  const relative = '.project-os/toolchain';
  const location = path.join(root, relative);
  await mkdir(location, { recursive: true });
  for (const file of ['package.json', 'package-lock.json', 'node_modules']) {
    await cp(path.join(root, file), path.join(location, file), { recursive: true });
  }
  await json(root, 'package.json', { name: 'consumer-product', scripts: { prepare: 'this must not run' } });
  await json(root, 'package-lock.json', { name: 'consumer-product', lockfileVersion: 3 });
  const config = JSON.parse(await readFile(path.join(root, '.project-constructor/config.json'), 'utf8'));
  await json(root, '.project-constructor/config.json', { ...config, toolchainRoot: relative });
  const options = { target: root, runner: healthyRunner(), parityChecker: healthyParity, env: {} };
  const before = await snapshot(root);
  const report = await collectDoctorReport(options);
  for (const id of ['dependencies.lockfile', 'sdd.openspec-local', 'release.identity']) {
    const entry = report.results.find(r => r.id === id);
    assert.equal(entry.status, 'PASS', entry.cause);
    assert.equal(entry.evidence.location, relative);
  }
  assert.deepEqual(await snapshot(root), before);
  // A package called upstream inside the toolchain cannot hide consumer obligations.
  await json(location, 'package.json', { name: 'create-project-engineering-os' });
  await json(root, '.project-os/repository-governance.json', { repositoryKind: 'upstream' });
  assert.equal((await collectDoctorReport(options)).results.find(r => r.id === 'release.identity').status, 'FAIL');
  await json(root, '.project-constructor/config.json', { ...config, toolchainRoot: '../outside' });
  const invalid = await collectDoctorReport(options);
  for (const id of ['dependencies.lockfile', 'sdd.openspec-local', 'release.identity']) {
    assert.equal(invalid.results.find(r => r.id === id).status, 'FAIL');
  }
  assert.equal(invalid.results.find(r => r.id === 'git.repository').status, 'PASS');
  assert.equal(invalid.results.find(r => r.id === 'runtime.node').status, 'PASS');
  await json(root, '.project-constructor/config.json', { activeProfiles: ['ui'], padding: 'x'.repeat(65536) });
  const oversized = await collectDoctorReport(options);
  assert.equal(oversized.results.find(r => r.id === 'sdd.openspec-local').status, 'FAIL');
  assert.equal(oversized.results.find(r => r.id === 'profile.ui').evidence.active, false);
});

test("salida humana y JSON derivan del mismo reporte", async (t) => {
  const root = await createHealthyFixture(t);
  const runner = healthyRunner();
  const human = await runDoctor({
    target: root,
    runner,
    parityChecker: healthyParity,
    json: false,
    env: {},
  });
  const machine = await runDoctor({
    target: root,
    runner,
    parityChecker: healthyParity,
    json: true,
    env: {},
  });
  const parsed = JSON.parse(machine.output);

  assert.equal(human.exitCode, machine.exitCode);
  assert.deepEqual(
    human.report.results.map(({ id, status, cause, remediation }) => ({ id, status, cause, remediation })),
    parsed.results.map(({ id, status, cause, remediation }) => ({ id, status, cause, remediation })),
  );
  assert.match(human.output, /Veredicto: PASS/);
});

test("doctor es read-only sobre la fixture", async (t) => {
  const root = await createHealthyFixture(t);
  const before = await snapshot(root);
  await collectDoctorReport({
    target: root,
    runner: healthyRunner(),
    parityChecker: healthyParity,
    env: {},
  });
  const after = await snapshot(root);
  assert.deepEqual(after, before);
});

test("doctor falla ante runtime duplicado y estado de deuda corrupto sin repararlos", async (t) => {
  const root = await createHealthyFixture(t);
  await write(root, ".project-constructor/runtime/copied.mjs", "export default true;\n");
  await write(root, ".project-os/debt/registry.json", "{invalid-json\n");
  const before = await snapshot(root);

  const report = await collectDoctorReport({
    target: root,
    runner: healthyRunner(),
    parityChecker: healthyParity,
    env: {},
  });

  assert.equal(
    report.results.find((entry) => entry.id === "release.identity").status,
    "FAIL",
  );
  assert.deepEqual(
    report.results.find((entry) => entry.id === "release.identity")
      .evidence.duplicateSources,
    [".project-constructor/runtime"],
  );
  assert.equal(
    report.results.find((entry) => entry.id === "debt.health").status,
    "FAIL",
  );
  assert.deepEqual(await snapshot(root), before);
});

test("Graphify activo falla MCP pero su check retirado permanece SKIP", async (t) => {
  const root = await createHealthyFixture(t, { graphify: true });
  const report = await collectDoctorReport({
    target: root,
    runner: healthyRunner(),
    parityChecker: healthyParity,
    env: {},
  });
  assert.equal(report.verdict, "FAIL");
  assert.equal(report.results.find((entry) => entry.id === "mcp.configuration").status, "FAIL");
  assert.equal(report.results.find((entry) => entry.id === "code-intelligence.graphify").status, "SKIP");
});

test("un MCP opcional con enabled=false no se cuenta como activo", async (t) => {
  const root = await createHealthyFixture(t);
  await json(root, ".project-os/mcp.json", {
    servers: [
      {
        id: "graphify",
        enabled: false,
        command: "graphify",
      },
    ],
  });
  const report = await collectDoctorReport({
    target: root,
    runner: healthyRunner(),
    parityChecker: healthyParity,
    env: {},
  });
  const mcp = report.results.find((entry) => entry.id === "mcp.configuration");
  assert.equal(mcp.status, "PASS");
  assert.deepEqual(mcp.evidence.servers, []);
});

test("credenciales literales fallan sin aparecer en salidas", async (t) => {
  const root = await createHealthyFixture(t, { literalSecret: true });
  const machine = await runDoctor({
    target: root,
    runner: healthyRunner(),
    parityChecker: healthyParity,
    json: true,
    env: {},
  });
  const human = await runDoctor({
    target: root,
    runner: healthyRunner(),
    parityChecker: healthyParity,
    json: false,
    env: {},
  });
  assert.equal(machine.report.results.find((entry) => entry.id === "mcp.configuration").status, "FAIL");
  const literalToken = ["ghp", "_", "1234567890abcdefghijklmnop"].join("");
  assert.equal(machine.output.includes(literalToken), false);
  assert.equal(human.output.includes(literalToken), false);
});

test("doctor detecta journals incompletos leyendo el journal, no state.activeTransaction", async (t) => {
  const root = await createHealthyFixture(t);
  await json(root, ".project-constructor/transactions/tx-incomplete/journal.json", {
    id: "tx-incomplete",
    journalFormatVersion: 1,
    operations: [],
    status: "applying",
  });
  const report = await collectDoctorReport({
    target: root,
    runner: healthyRunner(),
    parityChecker: healthyParity,
    env: {},
  });
  const transactions = report.results.find((entry) => entry.id === "constructor.transactions");
  assert.equal(transactions.status, "FAIL");
  assert.deepEqual(transactions.evidence.incompleteTransactionIds, ["tx-incomplete"]);
});

test("recibos GitHub/CI con hash distinto o expirados no producen falsos PASS", async (t) => {
  const root = await createHealthyFixture(t);
  const workflow = await readFile(
    path.join(root, ".github/workflows/project-os-gate.yml"),
    "utf8",
  );
  await json(root, ".project-constructor/evidence/github-project.json", {
    schemaVersion: "1.0.0",
    status: "PASS",
    configHash: "0".repeat(64),
  });
  await json(root, ".project-constructor/evidence/ci-local.json", {
    schemaVersion: "1.0.0",
    status: "PASS",
    configHash: hash(workflow.replace(/\r\n?/g, "\n")),
    expiresAt: "2000-01-01T00:00:00.000Z",
  });
  const report = await collectDoctorReport({
    target: root,
    runner: healthyRunner(),
    parityChecker: healthyParity,
    env: {},
  });
  assert.equal(report.results.find((entry) => entry.id === "github.project").status, "FAIL");
  assert.equal(report.results.find((entry) => entry.id === "ci.execution").status, "FAIL");
});

test("nombres de variables en secretEnvRefs no se clasifican como secretos literales", () => {
  assert.equal(
    doctorInternals.containsLiteralSecret({ secretEnvRefs: ["GITHUB_TOKEN", "OPTIONAL_API_KEY"] }),
    false,
  );
});

test("la política canónica de secretos no se confunde con una credencial", () => {
  assert.equal(
    doctorInternals.containsLiteralSecret({
      policy: { secrets: "environment-references-only" },
    }),
    false,
  );
});

test("una asignación sensible se detecta aunque aparezca en un campo descriptivo", () => {
  assert.equal(
    doctorInternals.containsLiteralSecret({
      notes: "diagnóstico accidental token=super-secreto",
    }),
    true,
  );
  assert.equal(
    doctorInternals.containsLiteralSecret({
      notes: "referencia permitida token=${SERVICE_TOKEN}",
    }),
    false,
  );
});

test("engine efectivo acepta las líneas LTS 22/24 y rechaza EOL, no-LTS y versiones bajo el piso", () => {
  assert.equal(doctorInternals.isSupportedNode("v20.20.0"), false);
  assert.equal(doctorInternals.isSupportedNode("20.19.9"), false);
  assert.equal(doctorInternals.isSupportedNode("21.9.0"), false);
  assert.equal(doctorInternals.isSupportedNode("22.21.0"), false);
  assert.equal(doctorInternals.isSupportedNode("22.22.0"), true);
  assert.equal(doctorInternals.isSupportedNode("22.23.0"), true);
  assert.equal(doctorInternals.isSupportedNode("23.0.0"), false);
  assert.equal(doctorInternals.isSupportedNode("24.17.99"), false);
  assert.equal(doctorInternals.isSupportedNode("24.18.0"), true);
  assert.equal(doctorInternals.isSupportedNode("24.19.0"), true);
  assert.equal(doctorInternals.isSupportedNode("25.0.0"), false);
  assert.equal(doctorInternals.isSupportedNode("26.4.0"), false);
  assert.equal(doctorInternals.isSupportedNode("24.18.0-rc.1"), false);
});

test("doctor explica el EOL de Node 20 y recomienda la línea 24 al rechazarla", async (t) => {
  const root = await createHealthyFixture(t);
  const report = await collectDoctorReport({
    target: root,
    runner: healthyRunner([], { nodeVersion: "v20.20.0\n" }),
    parityChecker: healthyParity,
    env: {},
  });
  const runtime = report.results.find((entry) => entry.id === "runtime.node");
  assert.equal(runtime.status, "FAIL");
  assert.match(runtime.cause, /2026-04-30/);
  assert.match(runtime.cause, /Node 24\.18\.0\+ \(recomendado\)/);
  assert.match(runtime.remediation, /Node 22\.22\.0/);
  assert.match(runtime.remediation, /Node 24\.18\.0/);
});

test("estado desconocido se convierte en fallo interno, no WARN", () => {
  const report = createReport([
    {
      id: "probe.invalid",
      profile: "universal",
      status: "MAYBE",
      summary: "Resultado inválido",
      cause: "Probe defectuoso",
      remediation: "Corregir probe",
      evidence: {},
    },
  ]);
  assert.equal(report.verdict, "FAIL");
  assert.equal(report.results[0].status, "FAIL");
  assert.match(report.results[0].id, /^doctor\.internal\./);
});

test("reportes redactan secretos en evidencia humana y JSON", () => {
  const report = createReport([
    result({
      id: "probe.secret",
      status: "FAIL",
      summary: "Probe imprimió una credencial",
      cause: "Salida sensible",
      remediation: "Rota la credencial fuera del doctor.",
      evidence: { stdout: "Authorization: Bearer abc.def.ghi token=super-secreto" },
    }),
  ]);
  assert.doesNotMatch(formatHuman(report), /abc\.def\.ghi|super-secreto/);
  assert.doesNotMatch(formatJson(report), /abc\.def\.ghi|super-secreto/);
  assert.match(formatJson(report), /\[REDACTED\]/);
});

test("runner read-only aborta un proceso que excede timeout", { timeout: 3_000 }, async () => {
  const response = await doctorInternals.spawnReadOnly(
    {
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 5000)"],
      timeoutMs: 30,
    },
    { cwd: process.cwd(), env: process.env },
  );
  assert.equal(response.ok, false);
  assert.equal(response.timedOut, true);
});
