import { createRng } from "../dice/rng.js";
import {
  BASE_PROBABILITIES,
  CHAIN_MODIFIERS,
  FACTOR_TABLES,
  clamp,
  clampProbability,
  normalizeProbabilityInputs,
  normalizeSeed,
  PROBABILITY_TABLE_VERSION,
} from "../data/probability_tables.js";

function factor(table, key) {
  return table[key] || { additive: 0, multiplicative: 1 };
}

function combineProbability(base, normalized, extraModifiers = []) {
  const selected = [
    factor(FACTOR_TABLES.actorState, normalized.actorState),
    factor(FACTOR_TABLES.weather, normalized.weather),
    factor(FACTOR_TABLES.noiseLevel, normalized.noiseBand),
    factor(FACTOR_TABLES.alertLevel, String(normalized.alertLevel)),
    factor(FACTOR_TABLES.lightLevel, normalized.lightLevel),
    factor(FACTOR_TABLES.coverFactor, normalized.coverFactor),
    factor(FACTOR_TABLES.insanityTier, normalized.insanityTier),
    ...extraModifiers,
  ];

  let additive = 0;
  let multiplicative = 1;
  for (const modifier of selected) {
    additive += Number(modifier.additive) || 0;
    multiplicative *= Number(modifier.multiplicative) || 1;
  }

  const raw = base + additive;
  const probability = clampProbability(raw * multiplicative);
  return { probability, additive, multiplicative, factors: selected };
}

function createSeededRoller(seed, namespace) {
  return createRng(seed, `probability:${namespace}`);
}

export function resolveStealthProbability(input = {}) {
  const normalized = normalizeProbabilityInputs(input);
  const extra = normalized.noiseLevel >= 85
    ? [{ additive: -0.05, multiplicative: 0.96 }]
    : [];
  const result = combineProbability(BASE_PROBABILITIES.stealth, normalized, extra);
  return {
    tableVersion: PROBABILITY_TABLE_VERSION,
    kind: "stealth",
    normalized,
    ...result,
  };
}

export function resolveExecutionProbability(input = {}) {
  const normalized = normalizeProbabilityInputs(input);
  const chainCount = clamp(Math.trunc(Number(input.chainCount) || 1), 1, 1000);
  const brutal = input.mode === "brutal_execution" || input.mode === "brutal_chaos" || chainCount > 1;
  const allowed = !brutal || normalized.insanity >= 50;
  if (!allowed) {
    return {
      tableVersion: PROBABILITY_TABLE_VERSION,
      kind: brutal ? "brutal_execution" : "normal_execution",
      normalized,
      chainCount,
      allowed: false,
      probability: 0,
      additive: 0,
      multiplicative: 0,
      factors: [],
      reason: "insanidad_insuficiente",
    };
  }

  const cappedChain = Math.min(chainCount, brutal ? 3 : 1);
  const chainModifier = CHAIN_MODIFIERS[cappedChain] || CHAIN_MODIFIERS[1];
  const extra = [chainModifier];
  if (input.restrained) extra.push({ additive: 0.12, multiplicative: 1.08 });
  if (input.usedProp) extra.push({ additive: 0.08, multiplicative: 1.05 });

  const base = brutal ? BASE_PROBABILITIES.brutal_execution : BASE_PROBABILITIES.normal_execution;
  const result = combineProbability(base, normalized, extra);
  return {
    tableVersion: PROBABILITY_TABLE_VERSION,
    kind: brutal ? "brutal_execution" : "normal_execution",
    normalized,
    chainCount,
    allowed: true,
    ...result,
  };
}

export function resolveSubmissionProbability(input = {}) {
  const normalized = normalizeProbabilityInputs(input);
  const extra = [];
  if (input.restrained) extra.push({ additive: 0.16, multiplicative: 1.12 });
  if (input.usedProp) extra.push({ additive: 0.06, multiplicative: 1.04 });

  const kind = input.mode === "capture" ? "capture" : "grapple_submit";
  const base = kind === "capture" ? BASE_PROBABILITIES.capture : BASE_PROBABILITIES.grapple_submit;
  const result = combineProbability(base, normalized, extra);
  return {
    tableVersion: PROBABILITY_TABLE_VERSION,
    kind,
    normalized,
    ...result,
  };
}

