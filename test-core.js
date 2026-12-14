// test-core.js
import assert from "node:assert/strict";
import { createGameCore } from "./core/index.js";
import { createInitialState } from "./core/state/schema.js";
import { createRoller } from "./core/dice/roller.js";
import { resolveCheck } from "./core/dice/formulas.js";

const roller = createRoller(2026);
const check = resolveCheck(roller, {
  abilityScore: 16,
  proficiencyBonus: 3,
  proficient: true,
  dc: 12,
  extraDice: ["1d6"],
});

assert.equal(typeof check.checkTotal, "number");
assert.equal(check.extraDiceResult.rolls.length, 1);

const initialState = createInitialState({
  seed: 777,
  player: {
    id: "player",
    name: "Operativo",
    position: { zoneId: "sector_01", x: 1, y: 1 },
    sanity: 45,
    insanity: 70,
    stealthState: "hidden",
    extraDice: ["1d6"],
  },
  activeZone: {
    id: "sector_01",
    adjacentZoneIds: ["sector_02"],
    grid: {
      width: 16,
      height: 16,
      obstacles: [{ x: 3, y: 3, blocksVision: true }],
      interactiveProps: [{ id: "pipe_01", type: "pipe", x: 2, y: 1 }],
    },
    enemies: [
      {
        id: "enemy_los",
        name: "Vigía Frontal",
        position: { x: 2, y: 1 },
        stats: { nerveMod: -3 },
        awareness: { level: "ignorante", meter: 0, hasLineOfSight: false },
        disgust: { meter: 30, threshold: 40, lastCheck: null },
      },
      {
        id: "enemy_blocked",
        name: "Centinela Tras Muro",
        position: { x: 4, y: 4 },
        stats: { nerveMod: 4 },
        awareness: { level: "ignorante", meter: 0, hasLineOfSight: false },
        disgust: { meter: 0, threshold: 40, lastCheck: null },
      },
    ],
  },
});

const mainCore = createGameCore({ seed: 777, initialState });
const branchCore = mainCore.forkBranch("rama_ejecucion_brutal");

const stepOut = await branchCore.step({
  type: "brutal_stealth_execution",
  noiseLevel: 1,
  brutalDisgustOptions: {
    sourcePos: { x: 2, y: 1 },
    brutality: 90,
    chainCount: 2,
    witnessRadius: 8,
    baseDc: 14,
  },
});

assert.equal(stepOut.state.meta.branchId, "rama_ejecucion_brutal");
assert.equal(stepOut.mechanicResult.insanityAccess.allowed, true);
assert.ok(stepOut.disgustResults.length >= 1);
assert.equal(mainCore.getState().meta.turn, 0);

console.log("test-core.js OK", {
  checkTotal: check.checkTotal,
  combinedTotal: check.combinedTotal,
  disgustChecks: stepOut.disgustResults,
  triggeredVomiting: stepOut.mechanicResult.triggeredVomiting,
  triggeredTerror: stepOut.mechanicResult.triggeredTerror,
  awarenessSummary: stepOut.detectionResults.map((d) => ({
    id: d.enemyId,
    los: d.hasLineOfSight,
    level: d.newLevel,
    meter: d.newMeter,
  })),
});