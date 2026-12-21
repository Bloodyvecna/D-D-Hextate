// core/rules/sanity_disgust.js
import { cloneState } from "../state/clone.js";
import { createRng } from "../dice/rng.js";
import {
  MAX_DISTANCE,
  clamp as clampInput,
  normalizeSeed,
} from "../data/probability_tables.js";
import { hasLineOfSight } from "./detection.js";
import { resolveDisgustProbability } from "./probability_resolvers.js";

function clamp(value, min, max) {
  return clampInput(value, min, max);
}

function manhattanDistance(a, b) {
  const ax = Number(a?.x ?? 0);
  const ay = Number(a?.y ?? 0);
  const bx = Number(b?.x ?? 0);
  const by = Number(b?.y ?? 0);
  if (![ax, ay, bx, by].every(Number.isFinite)) return MAX_DISTANCE;
  return clampInput(Math.abs(ax - bx) + Math.abs(ay - by), 0, MAX_DISTANCE);
}

export function evaluateInsanityAccess(player, options = {}) {
  const insanity = clamp(Number(player?.insanity) || 0, 0, 100);
  const sanity = clamp(Number(player?.sanity) || 0, 0, 100);
  const requestedChain = Math.max(1, Number(options.chainCount) || 1);

  const minBrutalInsanity = 50;
  const minChainInsanity = 75;

  const allowed = insanity >= minBrutalInsanity;
  const maxChain =
    insanity >= 90 ? 3 : insanity >= minChainInsanity ? 2 : allowed ? 1 : 0;

  let mentalState = "lucido";
  if (insanity >= 90) {
    mentalState = "impulso_descontrolado";
  } else if (sanity <= 25) {
    mentalState = "inestable";
  } else if (insanity >= 50) {
    mentalState = "desinhibido";
  }

  return {
    allowed,
    insanity,
    sanity,
    mentalState,
    requestedChain,
    effectiveChain: allowed ? Math.min(requestedChain, maxChain) : 0,
    maxChain,
    rollModifiers: {
      precisionMod: mentalState === "impulso_descontrolado" ? -2 : sanity <= 25 ? -1 : 0,
      intimidationMod: insanity >= 75 ? 3 : insanity >= 50 ? 1 : 0,
      stealthNoisePenalty: mentalState === "impulso_descontrolado" ? 2 : 0,
    },
  };
}

export const evaluateBrutalActionAccess = evaluateInsanityAccess;

export function stabilizeSanity(state, options = {}) {
  const nextState = cloneState(state);
  const sanityGain = Math.max(0, Number(options.sanityGain) || 3);
  const insanityDecay = Math.max(0, Number(options.insanityDecay) || 2);

  nextState.player.sanity = clamp((Number(nextState.player.sanity) || 50) + sanityGain, 0, 100);
  nextState.player.insanity = clamp((Number(nextState.player.insanity) || 0) - insanityDecay, 0, 100);

  return {
    nextState,
    sanity: nextState.player.sanity,
    insanity: nextState.player.insanity,
  };
}

