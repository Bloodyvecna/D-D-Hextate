import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as sanityDisgust from "../core/rules/sanity_disgust.js";

const require = createRequire(import.meta.url);
const { loadModPacks } = require("../core/mods/modLoader.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function readRepoFile(relative) {
  const filePath = path.join(root, relative);
  assert.ok(fs.existsSync(filePath), `Falta el archivo esperado: ${relative}`);
  return fs.readFileSync(filePath, "utf8");
}
const artifactDir = path.resolve(
  root,
  process.env.MATRIX_ARTIFACT_DIR || "artifacts/mechanics-matrix",
);
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(artifactDir, name), "utf8"));
const summary = readJson("summary_2.json");
const items = readJson("items_audit.json");
const contracts = readJson("contracts_audit.json");
const digest = readJson("digest.json");
const chunkPngReport = readJson("chunk-png-report.json");

const rows = summary.runs.map((run) => ({
  runId: run.runId,
  modLoaderOk: summary.modules?.modLoader?.ok ?? false,
  tickErrors: run.tickErrors,
  aiErrors: run.aiErrors,
  brutalExecutions: run.brutalExecutions,
  disgustChecksTriggered: run.disgustChecksTriggered,
  contractEventsCount: run.contractEventsCount,
  contractStatuses: contracts
    .filter((contract) => contract.runId === run.runId)
    .map((contract) => `${contract.contractId}=${contract.status}`)
    .join(",") || "-",
}));
const columns = [
  ["runId", "runId"],
  ["modLoaderOk", "modLoader.ok"],
  ["tickErrors", "tickErrors"],
  ["aiErrors", "aiErrors"],
  ["brutalExecutions", "brutalExecutions"],
  ["disgustChecksTriggered", "disgustChecksTriggered"],
  ["contractEventsCount", "contractEventsCount"],
  ["contractStatuses", "contractStatuses"],
];
const widths = columns.map(([key, title]) =>
  Math.max(title.length, ...rows.map((row) => String(row[key]).length))
);
const formatRow = (values) =>
  values.map((value, index) => String(value).padEnd(widths[index])).join(" | ");
console.log(formatRow(columns.map(([, title]) => title)));
console.log(widths.map((width) => "-".repeat(width)).join("-+-"));
for (const row of rows) {
  console.log(formatRow(columns.map(([key]) => row[key])));
}

assert.ok(summary.runs.length > 0, "summary_2.json must contain simulation runs");
assert.equal(chunkPngReport.schemaVersion, 1, "chunk PNG test report schema is invalid");
assert.equal(chunkPngReport.passed, true, "chunk PNG tests failed");
assert.deepEqual(chunkPngReport.seeds, [1337, 4242, 9001],
  "chunk PNG tests must cover the required deterministic seeds");
for (const check of [
  "png_city_16x16",
  "move_blocked_warn",
  "wall_line_of_sight",
  "environment_perception_noise",
  "deterministic_seed",
  "input_immutability",
  "json_chunks_contract",
  "png_generator_removed",
  "shared_browser_no_node_imports",
  "tester_ui_core_direct",
  "interior_generator_excluded",
  "interior_chunks_16",
  "interior_corrupt_input",
]) {
  assert.ok(chunkPngReport.checks.includes(check), `chunk PNG test report is missing ${check}`);
}
assert.equal(summary.invariants.failedChecks, 0, "mechanics or node assertions failed");
assert.deepEqual(summary.invariants.moduleFailures, [], "required module failure detected");
assert.deepEqual(summary.invariants.crossRunFailures, [], "scenario variation assertion failed");
assert.deepEqual(digest.invariantFailures, [], "digest contains invariant failures");
assert.equal(digest.totals.failed, 0, "digest contains failed checks");
for (const [moduleName, moduleStatus] of Object.entries(summary.modules)) {
  assert.equal(moduleStatus.ok, true, `required module failed: ${moduleName}`);
}
assert.equal(summary.modules.modLoader.ok, true, "modLoader module is unavailable");
assert.equal(typeof loadModPacks, "function", "modLoader does not export loadModPacks");
assert.equal(summary.modules.modLoader.export, "loadModPacks");
assert.equal(summary.modules.sanityDisgust.ok, true, "sanity/disgust module is unavailable");
assert.equal(summary.modules.sanityDisgust.export, "resolveDisgustForWitnesses");
const actualDisgustFnDetected =
  typeof sanityDisgust.resolveDisgustForWitnesses === "function";
