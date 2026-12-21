import assert from "node:assert/strict";
import {
  resolveProbabilisticCheck,
  resolveDisgustProbability,
  resolveSubmissionProbability,
} from "./core/rules/probability_resolvers.js";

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

console.log("test-probability-table.js OK");
