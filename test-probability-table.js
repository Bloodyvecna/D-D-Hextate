import assert from "node:assert/strict";
import {
  resolveProbabilisticCheck,
  resolveDisgustProbability,
  resolveSubmissionProbability,
} from "./core/rules/probability_resolvers.js";
import { createInitialState } from "./core/state/schema.js";
import { resolveDisgustForWitnesses } from "./core/rules/sanity_disgust.js";

const normalized = resolveDisgustProbability({
  actorState: "invalid",
  weather: "unknown",
  noiseLevel: 10000,
  alertLevel: 99,
  lightLevel: "invalid",
  coverFactor: "invalid",
  sanity: -10,
  insanity: 500,
  insanityTier: "invalid",
  witnessCount: 100000,
  distance: 1000000,
});
assert.equal(normalized.normalized.actorState, "ignorante");
assert.equal(normalized.normalized.weather, "clear");
assert.equal(normalized.normalized.noiseLevel, 100);
assert.equal(normalized.normalized.alertLevel, 4);
assert.equal(normalized.normalized.lightLevel, "penumbra");
assert.equal(normalized.normalized.coverFactor, "sin_cobertura");
assert.equal(normalized.normalized.sanity, 0);
assert.equal(normalized.normalized.insanity, 100);
assert.equal(normalized.normalized.insanityTier, "impulso_descontrolado");
assert.equal(normalized.normalized.witnessCount, 1000);
assert.equal(normalized.normalized.distance, 10000);

for (const seed of [1337, 4242, 9001]) {
  const result = resolveProbabilisticCheck({
    seed,
    kind: "brutal_execution",
    mode: "brutal_execution",
    actorState: "oculto",
    weather: "fog",
    noiseLevel: 20,
    alertLevel: 1,
    lightLevel: "sombra",
    coverFactor: "parcial",
    sanity: 30,
    insanity: 85,
    chainCount: 2,
  });
  assert.equal(result.seed, seed);
  assert.equal(result.resolution.allowed, true);
  assert.ok(result.d20 >= 1 && result.d20 <= 20);
  assert.ok(result.extraDie >= 1 && result.extraDie <= 6);
  assert.ok(result.probability >= 0 && result.probability <= 1);
  assert.equal(result.d20Check >= 2 && result.d20Check <= 26, true);

  const repeated = resolveProbabilisticCheck({
    seed,
    kind: "brutal_execution",
    mode: "brutal_execution",
    actorState: "oculto",
    weather: "fog",
    noiseLevel: 20,
    alertLevel: 1,
    lightLevel: "sombra",
    coverFactor: "parcial",
    sanity: 30,
    insanity: 85,
    chainCount: 2,
  });
  assert.deepEqual(result, repeated);
}

for (const seed of [1337, 4242, 9001]) {
  const mainResult = resolveProbabilisticCheck({
    seed,
    branchId: "main",
    kind: "normal_execution",
    actorState: "oculto",
    weather: "clear",
    noiseLevel: "bajo",
    alertLevel: 0,
    lightLevel: "sombra",
    coverFactor: "parcial",
    sanity: 60,
    insanity: 40,
  });
  const chaosResult = resolveProbabilisticCheck({
    seed,
    branchId: "brutal_chaos",
    kind: "brutal_chaos",
    mode: "brutal_chaos",
    actorState: "oculto",
    weather: "clear",
    noiseLevel: "bajo",
    alertLevel: 0,
    lightLevel: "sombra",
    coverFactor: "parcial",
    sanity: 15,
    insanity: 90,
    chainCount: 3,
  });
  const repeatedMain = resolveProbabilisticCheck({
    seed,
    branchId: "main",
    kind: "normal_execution",
    actorState: "oculto",
    weather: "clear",
    noiseLevel: "bajo",
    alertLevel: 0,
    lightLevel: "sombra",
    coverFactor: "parcial",
    sanity: 60,
    insanity: 40,
  });
  const repeatedChaos = resolveProbabilisticCheck({
    seed,
    branchId: "brutal_chaos",
    kind: "brutal_chaos",
    mode: "brutal_chaos",
    actorState: "oculto",
    weather: "clear",
    noiseLevel: "bajo",
    alertLevel: 0,
    lightLevel: "sombra",
    coverFactor: "parcial",
    sanity: 15,
    insanity: 90,
    chainCount: 3,
  });

  assert.equal(mainResult.branchId, "main");
  assert.equal(chaosResult.branchId, "brutal_chaos");
  assert.equal(mainResult.seed, seed);
  assert.equal(chaosResult.seed, seed);
  assert.equal(mainResult.resolution.kind, "normal_execution");
  assert.equal(chaosResult.resolution.kind, "brutal_execution");
  assert.deepEqual(mainResult, repeatedMain);
  assert.deepEqual(chaosResult, repeatedChaos);
  assert.notEqual(mainResult.probability, chaosResult.probability);

  const mainStream = resolveProbabilisticCheck({
    seed,
    branchId: "main",
    kind: "brutal_execution",
    mode: "brutal_execution",
    insanity: 90,
  });
  const chaosStream = resolveProbabilisticCheck({
    seed,
    branchId: "brutal_chaos",
    kind: "brutal_execution",
    mode: "brutal_execution",
    insanity: 90,
  });
  assert.notEqual(mainStream.probabilityRoll, chaosStream.probabilityRoll);
}

