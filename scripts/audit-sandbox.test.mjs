import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { auditReports } from "./audit-sandbox.mjs";

function withReports(reports, callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-audit-"));
  try {
    for (const [filename, value] of Object.entries(reports)) {
      fs.writeFileSync(path.join(directory, filename), value);
    }
    callback(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function validReports(overrides = {}) {
  return {
    "summary_2.json": JSON.stringify({
      modules: { modLoader: { ok: true } },
      runs: [{
        runId: "main__seed_1337",
        tickErrors: 0,
        aiErrors: 1,
        brutalExecutions: 2,
        disgustFnDetected: true,
        disgustChecksTriggered: 3,
        contractEventsCount: 1,
      }],
    }),
    "items_audit.json": JSON.stringify({ runs: [{ runId: "main__seed_1337", items: [] }] }),
    "contracts_audit.json": JSON.stringify({
      runs: [{
        runId: "main__seed_1337",
        contractEventsCount: 1,
        contracts: [{ name: "sample", status: "active" }],
      }],
    }),
    ...overrides,
  };
}

test("parses all audit reports and returns per-run metrics and contract states", () => {
  withReports(validReports(), (directory) => {
    assert.deepEqual(auditReports(directory), {
      rows: [{
        runId: "main__seed_1337",
        tickErrors: 0,
        aiErrors: 1,
        brutalExecutions: 2,
        disgustChecksTriggered: 3,
        contractEventsCount: 1,
        contractStatuses: "sample=active",
      }],
      errors: [],
    });
  });
});

test("fails when the module loader is unavailable", () => {
  const summary = JSON.parse(validReports()["summary_2.json"]);
  summary.modules.modLoader.ok = false;
  const reports = validReports({
    "summary_2.json": JSON.stringify(summary),
  });
  withReports(reports, (directory) => {
    assert.deepEqual(auditReports(directory).errors, [
      "Audit failed: modules.modLoader.ok is false.",
    ]);
  });
});

test("prints the per-run table before exiting unsuccessfully on audit failures", () => {
  const summary = JSON.parse(validReports()["summary_2.json"]);
  summary.modules.modLoader.ok = false;
  withReports(validReports({ "summary_2.json": JSON.stringify(summary) }), (directory) => {
    const result = spawnSync(process.execPath, [
      fileURLToPath(new URL("./audit-sandbox.mjs", import.meta.url)),
      directory,
    ], { encoding: "utf8" });

    assert.equal(result.status, 1);
    assert.match(result.stdout, /runId\s+\| tickErrors/);
    assert.match(result.stdout, /main__seed_1337/);
    assert.match(result.stdout, /sample=active/);
    assert.match(result.stderr, /modules\.modLoader\.ok is false/);
  });
});

test("fails when disgust checks ran without a detected function", () => {
  const reports = validReports({
    "summary_2.json": JSON.stringify({
      modules: { modLoader: { ok: true } },
      runs: [{
        runId: "main__seed_1337",
        tickErrors: 0,
        aiErrors: 0,
        brutalExecutions: 0,
        disgustFnDetected: false,
        disgustChecksTriggered: 1,
        contractEventsCount: 0,
      }],
    }),
  });
  withReports(reports, (directory) => {
    assert.match(auditReports(directory).errors[0], /without a detected disgust function/);
  });
});

test("fails with the filename when an audit report contains invalid JSON", () => {
  withReports(validReports({ "items_audit.json": "{" }), (directory) => {
    assert.throws(() => auditReports(directory), /Invalid JSON in .*items_audit\.json/);
  });
});
