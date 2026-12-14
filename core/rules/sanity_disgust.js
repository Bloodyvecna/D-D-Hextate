// core/rules/sanity_disgust.js
import { cloneState } from "../state/clone.js";
import { hasLineOfSight } from "./detection.js";

const DEFAULT_BRUTAL_INSANITY_THRESHOLD = 45;
const DEFAULT_CHAIN_INSANITY_THRESHOLD = 60;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getDistance(a, b) {
  const dx = (a?.x ?? 0) - (b?.x ?? 0);
  const dy = (a?.y ?? 0) - (b?.y ?? 0);
  return Math.hypot(dx, dy);
}

function addConditionUnique(enemy, conditionName) {
  if (!Array.isArray(enemy.conditions)) {
    enemy.conditions = [];
  }
  if (!enemy.conditions.includes(conditionName)) {
    enemy.conditions.push(conditionName);
  }
}

export function evaluateInsanityAccess(player, options = {}) {
  const insanity = clamp(Number(player?.insanity) || 0, 0, 100);
  const chainCount = Math.max(1, Number(options.chainCount) || 1);
  const requiredInsanity =
    Number(options.insanityThreshold) ||
    (chainCount > 1
      ? DEFAULT_CHAIN_INSANITY_THRESHOLD
      : DEFAULT_BRUTAL_INSANITY_THRESHOLD);

  return {
    allowed: insanity >= requiredInsanity,
    currentInsanity: insanity,
    requiredInsanity,
    chainCount,
  };
}

export function resolveDisgustForWitnesses(state, roller, options = {}) {
  const nextState = cloneState(state);
  const {
    sourcePos = nextState.player.position,
    brutality = 65,
    chainCount = 1,
    witnessRadius = 8,
    baseDc = 13,
    targetEnemyId = null,
    insanityCost = 4,
    sanityCost = 5,
  } = options;

  const access = evaluateInsanityAccess(nextState.player, options);
  if (!access.allowed) {
    return {
      nextState,
      access,
      disgustChecks: [],
      triggeredVomiting: [],
      triggeredTerror: [],
    };
  }

  const safeBrutality = clamp(Number(brutality) || 50, 1, 100);
  const safeChain = Math.max(1, Number(chainCount) || 1);
  const obstacles = nextState.activeZone?.grid?.obstacles ?? [];
  const enemies = nextState.activeZone?.enemies ?? [];

  nextState.player.insanity = clamp(
    (Number(nextState.player.insanity) || 0) + (safeChain > 1 ? insanityCost + 3 : insanityCost),
    0,
    100
  );
  nextState.player.sanity = clamp(
    (Number(nextState.player.sanity) || 0) - (safeChain > 1 ? sanityCost + 4 : sanityCost),
    0,
    100
  );

  const disgustChecks = [];
  const triggeredVomiting = [];
  const triggeredTerror = [];

  for (const enemy of enemies) {
    if (!enemy || enemy.alive === false || enemy.captured || enemy.id === targetEnemyId) {
      continue;
    }

    const dist = getDistance(enemy.position, sourcePos);
    const los = hasLineOfSight(enemy.position, sourcePos, obstacles);

    if (dist > witnessRadius || (!los && dist > 2.5)) {
      continue;
    }

    const proximityFactor = clamp(1.35 - dist / Math.max(1, witnessRadius), 0.35, 1.35);
    const chainMultiplier = 1 + (safeChain - 1) * 0.25;
    const losMultiplier = los ? 1.15 : 0.75;

    const addedDisgust = Math.round(
      (safeBrutality * 0.45 + safeChain * 12) * proximityFactor * chainMultiplier * losMultiplier
    );

    const prevMeter = clamp(Number(enemy.disgust?.meter) || 0, 0, 100);
    const nextMeter = clamp(prevMeter + addedDisgust, 0, 100);
    const threshold = Number(enemy.disgust?.threshold) || 40;

    let checkRecord = null;

    if (nextMeter >= threshold || safeChain > 1 || safeBrutality >= 75) {
      const d20 = roller.rollD20();
      const nerveMod = Number(enemy.stats?.nerveMod) || 0;
      const meterPenalty = Math.floor(nextMeter / 35);
      const dc =
        baseDc +
        Math.floor(safeBrutality / 25) +
        (safeChain - 1) * 2 +
        meterPenalty;

      const total = d20.chosen + nerveMod;
      const passed = d20.isCritSuccess || (!d20.isCritFail && total >= dc);

      let outcome = "compostura";
      if (!passed) {
        const deficit = dc - total;
        if (nextMeter >= 80 || deficit >= 6 || d20.isCritFail) {
          outcome = "terror";
          addConditionUnique(enemy, "aterrorizado");
          triggeredTerror.push(enemy.id);
        } else {
          outcome = "vomito";
          addConditionUnique(enemy, "nauseas_vomito");
          triggeredVomiting.push(enemy.id);
        }
      }

      checkRecord = {
        enemyId: enemy.id,
        name: enemy.name,
        d20: d20.chosen,
        nerveMod,
        total,
        dc,
        passed,
        outcome,
        disgustMeter: nextMeter,
      };
    }

    enemy.disgust = {
      meter: nextMeter,
      threshold,
      lastCheck: checkRecord,
    };

    disgustChecks.push({
      enemyId: enemy.id,
      name: enemy.name,
      distance: Number(dist.toFixed(2)),
      hasLineOfSight: los,
      addedDisgust,
      previousMeter: prevMeter,
      newMeter: nextMeter,
      check: checkRecord,
    });
  }

  return {
    nextState,
    access,
    disgustChecks,
    triggeredVomiting,
    triggeredTerror,
  };
}