export function resolveDisgustForWitnesses(state, roller, options = {}) {
  const nextState = cloneState(state);
  const access = evaluateInsanityAccess(nextState.player, options);
  const seed = normalizeSeed(options.seed ?? nextState.meta?.seed);
  const branchId = typeof options.branchId === "string" && options.branchId.trim()
    ? options.branchId.trim()
    : nextState.meta?.branchId || "main";
  const tick = Math.trunc(clamp(options.tick ?? nextState.meta?.turn ?? 0, 0, Number.MAX_SAFE_INTEGER));

  if (options.actionExecuted === false || !access.allowed) {
    return {
      nextState,
      access,
      disgustChecks: [],
      triggeredVomiting: [],
      triggeredTerror: [],
      events: [],
      mentalDelta: { sanityDelta: 0, insanityDelta: 0 },
    };
  }

  const origin = options.origin ?? nextState.player.position;
  const witnessRadius = clamp(Number(options.witnessRadius) || 7, 1, 100);
  const brutality = clamp(Number(options.brutality) || 75, 10, 100);
  const baseDc = clamp(Number(options.baseDc) || 12, 1, 40);
  const excludeIds = new Set(Array.isArray(options.excludeEnemyIds) ? options.excludeEnemyIds : []);
  const obstacles = nextState.activeZone?.grid?.obstacles || [];

  const disgustChecks = [];
  const triggeredVomiting = [];
  const triggeredTerror = [];
  const events = [];
  const blindWitnessIds = new Set(Array.isArray(options.blindWitnessIds) ? options.blindWitnessIds : []);
  const immuneWitnessIds = new Set(Array.isArray(options.immuneToVomitingIds) ? options.immuneToVomitingIds : []);
  const witnessCount = nextState.activeZone?.enemies?.filter((enemy) =>
    enemy?.alive &&
    !enemy.captured &&
    !excludeIds.has(enemy.id) &&
    manhattanDistance(origin, enemy.position) <= witnessRadius
  ).length || 0;

  function emitEvent(event) {
    events.push({
      ...event,
      eventId: `${branchId}_${seed}_t${tick}_${event.witnessId}_${event.type}`,
      tick,
      seed,
      branchId,
    });
  }

  for (const enemy of nextState.activeZone?.enemies || []) {
    if (!enemy || !enemy.alive || enemy.captured || excludeIds.has(enemy.id)) {
      continue;
    }

    const dist = manhattanDistance(origin, enemy.position);
    if (dist > witnessRadius) {
      emitEvent({
        type: "disgust_witness_skipped",
        witnessId: enemy.id,
        reason: "out_of_range",
        distance: dist,
      });
      continue;
    }

    if (blindWitnessIds.has(enemy.id) || enemy.blind === true) {
      emitEvent({
        type: "disgust_witness_skipped",
        witnessId: enemy.id,
        reason: "blind",
        distance: dist,
      });
      continue;
    }

    const seesEvent = hasLineOfSight(enemy.position, origin, obstacles);
    if (!seesEvent) {
      emitEvent({
        type: "disgust_witness_skipped",
        witnessId: enemy.id,
        reason: "no_line_of_sight",
        distance: dist,
      });
      continue;
    }

    if (!Array.isArray(enemy.conditions)) {
      enemy.conditions = [];
    }

    const nerveMod = Number(enemy.stats?.nerveMod) || 0;
    const prevDisgust = clamp(Number(enemy.disgust?.meter) || 0, 0, 100);
    const threshold = Number(enemy.disgust?.threshold) || 40;
    const proximityBonus = Math.max(0, (witnessRadius - dist) * 4);
    const disgustGain = Math.round(brutality * 0.35 + proximityBonus);
    const newDisgust = clamp(prevDisgust + disgustGain, 0, 100);
    const probabilityTable = resolveDisgustProbability({
      actorState: enemy.awareness?.level || "ignorante",
      weather: nextState.worldClock?.weather || "clear",
      alertLevel: enemy.awareness?.meter >= 85 ? 4 : enemy.awareness?.meter >= 55 ? 3 : enemy.awareness?.meter >= 20 ? 2 : 0,
      lightLevel: options.lightLevel || "penumbra",
      coverFactor: options.coverFactor || "sin_cobertura",
      sanity: nextState.player.sanity,
      insanity: nextState.player.insanity,
      witnessCount,
      distance: dist,
      witnessRadius,
      brutality,
      chainCount: access.effectiveChain,
      witness: {
        immune: immuneWitnessIds.has(enemy.id) || enemy.immuneToVomiting === true,
      },
    });

    const dc = baseDc + Math.floor(brutality / 30) + (access.effectiveChain > 1 ? 2 : 0);
    const checkRng = createRng(seed, `disgust:${branchId}:${tick}:${enemy.id}`);
    const d20 = checkRng.rollDie(20);
    const total = d20 + nerveMod;
    const passed = total >= dc && newDisgust < 85;
    const immuneToVomiting =
      immuneWitnessIds.has(enemy.id) || enemy.immuneToVomiting === true;

    enemy.disgust = {
      meter: newDisgust,
      threshold,
      lastCheck: { d20, nerveMod, total, dc, passed },
    };

    let outcome = "resiste";
    if (!passed && newDisgust >= threshold) {
      if (nerveMod <= -2 || newDisgust >= 75) {
        outcome = "aterrorizado";
        if (!enemy.conditions.includes("aterrorizado")) {
          enemy.conditions.push("aterrorizado");
        }
        triggeredTerror.push(enemy.id);
      } else if (immuneToVomiting) {
        outcome = "resiste_inmunidad";
      } else {
        outcome = "nauseas_vomito";
        if (!enemy.conditions.includes("nauseas_vomito")) {
          enemy.conditions.push("nauseas_vomito");
        }
        triggeredVomiting.push(enemy.id);
      }
    }

    disgustChecks.push({
      enemyId: enemy.id,
      enemyName: enemy.name,
      distance: dist,
      d20,
      nerveMod,
      total,
      dc,
      passed,
      previousDisgust: prevDisgust,
      newDisgust,
      probabilityTable,
      outcome,
    });
    emitEvent({
      type: "disgust_witness_resolved",
      witnessId: enemy.id,
      distance: dist,
      outcome,
      passed,
      d20,
      dc,
      probability: probabilityTable.probability,
    });
  }

  const witnessImpact = (triggeredVomiting.length + triggeredTerror.length) * 3;
  const sanityDelta = -(3 + (access.effectiveChain - 1) * 2);
  const insanityDelta = 4 + (access.effectiveChain - 1) * 2 + witnessImpact;

  nextState.player.sanity = clamp((Number(nextState.player.sanity) || 50) + sanityDelta, 0, 100);
  nextState.player.insanity = clamp((Number(nextState.player.insanity) || 0) + insanityDelta, 0, 100);

  return {
    nextState,
    access: evaluateInsanityAccess(nextState.player, options),
    disgustChecks,
    triggeredVomiting,
    triggeredTerror,
    events,
    mentalDelta: { sanityDelta, insanityDelta },
  };
}