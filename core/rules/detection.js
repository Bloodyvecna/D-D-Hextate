// core/rules/detection.js
import { cloneState } from "../state/clone.js";
import { AWARENESS_LEVELS } from "../state/schema.js";

const LEVEL_THRESHOLDS = [
  { level: "alerta", minMeter: 85 },
  { level: "buscando", minMeter: 55 },
  { level: "sospechoso", minMeter: 20 },
  { level: "ignorante", minMeter: 0 },
];

const TIME_VISIBILITY_FACTOR = {
  dawn: 0.9,
  day: 1.15,
  dusk: 0.85,
  night: 0.65,
};

const WEATHER_VISIBILITY_FACTOR = {
  clear: 1.0,
  rain: 0.8,
  fog: 0.6,
  storm: 0.7,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getDistance(a, b) {
  const dx = (a?.x ?? 0) - (b?.x ?? 0);
  const dy = (a?.y ?? 0) - (b?.y ?? 0);
  return Math.hypot(dx, dy);
}

export function hasLineOfSight(from, to, obstacles = []) {
  const blockingSet = new Set(
    obstacles
      .filter((obs) => obs && obs.blocksVision !== false)
      .map((obs) => `${Math.round(obs.x)},${Math.round(obs.y)}`)
  );

  let x0 = Math.round(from.x);
  let y0 = Math.round(from.y);
  const x1 = Math.round(to.x);
  const y1 = Math.round(to.y);

  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (!(x0 === x1 && y0 === y1)) {
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }

    if (x0 === x1 && y0 === y1) {
      break;
    }

    if (blockingSet.has(`${x0},${y0}`)) {
      return false;
    }
  }

  return true;
}

export function resolveAwarenessLevel(meter) {
  const safeMeter = clamp(Number(meter) || 0, 0, 100);
  for (const entry of LEVEL_THRESHOLDS) {
    if (safeMeter >= entry.minMeter) {
      return entry.level;
    }
  }
  return "ignorante";
}

export function computePerceptionInitiative(enemies = []) {
  const levelWeight = {
    alerta: 300,
    buscando: 200,
    sospechoso: 100,
    ignorante: 0,
  };

  return enemies
    .filter((enemy) => enemy && enemy.alive !== false && !enemy.captured)
    .map((enemy) => {
      const level = enemy.awareness?.level ?? "ignorante";
      const meter = Number(enemy.awareness?.meter) || 0;
      const losBonus = enemy.awareness?.hasLineOfSight ? 25 : 0;
      const score = (levelWeight[level] ?? 0) + meter + losBonus;
      return {
        enemyId: enemy.id,
        name: enemy.name,
        level,
        meter,
        hasLineOfSight: Boolean(enemy.awareness?.hasLineOfSight),
        score,
      };
    })
    .sort((a, b) => b.score - a.score);
}

export function evaluateZoneDetection(state, options = {}) {
  const nextState = cloneState(state);
  const {
    noiseLevel = 0,
    sightRange = 10,
    hearingRange = 8,
  } = options;
  const environmentVars = nextState.activeZone?.environmentVars || {};
  const rawEnvironmentNoise = Number(environmentVars.noiseMultiplier ?? 1);
  const environmentNoise = Number.isFinite(rawEnvironmentNoise)
    ? clamp(rawEnvironmentNoise, 0, 4)
    : 1;
  const effectiveNoiseLevel = Math.max(0, Number(noiseLevel) || 0) * environmentNoise;

  const player = nextState.player;
  const activeZone = nextState.activeZone;
  const obstacles = activeZone?.grid?.obstacles ?? [];
  const enemies = activeZone?.enemies ?? [];

  const timeFactor =
    TIME_VISIBILITY_FACTOR[nextState.worldClock?.timeBlock] ?? 1.0;
  const weatherFactor =
    WEATHER_VISIBILITY_FACTOR[nextState.worldClock?.weather] ?? 1.0;

  const stealthMultiplier =
    player.stealthState === "hidden"
      ? 0.45
      : player.stealthState === "grappling"
      ? 0.85
      : 1.25;

  const detectionResults = [];
  let alertTriggered = false;

  for (const enemy of enemies) {
    if (!enemy || enemy.alive === false || enemy.captured) {
      continue;
    }

    const prevLevel = enemy.awareness?.level ?? "ignorante";
    const prevMeter = Number(enemy.awareness?.meter) || 0;

    const dist = getDistance(enemy.position, player.position);
    const los = dist <= sightRange && hasLineOfSight(enemy.position, player.position, obstacles);

    let delta = 0;

    if (los) {
      const proximityFactor = clamp(1.4 - dist / Math.max(1, sightRange), 0.2, 1.4);
      delta += 35 * proximityFactor * timeFactor * weatherFactor * stealthMultiplier;
    } else if (prevLevel === "buscando" || prevLevel === "alerta") {
      delta -= 12;
    } else {
      delta -= 6;
    }

    const effectiveHearing = hearingRange + effectiveNoiseLevel * 1.5;
    if (dist <= effectiveHearing && effectiveNoiseLevel > 0) {
      const noiseFactor = clamp(1 - dist / Math.max(1, effectiveHearing), 0.15, 1);
      delta += (15 + effectiveNoiseLevel * 6) * noiseFactor;
    }

    const nextMeter = clamp(Math.round(prevMeter + delta), 0, 100);
    const nextLevel = resolveAwarenessLevel(nextMeter);

    enemy.awareness = {
      level: nextLevel,
      meter: nextMeter,
      hasLineOfSight: los,
      lastKnownPlayerPos:
        los || (effectiveNoiseLevel > 0 && dist <= effectiveHearing)
          ? { x: player.position.x, y: player.position.y }
          : enemy.awareness?.lastKnownPlayerPos ?? null,
    };

    if (nextLevel === "alerta" && prevLevel !== "alerta") {
      alertTriggered = true;
    }

    detectionResults.push({
      enemyId: enemy.id,
      name: enemy.name,
      distance: Number(dist.toFixed(2)),
      hasLineOfSight: los,
      previousLevel: prevLevel,
      newLevel: nextLevel,
      previousMeter: prevMeter,
      newMeter: nextMeter,
      levelChanged: AWARENESS_LEVELS.indexOf(nextLevel) !== AWARENESS_LEVELS.indexOf(prevLevel),
    });
  }

  const anyAlert = enemies.some(
    (e) => e && e.alive !== false && !e.captured && e.awareness?.level === "alerta"
  );
  const anySuspiciousOrSearching = enemies.some(
    (e) =>
      e &&
      e.alive !== false &&
      !e.captured &&
      (e.awareness?.level === "sospechoso" || e.awareness?.level === "buscando")
  );

  if (anyAlert) {
    nextState.meta.phase = "combat";
  } else if (anySuspiciousOrSearching) {
    nextState.meta.phase = "stealth_tension";
  } else {
    nextState.meta.phase = "exploration";
  }

  return {
    nextState,
    detectionResults,
    alertTriggered,
    initiativeOrder: computePerceptionInitiative(nextState.activeZone.enemies),
  };
}