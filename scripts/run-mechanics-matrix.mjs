import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { createGameCore } from "../core/index.js";
import { createInitialState, createEnemyEntity } from "../core/state/schema.js";
import { createRng, restoreRng } from "../core/dice/rng.js";
import { createRoller } from "../core/dice/roller.js";
import { getAbilityModifier, rollExtraDice, resolveCheck } from "../core/dice/formulas.js";
import {
  hasLineOfSight,
  resolveAwarenessLevel,
  computePerceptionInitiative,
  evaluateZoneDetection,
} from "../core/rules/detection.js";
import {
  evaluateInsanityAccess,
  evaluateBrutalActionAccess,
  stabilizeSanity,
  resolveDisgustForWitnesses,
} from "../core/rules/sanity_disgust.js";
import { resolveStealthControl } from "../core/rules/stealth_control.js";
import {
  yawToCardinal,
  computeVisionCone,
  computePerceptionScore,
  decideEnemyAction,
} from "../core/rules/enemy_ai.js";
import { createCoreLogger } from "../core/engine/logger.js";

const require = createRequire(import.meta.url);
const { ITEM_NODE_KINDS, MOD_OPS, createModifierNode, createItemNode } =
  require("../core/items/itemNodeSchema.js");
const { CONTRACT_KINDS, CONTRACT_STATES, createContractNode } =
  require("../core/contracts/contractSchema.js");
const { ContentRegistry } = require("../core/hooks/contentRegistry.js");
const { runWorldTick, computeCommodityPrice, advanceClock } =
  require("../core/engine/worldTick.js");

const outputDir = path.resolve("artifacts/mechanics-matrix");
fs.mkdirSync(outputDir, { recursive: true });

function parseList(value, fallback, convert = (entry) => entry) {
  const parsed = String(value || fallback)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(convert);
  if (parsed.length === 0 || parsed.some((entry) => entry === null || entry === undefined)) {
    throw new Error(`Invalid matrix input: ${value}`);
  }
  return parsed;
}

const seeds = parseList(process.env.MATRIX_SEEDS, "1337,4242,9001", (entry) => {
  const value = Number(entry);
  return Number.isSafeInteger(value) ? value : null;
});
const branches = parseList(
  process.env.MATRIX_BRANCHES,
  "main,brutal_chaos,mod_pack_alpha,economy_stress",
);
const ticks = Number(process.env.MATRIX_TICKS || 60);
if (!Number.isSafeInteger(ticks) || ticks < 1) {
  throw new Error(`MATRIX_TICKS must be a positive integer; received ${process.env.MATRIX_TICKS}`);
}

const economyTable = JSON.parse(
  fs.readFileSync(new URL("../data/economy_chunks.json", import.meta.url), "utf8"),
);
const digest = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  commit: process.env.GITHUB_SHA || null,
  workflowRunId: process.env.GITHUB_RUN_ID || null,
  configuration: { seeds, branches, ticks },
  inventory: {
    itemKinds: ITEM_NODE_KINDS,
    modifierOperations: MOD_OPS,
    contractKinds: CONTRACT_KINDS,
    contractStates: CONTRACT_STATES,
  },
  scenarios: [],
  totals: { scenarios: 0, checks: 0, passed: 0, failed: 0 },
};
const eventLines = [];

function fixture(seed, branchId) {
  const state = createInitialState({
    seed,
    branchId,
    player: {
      position: { zoneId: "sector_01", x: 2, y: 2 },
      sanity: 20,
      insanity: 95,
      stealthState: "hidden",
      extraDice: ["1d6"],
    },
    activeZone: {
      id: "sector_01",
      adjacentZoneIds: ["sector_02"],
      grid: {
        width: 16,
        height: 16,
        obstacles: [{ x: 3, y: 2, blocksVision: true }],
        interactiveProps: [{ id: "prop_test", type: "cover", x: 2, y: 3 }],
      },
      enemies: [
        {
          id: "sentient",
          archetype: "sentient",
          aiArchetype: "sentient",
          position: { x: 4, y: 2, facing: "west" },
          awareness: { level: "ignorante", meter: 0 },
          disgust: { meter: 30, threshold: 40 },
          stats: { nerveMod: -3, grappleMod: 0 },
        },
        {
          id: "animal",
          archetype: "animal",
          aiArchetype: "animal",
          position: { x: 5, y: 3, facing: "west" },
          awareness: { level: "sospechoso", meter: 25 },
        },
        {
          id: "intelligent",
          archetype: "intelligent",
          aiArchetype: "intelligent",
          position: { x: 6, y: 4, facing: "west" },
          awareness: { level: "alerta", meter: 90 },
        },
      ],
    },
    distantRegions: { sector_02: { tension: 0.4 } },
  });
  return state;
}