assert.equal(actualDisgustFnDetected, true, "sanity_disgust does not export resolveDisgustForWitnesses");

for (const run of summary.runs) {
  assert.equal(run.tickFnDetected, true, `${run.runId}: world tick function not detected`);
  assert.equal(run.aiFnDetected, true, `${run.runId}: enemy AI function not detected`);
  assert.equal(
    run.disgustFnDetected,
    actualDisgustFnDetected,
    `${run.runId}: disgustFnDetected does not reflect sanity_disgust.js`,
  );
  assert.equal(run.modLoaderDetected, true, `${run.runId}: mod loader function not detected`);
  assert.equal(run.tickErrors, 0, `${run.runId}: world tick errors`);
  assert.equal(run.aiErrors, 0, `${run.runId}: enemy AI errors`);
  assert.ok(run.aiInvocations > 0, `${run.runId}: no AI decisions were executed`);
  assert.ok(run.inventoryCount > 0, `${run.runId}: inventory is empty`);
  assert.ok(run.economySnapshot && Object.keys(run.economySnapshot).length > 0,
    `${run.runId}: economy snapshot is empty`);
}

const requiredSeeds = [1337, 4242, 9001];
const metricSignatures = ["economySignature", "inventorySignature", "eventSignature"];
const findRun = (branchId, seed) => {
  const run = summary.runs.find((entry) => entry.branchId === branchId && entry.seed === seed);
  assert.ok(run, `Missing required ${branchId} run for seed ${seed}`);
  return run;
};
const baselineRuns = requiredSeeds.map((seed) => findRun("main", seed));
const stressRuns = requiredSeeds.map((seed) => findRun("economy_stress", seed));

for (const metric of metricSignatures) {
  for (const run of [...baselineRuns, ...stressRuns]) {
    assert.equal(typeof run[metric], "string", `${run.runId}: missing ${metric}`);
    assert.notEqual(run[metric].length, 0, `${run.runId}: empty ${metric}`);
    assert.doesNotThrow(() => JSON.parse(run[metric]), `${run.runId}: invalid ${metric}`);
  }
  assert.equal(
    new Set(baselineRuns.map((run) => run[metric])).size,
    requiredSeeds.length,
    `Seeds ${requiredSeeds.join(", ")} do not produce distinct main ${metric} metrics`,
  );
}

for (let index = 0; index < requiredSeeds.length; index += 1) {
  const baseline = baselineRuns[index];
  const stress = stressRuns[index];
  for (const metric of metricSignatures) {
    assert.notEqual(
      stress[metric],
      baseline[metric],
      `${stress.runId}: ${metric} did not change against ${baseline.runId}`,
    );
  }
}

for (const itemRun of items) {
  assert.ok(itemRun.inventoryCount > 0, `${itemRun.runId}: missing item audit inventory`);
  assert.equal(itemRun.inventoryCount, itemRun.inventory.length);
}

const allowedContractStates = new Set(["draft", "active", "breached", "completed", "expired", "voided"]);
assert.equal(contracts.length, summary.runs.length * 2,
  "each run must have audits for both expected contracts");
for (const contract of contracts) {
  assert.ok(allowedContractStates.has(contract.status),
    `${contract.runId}/${contract.contractId}: invalid status ${contract.status}`);
  assert.equal(contract.meta.branchId, contract.branchId,
    `${contract.runId}/${contract.contractId}: branch metadata mismatch`);
  assert.equal(contract.meta.seed, contract.seed,
    `${contract.runId}/${contract.contractId}: seed metadata mismatch`);
  assert.ok(Number.isFinite(contract.progress.current) && contract.progress.current >= 0,
    `${contract.runId}/${contract.contractId}: invalid progress.current`);
  assert.ok(Number.isFinite(contract.progress.target) && contract.progress.target >= 1,
    `${contract.runId}/${contract.contractId}: invalid progress.target`);
  if (contract.status === "completed") {
    assert.ok(contract.progress.current >= contract.progress.target,
      `${contract.runId}/${contract.contractId}: completed below its target`);
  }
  const run = summary.runs.find((entry) => entry.runId === contract.runId);
  assert.ok(run, `${contract.runId}/${contract.contractId}: unknown run reference`);
  const expectedStatus = contract.contractId === "bounty_iron"
    ? "completed"
    : run.brutalExecutions >= contract.progress.target
      ? "completed"
      : "active";
  assert.equal(contract.status, expectedStatus,
    `${contract.runId}/${contract.contractId}: invalid transition result`);
}