export function resolveDisgustProbability(input = {}) {
  const normalized = normalizeProbabilityInputs(input);
  const witnessRadius = clamp(Number(input.witnessRadius) || 7, 1, 100);
  const witness = input.witness || {};
  if (witness.immune || input.immuneToVomiting) {
    return {
      tableVersion: PROBABILITY_TABLE_VERSION,
      kind: "disgust",
      normalized,
      probability: 0,
      additive: 0,
      multiplicative: 0,
      factors: [],
      edgeCase: "immune_to_vomiting",
    };
  }
  if (witness.blind || input.blindWitness) {
    return {
      tableVersion: PROBABILITY_TABLE_VERSION,
      kind: "disgust",
      normalized,
      probability: 0,
      additive: 0,
      multiplicative: 0,
      factors: [],
      edgeCase: "blind_witness",
    };
  }
  if (witness.outOfRange || normalized.distance > witnessRadius) {
    return {
      tableVersion: PROBABILITY_TABLE_VERSION,
      kind: "disgust",
      normalized,
      probability: 0,
      additive: 0,
      multiplicative: 0,
      factors: [],
      edgeCase: "out_of_range",
    };
  }

  const brutality = clamp(Number(input.brutality) || 75, 10, 100);
  const chainCount = clamp(Math.trunc(Number(input.chainCount) || 1), 1, 1000);
  const distanceFactor = clamp(1 - normalized.distance / witnessRadius, 0, 1);
  const extra = [
    { additive: (brutality - 50) * 0.003, multiplicative: 0.88 + brutality / 800 },
    { additive: normalized.witnessCount > 1 ? Math.min(0.12, normalized.witnessCount * 0.02) : 0, multiplicative: 1 },
    { additive: distanceFactor * 0.10, multiplicative: 1 },
    CHAIN_MODIFIERS[Math.min(chainCount, 3)] || CHAIN_MODIFIERS[1],
  ];
  const result = combineProbability(BASE_PROBABILITIES.disgust, normalized, extra);
  return {
    tableVersion: PROBABILITY_TABLE_VERSION,
    kind: "disgust",
    normalized,
    brutality,
    chainCount,
    distanceFactor,
    ...result,
  };
}

export function resolveProbabilisticCheck(input = {}) {
  const seed = normalizeSeed(input.seed);
  const kind = input.kind || "stealth";
  const branchId = typeof input.branchId === "string" && input.branchId.trim()
    ? input.branchId.trim()
    : "main";
  const probabilityInput = resolveStealthProbability(input);
  let resolution;

  if (kind === "execution_normal" || kind === "normal_execution") {
    resolution = resolveExecutionProbability({ ...input, mode: "normal_execution" });
  } else if (kind === "execution_brutal" || kind === "brutal_execution" || kind === "brutal_chaos") {
    resolution = resolveExecutionProbability({ ...input, mode: "brutal_execution" });
  } else if (kind === "submission" || kind === "grapple_submit") {
    resolution = resolveSubmissionProbability({ ...input, mode: "grapple_submit" });
  } else if (kind === "capture") {
    resolution = resolveSubmissionProbability({ ...input, mode: "capture" });
  } else if (kind === "disgust") {
    resolution = resolveDisgustProbability(input);
  } else {
    resolution = probabilityInput;
  }

  const rng = createSeededRoller(seed, `${branchId}:${kind}`);
  const d20 = rng.rollDie(20);
  const extraDie = kind.includes("execution") || kind === "brutal_chaos" ? rng.rollDie(6) : null;
  const probabilityRoll = rng.nextFloat();

  const checkUnavailable = resolution.allowed === false || Boolean(resolution.edgeCase);
  let success = !checkUnavailable && probabilityRoll <= resolution.probability;
  const isSubmission = ["submission", "grapple_submit"].includes(kind);
  if (isSubmission && d20 === 1) success = false;
  if (!checkUnavailable && d20 === 20) success = true;

  return {
    seed,
    branchId,
    kind,
    resolution,
    probability: resolution.probability,
    d20,
    extraDie,
    d20Check: extraDie ? d20 + extraDie : d20,
    probabilityRoll,
    success,
    criticalSuccess: d20 === 20,
    criticalFailure: d20 === 1,
  };
}