async function recordCheck(scenario, id, callback) {
  const startedAt = performance.now();
  const check = { id, status: "passed" };
  try {
    const details = await callback();
    if (details !== undefined) check.details = details;
  } catch (error) {
    check.status = "failed";
    check.error = {
      name: error?.name || "Error",
      message: error?.message || String(error),
      stack: error?.stack || null,
    };
  }
  check.durationMs = Number((performance.now() - startedAt).toFixed(3));
  scenario.checks.push(check);
  digest.totals.checks += 1;
  digest.totals[check.status] += 1;
}

async function runScenario(branchId, seed) {
  const scenario = {
    id: `${branchId}__seed_${seed}`,
    branchId,
    seed,
    ticksRequested: ticks,
    checks: [],
    simulation: { worldTicks: 0, aiDecisions: 0, economyChunksObserved: 0 },
  };
  const state = fixture(seed, branchId);
  const roller = createRoller(seed);
  const rng = createRng(seed, branchId);

  await recordCheck(scenario, "state/default-attributes", () => {
    assert.equal(createInitialState({ seed }).player.attributes.FUE, 10);
    assert.equal(createEnemyEntity({ id: "schema-check" }).id, "schema-check");
    return { schemaVersion: state.meta.schemaVersion, enemyCount: state.activeZone.enemies.length };
  });

  await recordCheck(scenario, "dice/rng-and-restore", () => {
    const snap = rng.snapshot();
    const expected = rng.rollDie(20);
    assert.equal(restoreRng(snap).rollDie(20), expected);
    assert.ok(rng.rollRange(2, 8) >= 2);
    assert.equal(typeof rng.pick(["a", "b"]), "string");
    assert.equal(typeof rng.fork("child").nextFloat(), "number");
    assert.equal(typeof rng.chance(0.5), "boolean");
    return { seed: rng.seed, namespace: rng.namespace, draws: rng.draws };
  });

  await recordCheck(scenario, "dice/roller-and-formulas", () => {
    assert.equal(typeof roller.rollDie(6), "number");
    assert.equal(roller.rollD20({ advantage: true }).rolls.length, 2);
    assert.equal(roller.rollNotation("2d6+1").rolls.length, 2);
    assert.equal(getAbilityModifier(16), 3);
    assert.equal(rollExtraDice(roller, ["1d6"]).rolls.length, 1);
    const result = resolveCheck(roller, { abilityScore: 16, proficient: true, proficiencyBonus: 2, dc: 10 });
    assert.equal(typeof result.success, "boolean");
    return { checkTotal: result.checkTotal, combinedTotal: result.combinedTotal };
  });

  await recordCheck(scenario, "detection/line-of-sight-and-awareness-levels", () => {
    assert.equal(hasLineOfSight({ x: 0, y: 0 }, { x: 4, y: 0 }, [{ x: 2, y: 0 }]), false);
    assert.equal(resolveAwarenessLevel(90), "alerta");
    assert.equal(resolveAwarenessLevel(60), "buscando");
    assert.equal(resolveAwarenessLevel(25), "sospechoso");
    assert.equal(resolveAwarenessLevel(0), "ignorante");
    return { blockingObstacle: true, awarenessLevels: 4 };
  });

  await recordCheck(scenario, "detection/initiative-and-zone-scan", () => {
    const initiative = computePerceptionInitiative(state.activeZone.enemies);
    assert.equal(initiative.length, 3);
    const result = evaluateZoneDetection(state, { noiseLevel: 4 });
    assert.equal(result.detectionResults.length, 3);
    assert.ok(["exploration", "stealth_tension", "combat"].includes(result.nextState.meta.phase));
    return { phase: result.nextState.meta.phase, alertTriggered: result.alertTriggered };
  });

  await recordCheck(scenario, "sanity/insanity-access-and-alias", () => {
    const access = evaluateInsanityAccess(state.player, { chainCount: 3 });
    assert.equal(access.allowed, true);
    assert.equal(access.effectiveChain, 3);
    assert.deepEqual(evaluateBrutalActionAccess(state.player, { chainCount: 3 }), access);
    assert.equal(evaluateInsanityAccess({ insanity: 10 }, {}).allowed, false);
    return { mentalState: access.mentalState, effectiveChain: access.effectiveChain };
  });

  await recordCheck(scenario, "sanity/stabilization-and-disgust-witnesses", () => {
    const stabilized = stabilizeSanity(state, { sanityGain: 5, insanityDecay: 5 });
    assert.equal(stabilized.sanity, 25);
    const result = resolveDisgustForWitnesses(state, roller, {
      brutality: 100,
      chainCount: 2,
      witnessRadius: 10,
      baseDc: 30,
    });
    assert.ok(result.disgustChecks.length > 0);
    assert.ok(result.nextState.player.insanity >= state.player.insanity);
    return {
      witnessChecks: result.disgustChecks.length,
      vomiting: result.triggeredVomiting.length,
      terror: result.triggeredTerror.length,
    };
  });

  for (const mode of ["execution", "brutal_execution", "grapple_submit", "struggle_release", "capture"]) {
    await recordCheck(scenario, `stealth/${mode}`, () => {
      const mechanicState = fixture(seed, branchId);
      if (mode === "struggle_release") {
        mechanicState.player.grappleTargetId = "sentient";
        mechanicState.player.stealthState = "grappling";
        mechanicState.activeZone.enemies[0].restrainedByPlayer = true;
      }
      if (mode === "capture") mechanicState.activeZone.enemies[0].restrainedByPlayer = true;
      const result = resolveStealthControl(mechanicState, createRoller(seed), {
        mode,
        targetEnemyId: "sentient",
        propId: "prop_test",
        chainCount: 2,
      });
      assert.equal(result.mode, mode);
      assert.equal(typeof result.success, "boolean");
      return { success: result.success, reason: result.reason, noiseLevel: result.noiseLevel };
    });
  }

  await recordCheck(scenario, "enemy-ai/vision-perception-and-archetypes", () => {
    assert.equal(yawToCardinal(90), "E");
    const cone = computeVisionCone(state.activeZone.enemies[0], state.player.position, []);
    assert.equal(typeof cone.zone, "string");
    const score = computePerceptionScore(state.activeZone.enemies[0], state, 3);
    assert.ok(Number.isFinite(score.total));
    const decisions = state.activeZone.enemies.map((enemy) =>
      decideEnemyAction(state, enemy.id, createRng(seed, enemy.id), { noiseLevel: 3 }),
    );
    assert.equal(decisions.length, 3);
    assert.ok(decisions.every((decision) => typeof decision.intent === "string"));
    return { decisions: decisions.map(({ archetype, intent, reason }) => ({ archetype, intent, reason })) };
  });

  await recordCheck(scenario, "enemy-ai/inactive-and-disgust-conditions", () => {
    const inactiveState = fixture(seed, branchId);
    inactiveState.activeZone.enemies[0].captured = true;
    assert.equal(decideEnemyAction(inactiveState, "sentient", rng).reason, "inactive");
    const terrorState = fixture(seed, branchId);
    terrorState.activeZone.enemies[0].conditions = ["aterrorizado"];
    assert.equal(decideEnemyAction(terrorState, "sentient", rng).intent, "flee_terror");
    terrorState.activeZone.enemies[0].conditions = ["nauseas_vomito"];
    assert.equal(decideEnemyAction(terrorState, "sentient", rng).intent, "retreat_vomiting");
    return { inactive: true, terror: true, nausea: true };
  });

  await recordCheck(scenario, "world/economy-pricing-clock-and-ticks", () => {
    assert.equal(advanceClock({ day: 1, timeBlock: "night" }).day, 2);
    const price = computeCommodityPrice(
      { basePrice: 10, availability: 0.2, need: 0.8 },
      2,
      {},
      {},
    );
    assert.ok(price.unitPrice > 0);
    let tickState = state;
    for (let tick = 1; tick <= ticks; tick += 1) {
      const result = runWorldTick(tickState, {
        tick,
        seed,
        branchId,
        economyTable,
        cullingRadius: 2,
      });
      assert.equal(result.nextState.meta.turn, tick);
      assert.ok(result.events.some((event) => event.type === "world_tick_advanced"));
      assert.ok(Object.keys(result.economySnapshot).length > 0);
      tickState = result.nextState;
      scenario.simulation.worldTicks += 1;
      scenario.simulation.economyChunksObserved = Object.keys(result.economySnapshot).length;
      eventLines.push(JSON.stringify({
        scenarioId: scenario.id,
        tick,
        worldClock: tickState.worldClock,
        economyChunks: scenario.simulation.economyChunksObserved,
        worldEvents: result.worldEvents.length,
      }));
    }
    return {
      worldTicks: scenario.simulation.worldTicks,
      economyChunksObserved: scenario.simulation.economyChunksObserved,
      finalClock: tickState.worldClock,
    };
  });

  await recordCheck(scenario, "content-registry/hooks-and-contract-events", () => {
    const registry = new ContentRegistry();
    registry.registerHook("onItemRegister", (item) => ({ ...item, audited: true }));
    registry.registerHook("onContractEvent", (contract, event) => ({
      contract: event.type === "test_complete" ? { ...contract, status: "completed" } : contract,
      events: event.type === "test_complete"
        ? [{ type: "contract_completed", contractId: contract.contractId }]
        : [],
    }));
    assert.equal(registry.registerItemDef({ defId: "test_item" }).audited, true);
    registry.registerContractDef({ contractId: "test_contract" });
    registry.registerModifierFactory("d20_bonus", () => ({ value: 1 }));
    const item = createItemNode({
      nodeId: "registry-item",
      modifiers: [{ modId: "test_mod", op: "d20_bonus" }],
    });
    const activeContract = createContractNode({ contractId: "active", terms: { modifiers: [{ op: "d20_bonus" }] } });
    assert.equal(registry.collectModifiers({ inventory: [item] }, [activeContract]).length, 2);
    const eventResult = registry.evaluateContractsOnEvent(
      [activeContract],
      { type: "test_complete" },
      { tick: 1 },
    );
    assert.equal(eventResult.contracts[0].status, "completed");
    assert.equal(eventResult.events.length, 1);
    return {
      registeredItems: registry.itemDefs.size,
      registeredContracts: registry.contractDefs.size,
      contractEventsCount: eventResult.events.length,
      contractStatuses: eventResult.contracts.map(({ contractId, status }) => ({ contractId, status })),
    };
  });

  await recordCheck(scenario, "core/branch-step-and-logs", async () => {
    const logger = createCoreLogger();
    const core = createGameCore({ seed, initialState: state, logger });
    const branch = core.forkBranch(`${branchId}_child_${seed}`);
    const result = await branch.step({ type: "matrix_check", evaluateDetection: false });
    assert.equal(result.state.meta.branchId, `${branchId}_child_${seed}`);
    assert.equal(result.state.meta.turn, 1);
    assert.ok(branch.getLogs().length > 0);
    return { branchId: result.state.meta.branchId, turn: result.state.meta.turn };
  });

  for (const kind of ITEM_NODE_KINDS) {
    await recordCheck(scenario, `nodes/item/${kind}`, () => {
      const node = createItemNode({ nodeId: `item_${kind}`, kind });
      assert.equal(node.kind, kind);
      assert.equal(node.nodeId, `item_${kind}`);
      return { kind: node.kind, durability: node.durability };
    });
  }

  for (const op of MOD_OPS) {
    await recordCheck(scenario, `nodes/modifier/${op}`, () => {
      const node = createModifierNode({ modId: `modifier_${op}`, op });
      assert.equal(node.op, op);
      assert.equal(node.stacks, 1);
      return { op: node.op, target: node.target };
    });
  }

  for (const kind of CONTRACT_KINDS) {
    await recordCheck(scenario, `nodes/contract/${kind}`, () => {
      const node = createContractNode({ contractId: `contract_${kind}`, kind });
      assert.equal(node.kind, kind);
      assert.equal(node.status, "active");
      return { kind: node.kind, status: node.status };
    });
  }

  for (const status of CONTRACT_STATES) {
    await recordCheck(scenario, `nodes/contract-state/${status}`, () => {
      const node = createContractNode({ contractId: `contract_${status}`, status });
      assert.equal(node.status, status);
      return { status: node.status };
    });
  }

  await recordCheck(scenario, "nodes/reject-unknown-enums-with-defaults", () => {
    assert.equal(createItemNode({ kind: "unknown" }).kind, "weapon_improvised_scrap");
    assert.equal(createModifierNode({ op: "unknown" }).op, "d20_bonus");
    assert.equal(createContractNode({ kind: "unknown" }).kind, "hunt_bounty");
    return { invalidValuesSafelyDefaulted: true };
  });

  scenario.summary = {
    checks: scenario.checks.length,
    passed: scenario.checks.filter((check) => check.status === "passed").length,
    failed: scenario.checks.filter((check) => check.status === "failed").length,
  };
  const checkById = (id) => scenario.checks.find((check) => check.id === id);
  const checkCount = (prefix) =>
    scenario.checks.filter((check) => check.id.startsWith(prefix) && check.status === "failed").length;
  const disgustCheck = checkById("sanity/stabilization-and-disgust-witnesses");
  const brutalCheck = checkById("stealth/brutal_execution");
  const contractEventCheck = checkById("content-registry/hooks-and-contract-events");
  const contractStateChecks = scenario.checks
    .filter((check) => check.id.startsWith("nodes/contract-state/"))
    .map((check) => ({ contractId: check.id.slice("nodes/contract-state/".length), status: check.details?.status ?? "unknown" }));
  scenario.audit = {
    summary: {
      runId: scenario.id,
      tickErrors: checkById("world/economy-pricing-clock-and-ticks")?.status === "failed"
        ? Math.max(1, ticks - scenario.simulation.worldTicks)
        : 0,
      aiErrors: checkCount("enemy-ai/"),
      brutalExecutions: brutalCheck?.details?.success ? 1 : 0,
      disgustFnDetected: typeof resolveDisgustForWitnesses === "function",
      disgustChecksTriggered: disgustCheck?.details?.witnessChecks ?? 0,
      contractEventsCount: contractEventCheck?.details?.contractEventsCount ?? 0,
    },
    items: scenario.checks
      .filter((check) => check.id.startsWith("nodes/item/"))
      .map((check) => ({ itemKind: check.id.slice("nodes/item/".length), status: check.status })),
    contracts: [
      ...(contractEventCheck?.details?.contractStatuses ?? []).map(({ contractId, status }) => ({ name: contractId, status })),
      ...contractStateChecks.map(({ contractId, status }) => ({ name: contractId, status })),
    ],
  };
  digest.totals.scenarios += 1;
  digest.scenarios.push(scenario);
}

