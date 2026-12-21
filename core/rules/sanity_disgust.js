// core/rules/sanity_disgust.js
import { cloneState } from "../state/clone.js";
import { hasLineOfSight } from "./detection.js";
import { resolveDisgustProbability } from "./probability_resolvers.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function manhattanDistance(a, b) {
  return Math.abs((a.x ?? 0) - (b.x ?? 0)) + Math.abs((a.y ?? 0) - (b.y ?? 0));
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

  if (options.actionExecuted === false || !access.allowed) {
    return {
      nextState,
      access,
      disgustChecks: [],
      triggeredVomiting: [],
      triggeredTerror: [],
      mentalDelta: { sanityDelta: 0, insanityDelta: 0 },
    };
  }

  const origin = options.origin ?? nextState.player.position;
  const witnessRadius = Math.max(1, Number(options.witnessRadius) || 7);
  const brutality = clamp(Number(options.brutality) || 75, 10, 100);
  const baseDc = Number(options.baseDc) || 12;
  const excludeIds = new Set(options.excludeEnemyIds || []);
  const obstacles = nextState.activeZone?.grid?.obstacles || [];

  const disgustChecks = [];
  const triggeredVomiting = [];
  const triggeredTerror = [];
  const blindWitnessIds = new Set(options.blindWitnessIds || []);
  const immuneWitnessIds = new Set(options.immuneToVomitingIds || []);
  const witnessCount = nextState.activeZone?.enemies?.filter((enemy) =>
    enemy?.alive &&
    !enemy.captured &&
    !excludeIds.has(enemy.id) &&
    manhattanDistance(origin, enemy.position) <= witnessRadius
  ).length || 0;

  for (const enemy of nextState.activeZone?.enemies || []) {
    if (!enemy.alive || enemy.captured || excludeIds.has(enemy.id)) {
      continue;
    }

    const dist = manhattanDistance(origin, enemy.position);
    if (dist > witnessRadius) {
      continue;
    }

    const seesEvent = hasLineOfSight(enemy.position, origin, obstacles);
    if (!seesEvent) {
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
        blind: blindWitnessIds.has(enemy.id) || enemy.blind === true,
        immune: immuneWitnessIds.has(enemy.id) || enemy.immuneToVomiting === true,
      },
    });

    const dc = baseDc + Math.floor(brutality / 30) + (access.effectiveChain > 1 ? 2 : 0);
    const d20 = roller ? roller.rollDie(20) : 10;
    const total = d20 + nerveMod;
    const passed = total >= dc && newDisgust < 85;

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
    mentalDelta: { sanityDelta, insanityDelta },
  };
}