const modPackRuns = summary.runs.filter((run) => run.branchId === "mod_pack_alpha");
for (const run of modPackRuns) {
  assert.ok(run.modPacksLoaded.includes("mod_pack_alpha"),
    `${run.runId}: expected mod_pack_alpha to load`);
  assert.ok(run.inventoryCount >= 3, `${run.runId}: mod pack item missing from inventory`);
}

// ---------- Contrato de archivos: sin PNG roto, duplicados web ni imports Node ----------
assert.equal(fs.existsSync(path.join(root, "core/maps/pngGenerator.js")), false,
  "core/maps/pngGenerator.js must be removed (node:zlib/Buffer duplicate)");
assert.equal(fs.existsSync(path.join(root, "web/png-codec.js")), false,
  "web/png-codec.js duplicate must be removed");
assert.equal(fs.existsSync(path.join(root, "web/core-browser.js")), false,
  "web/core-browser.js mirror must be removed");

const indexHtml = readRepoFile("web/index.html");
assert.match(indexHtml, /<link rel="stylesheet" href="\.\/styles\.css"\s*\/?>/,
  "web/index.html must link ./styles.css");
assert.match(indexHtml, /<script type="module" src="\.\/app\.js"><\/script>/,
  "web/index.html must load ./app.js");
assert.doesNotMatch(indexHtml, /map-generator\.html|dungeon-map\.js|mapGenerator\.js|pngGenerator\.js/,
  "tester page must not reference interior/duplicate generators");

const appJs = readRepoFile("web/app.js");
assert.match(appJs, /from\s+["']\.\.\/core\//, "web/app.js must import directly from core/");
for (const forbidden of [
  "./core-browser.js",
  "./png-codec.js",
  "./worldGen.js",
  "./chunk-engine.js",
  "./tile-system.js",
  "../core/index.js",
  "dungeon-map.js",
  "mapGenerator.js",
  "pngGenerator.js",
]) {
  assert.doesNotMatch(appJs, new RegExp(`from\\s+["'][^"']*${forbidden.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
    `web/app.js must not import ${forbidden}`);
}

const stylesCss = readRepoFile("web/styles.css");
assert.ok(stylesCss.includes(".tester") && stylesCss.includes(".btn"),
  "web/styles.css must style the tester UI");
assert.equal((stylesCss.match(/{/g) ?? []).length, (stylesCss.match(/}/g) ?? []).length,
  "web/styles.css braces must balance");

const htmlIds = new Set([...indexHtml.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
const appIds = new Set([...appJs.matchAll(/\$\("([^"]+)"\)/g)].map((match) => match[1]));
for (const id of appIds) {
  assert.ok(htmlIds.has(id), `web/app.js references missing #${id}`);
}

const sharedBrowserFiles = [
  "web/app.js",
  "web/azgaar-map-client.js",
  "web/azgaar-map-demo.js",
  "core/png-codec.js",
  "core/palette.js",
  "core/tile-system.js",
  "core/chunk-engine.js",
  "core/maps/interiorScrawlAdapter.js",
  "core/maps/azgaarAdapter.js",
  "core/maps/mapInterpreter.js",
  "core/maps/mapPersistence.js",
  "core/maps/pngExport.js",
  "core/engine/worldTick.js",
  "core/rules/detection.js",
  "core/rules/sanity_disgust.js",
  "core/rules/stealth_control.js",
  "core/rules/probability_resolvers.js",
  "core/dice/roller.js",
  "core/dice/formulas.js",
  "core/state/schema.js",
];
for (const file of sharedBrowserFiles) {
  assert.doesNotMatch(stripJsComments(readRepoFile(file)), /\bnode:(fs|zlib|path|url)\b|require\s*\(/,
    `${file} must stay browser-safe (no Node-only imports)`);
}
for (const file of ["core/engine/pngChunkCodec.js", "core/maps/pngAddon.js"]) {
  assert.match(stripJsComments(readRepoFile(file)), /\bnode:(fs|zlib|path|url)\b/,
    `${file} must stay isolated Node-only`);
}
for (const file of ["web/app.js", "web/azgaar-map-client.js", "web/azgaar-map-demo.js"]) {
  assert.doesNotMatch(stripJsComments(readRepoFile(file)), /pngChunkCodec|pngAddon/,
    `${file} must not import Node-only PNG decoding`);
}

console.log(
  `Strict artifact assertions passed: ${summary.runs.length} runs, ${digest.totals.checks} checks, ${contracts.length} contracts.`,
);