for (const branchId of branches) {
  for (const seed of seeds) {
    await runScenario(branchId, seed);
  }
}

const failedChecks = digest.scenarios.flatMap((scenario) =>
  scenario.checks
    .filter((check) => check.status === "failed")
    .map((check) => ({ scenarioId: scenario.id, ...check })),
);
digest.summary = failedChecks.length === 0
  ? "All mechanics and declared node types passed."
  : `${failedChecks.length} mechanics or node checks failed.`;

fs.writeFileSync(path.join(outputDir, "digest.json"), `${JSON.stringify(digest, null, 2)}\n`);
const generatedAt = new Date().toISOString();
fs.writeFileSync(
  path.join(outputDir, "summary_2.json"),
  `${JSON.stringify({
    generatedAt,
    modules: { modLoader: { ok: null, status: "not_used_by_mechanics_matrix" } },
    runs: digest.scenarios.map((scenario) => scenario.audit.summary),
  }, null, 2)}\n`,
);
fs.writeFileSync(
  path.join(outputDir, "items_audit.json"),
  `${JSON.stringify({
    generatedAt,
    runs: digest.scenarios.map(({ id: runId, audit }) => ({ runId, items: audit.items })),
  }, null, 2)}\n`,
);
fs.writeFileSync(
  path.join(outputDir, "contracts_audit.json"),
  `${JSON.stringify({
    generatedAt,
    runs: digest.scenarios.map(({ id: runId, audit }) => ({
      runId,
      contractEventsCount: audit.summary.contractEventsCount,
      contracts: audit.contracts,
    })),
  }, null, 2)}\n`,
);
fs.writeFileSync(
  path.join(outputDir, "events.ndjson"),
  eventLines.length ? `${eventLines.join("\n")}\n` : "",
);
fs.writeFileSync(
  path.join(outputDir, "digest.md"),
  [
    "# Mechanics and Nodes Matrix Digest",
    "",
    `- Result: ${failedChecks.length === 0 ? "PASS" : "FAIL"}`,
    `- Scenarios: ${digest.totals.scenarios}`,
    `- Checks: ${digest.totals.checks} (${digest.totals.passed} passed, ${digest.totals.failed} failed)`,
    `- Seeds: ${seeds.join(", ")}`,
    `- Branches: ${branches.join(", ")}`,
    `- Ticks per scenario: ${ticks}`,
    `- Declared item kinds: ${ITEM_NODE_KINDS.length}`,
    `- Declared modifier operations: ${MOD_OPS.length}`,
    `- Declared contract kinds: ${CONTRACT_KINDS.length}`,
    `- Declared contract states: ${CONTRACT_STATES.length}`,
    "",
    "Machine-readable results and stack traces: `digest.json`.",
    "Tick-level world/economy events: `events.ndjson`.",
    ...(failedChecks.length
      ? ["", "## Failures", "", ...failedChecks.map((failure) =>
          `- \`${failure.scenarioId}\` / \`${failure.id}\`: ${failure.error.message}`,
        )]
      : []),
    "",
  ].join("\n"),
);

console.log(digest.summary);
console.log(`Digest: ${path.join(outputDir, "digest.json")}`);
console.log(`Checks: ${digest.totals.passed}/${digest.totals.checks} passed.`);
if (failedChecks.length > 0) process.exitCode = 1;
