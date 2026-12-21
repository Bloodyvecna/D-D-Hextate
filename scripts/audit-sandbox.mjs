import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPORTS = ["summary_2.json", "items_audit.json", "contracts_audit.json"];

function readReport(directory, filename) {
  const filePath = path.join(directory, filename);
  let contents;

  try {
    contents = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    throw new Error(`Cannot read ${filePath}: ${error.message}`, { cause: error });
  }

  try {
    return JSON.parse(contents);
  } catch (error) {
    throw new Error(`Invalid JSON in ${filePath}: ${error.message}`, { cause: error });
  }
}

function indexRuns(report, filename) {
  if (!report || !Array.isArray(report.runs)) {
    throw new Error(`${filename} must contain a runs array.`);
  }

  return new Map(
    report.runs.map((run, index) => {
      if (!run || typeof run.runId !== "string" || run.runId.length === 0) {
        throw new Error(`${filename} runs[${index}] must contain a non-empty runId.`);
      }
      return [run.runId, run];
    })
  );
}

function formatContractStatuses(run) {
  const contracts = Array.isArray(run?.contracts) ? run.contracts : [];
  if (contracts.length === 0) return "-";
  return contracts
    .map(({ name, contractId, status }) => `${name ?? contractId ?? "contract"}=${status ?? "unknown"}`)
    .join(",");
}

function printTable(rows) {
  const columns = [
    ["runId", "runId"],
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
  const line = (values) => values.map((value, index) => String(value).padEnd(widths[index])).join(" | ");

  console.log(line(columns.map(([, title]) => title)));
  console.log(widths.map((width) => "-".repeat(width)).join("-+-"));
  for (const row of rows) {
    console.log(line(columns.map(([key]) => row[key])));
  }
}

export function auditReports(directory) {
  const [summary, itemsAudit, contractsAudit] = REPORTS.map((filename) =>
    readReport(directory, filename)
  );

  const summaryRuns = indexRuns(summary, "summary_2.json");
  const itemRuns = indexRuns(itemsAudit, "items_audit.json");
  const contractRuns = indexRuns(contractsAudit, "contracts_audit.json");
  const runIds = new Set([...summaryRuns.keys(), ...itemRuns.keys(), ...contractRuns.keys()]);
  const errors = [];

  if (summary?.modules?.modLoader?.ok === false) {
    errors.push("Audit failed: modules.modLoader.ok is false.");
  }

  const rows = [...runIds].sort().map((runId) => {
    const run = summaryRuns.get(runId) ?? {};
    const contractRun = contractRuns.get(runId);
    const metrics = [
      "tickErrors",
      "aiErrors",
      "brutalExecutions",
      "disgustChecksTriggered",
      "contractEventsCount",
    ];

    for (const metric of metrics) {
      if (!Number.isFinite(run[metric])) {
        throw new Error(`summary_2.json run ${runId} has invalid ${metric}.`);
      }
    }

    if (run.disgustFnDetected === false && run.disgustChecksTriggered > 0) {
      errors.push(
        `Audit failed: ${runId} triggered disgust checks without a detected disgust function.`
      );
    }

    return {
      runId,
      tickErrors: run.tickErrors,
      aiErrors: run.aiErrors,
      brutalExecutions: run.brutalExecutions,
      disgustChecksTriggered: run.disgustChecksTriggered,
      contractEventsCount: contractRun?.contractEventsCount ?? run.contractEventsCount,
      contractStatuses: formatContractStatuses(contractRun),
    };
  });

  return { rows, errors };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const directory = process.argv[2] ?? "artifacts/sandbox-run";
    const { rows, errors } = auditReports(directory);
    printTable(rows);
    if (errors.length > 0) {
      throw new Error(errors.join("\n"));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