const immune = resolveDisgustProbability({
  witness: { immune: true },
  witnessCount: 1,
  distance: 2,
  witnessRadius: 7,
});
assert.equal(immune.edgeCase, "immune_to_vomiting");
assert.equal(immune.probability, 0);

const blind = resolveDisgustProbability({
  witness: { blind: true },
  witnessCount: 1,
  distance: 2,
  witnessRadius: 7,
});
assert.equal(blind.edgeCase, "blind_witness");

const outOfRange = resolveDisgustProbability({
  witnessCount: 1,
  distance: 12,
  witnessRadius: 7,
});
assert.equal(outOfRange.edgeCase, "out_of_range");

let criticalSubmission = null;
for (let seed = 1; seed <= 500; seed += 1) {
  const candidate = resolveProbabilisticCheck({
    seed,
    kind: "submission",
    actorState: "alerta",
    noiseLevel: "extremo",
    restrained: false,
  });
  if (candidate.criticalFailure) {
    criticalSubmission = candidate;
    break;
  }
}
assert.ok(criticalSubmission);
assert.equal(criticalSubmission.success, false);

const capture = resolveSubmissionProbability({
  mode: "capture",
  restrained: true,
  usedProp: true,
});
assert.equal(capture.kind, "capture");
assert.ok(capture.probability >= 0 && capture.probability <= 1);

const disgustState = createInitialState({
  seed: 4242,
  branchId: "main",
  player: {
    position: { x: 0, y: 0 },
    sanity: 30,
    insanity: 85,
  },
  activeZone: {
    enemies: [
      {
        id: "immune",
        position: { x: 1, y: 0 },
        stats: { nerveMod: 0 },
        disgust: { meter: 35, threshold: 40 },
      },
      {
        id: "blind",
        position: { x: 0, y: 1 },
        blind: true,
      },
      {
        id: "far",
        position: { x: 20, y: 20 },
      },
    ],
  },
});
disgustState.activeZone.enemies[1].blind = true;
const originalDisgustState = structuredClone(disgustState);
const disgustResult = resolveDisgustForWitnesses(disgustState, null, {
  origin: { x: 0, y: 0 },
  witnessRadius: 5,
  brutality: 30,
  baseDc: 12,
  tick: 7,
  chainCount: 2,
  immuneToVomitingIds: ["immune"],
});
assert.deepEqual(disgustState, originalDisgustState);
const immuneCheck = disgustResult.disgustChecks.find((check) => check.enemyId === "immune");
assert.equal(immuneCheck.outcome, "resiste_inmunidad");
assert.equal(disgustResult.triggeredVomiting.includes("immune"), false);
assert.ok(disgustResult.events.some((event) => event.witnessId === "blind" && event.reason === "blind"));
assert.ok(disgustResult.events.some((event) => event.witnessId === "far" && event.reason === "out_of_range"));
for (const event of disgustResult.events) {
  assert.equal(typeof event.eventId, "string");
  assert.equal(event.tick, 7);
  assert.equal(event.seed, 4242);
  assert.equal(event.branchId, "main");
}

console.log("test-probability-table.js OK");
