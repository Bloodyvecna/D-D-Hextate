// core/rules/enemy_ai.js
export const CARDINAL_TO_YAW = Object.freeze({
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
});

const ARCHETYPE_PROFILES = Object.freeze({
  animal: Object.freeze({
    visionWeight: 1.05,
    noiseWeight: 1.45,
    peripheralMultiplier: 0.62,
    fovDeg: 85,
    peripheralDeg: 210,
    searchTTL: 3,
    canCallReinforcements: false,
    flankBias: 0.35,
    ambushBias: 0.65,
  }),
  sentient: Object.freeze({
    visionWeight: 1.15,
    noiseWeight: 1.0,
    peripheralMultiplier: 0.45,
    fovDeg: 75,
    peripheralDeg: 165,
    searchTTL: 5,
    canCallReinforcements: true,
    flankBias: 0.3,
    ambushBias: 0.2,
  }),
  intelligent: Object.freeze({
    visionWeight: 1.25,
    noiseWeight: 0.9,
    peripheralMultiplier: 0.5,
    fovDeg: 80,
    peripheralDeg: 180,
    searchTTL: 7,
    canCallReinforcements: true,
    flankBias: 0.75,
    ambushBias: 0.35,
  }),
});

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function normalizeDeg(deg) {
  const m = Number(deg) % 360;
  return m < 0 ? m + 360 : m;
}

export function yawToCardinal(yawDeg) {
  const deg = normalizeDeg(yawDeg);
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const idx = Math.round(deg / 45) % 8;
  return dirs[idx];
}

function angleBetweenPointsDeg(from, to) {
  const dx = (to?.x ?? 0) - (from?.x ?? 0);
  const dy = (to?.y ?? 0) - (from?.y ?? 0);
  // 0 = Norte (-y), 90 = Este (+x)
  const rad = Math.atan2(dx, -dy);
  return normalizeDeg((rad * 180) / Math.PI);
}

function angularDiffDeg(a, b) {
  const diff = Math.abs(normalizeDeg(a) - normalizeDeg(b)) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function distanceChebyshev(a, b) {
  const dx = (a?.x ?? 0) - (b?.x ?? 0);
  const dy = (a?.y ?? 0) - (b?.y ?? 0);
  return Math.hypot(dx, dy);
}

function hasLineOfSight(from, to, obstacles = []) {
  const blocking = obstacles.filter((o) => o && o.blocksVision !== false);
  if (blocking.length === 0) return true;

  const x0 = from.x;
  const y0 = from.y;
  const x1 = to.x;
  const y1 = to.y;
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 4));

  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const sx = Math.round(x0 + (x1 - x0) * t);
    const sy = Math.round(y0 + (y1 - y0) * t);
    if ((sx === x0 && sy === y0) || (sx === x1 && sy === y1)) continue;
    if (blocking.some((o) => o.x === sx && o.y === sy)) {
      return false;
    }
  }
  return true;
}

export function computeVisionCone(enemy, targetPos, obstacles = [], profile = ARCHETYPE_PROFILES.sentient) {
  const visionCfg = enemy?.vision || {};
  const range = Math.max(1, Number(visionCfg.range) || 8);
  const fovDeg = Number(visionCfg.fovDeg) || profile.fovDeg;
  const peripheralDeg = Math.max(fovDeg, Number(visionCfg.peripheralDeg) || profile.peripheralDeg);
  const peripheralMultiplier = clamp(
    Number(visionCfg.peripheralMultiplier ?? profile.peripheralMultiplier),
    0.05,
    1
  );
  const losRequired = visionCfg.losRequired !== false;

  const facingYaw =
    typeof enemy?.facing?.yawDeg === "number"
      ? normalizeDeg(enemy.facing.yawDeg)
      : CARDINAL_TO_YAW[enemy?.facing?.cardinal] ?? 180;

  const dist = distanceChebyshev(enemy?.position, targetPos);
  if (dist > range) {
    return { inRange: false, zone: "out_of_range", multiplier: 0, hasLineOfSight: false, deltaDeg: 180, dist, facingYaw };
  }

  const bearing = angleBetweenPointsDeg(enemy?.position, targetPos);
  const deltaDeg = angularDiffDeg(facingYaw, bearing);
  const clearLos = hasLineOfSight(enemy?.position || { x: 0, y: 0 }, targetPos || { x: 0, y: 0 }, obstacles);
  const visible = losRequired ? clearLos : true;

  let zone = "blind";
  let multiplier = 0;

  if (visible && deltaDeg <= fovDeg / 2) {
    zone = "central";
    multiplier = 1;
  } else if (visible && deltaDeg <= peripheralDeg / 2) {
    zone = "peripheral";
    multiplier = peripheralMultiplier;
  }

  return {
    inRange: true,
    zone,
    multiplier,
    hasLineOfSight: clearLos,
    deltaDeg: Number(deltaDeg.toFixed(1)),
    bearing: Number(bearing.toFixed(1)),
    dist: Number(dist.toFixed(2)),
    facingYaw,
  };
}

export function computePerceptionScore(enemy, state, noiseLevel = 0, profile = ARCHETYPE_PROFILES.sentient) {
  const playerPos = state?.player?.position || { x: 0, y: 0 };
  const obstacles = state?.activeZone?.grid?.obstacles || [];
  const cone = computeVisionCone(enemy, playerPos, obstacles, profile);

  const weather = state?.worldClock?.weather || "clear";
  const timeBlock = state?.worldClock?.timeBlock || "dusk";
  const lightMod =
    (timeBlock === "night" ? 0.65 : timeBlock === "dusk" ? 0.85 : 1.0) *
    (weather === "fog" || weather === "storm" ? 0.72 : 1.0);

  const stealthPenalty = state?.player?.stealthState === "hidden" ? 0.65 : 1.0;
  const environmentVars = state?.activeZone?.environmentVars || {};
  const rawPerceptionMultiplier = Number(environmentVars.perceptionMultiplier ?? 1);
  const rawNoiseMultiplier = Number(environmentVars.noiseMultiplier ?? 1);
  const perceptionMultiplier = Number.isFinite(rawPerceptionMultiplier)
    ? clamp(rawPerceptionMultiplier, 0, 4)
    : 1;
  const noiseMultiplier = Number.isFinite(rawNoiseMultiplier)
    ? clamp(rawNoiseMultiplier, 0, 4)
    : 1;
  const distFactor = cone.inRange ? clamp(1 - cone.dist / Math.max(1, Number(enemy?.vision?.range) || 8), 0.1, 1) : 0;

  const visionScore = cone.multiplier * distFactor * lightMod * stealthPenalty * profile.visionWeight * 20 * perceptionMultiplier;
  const noiseDistFactor = clamp(1 - cone.dist / 14, 0, 1);
  const noiseScore = Math.max(0, Number(noiseLevel) || 0) * noiseDistFactor * profile.noiseWeight * 2.2 * perceptionMultiplier * noiseMultiplier;

  const conditions = Array.isArray(enemy?.conditions) ? enemy.conditions : [];
  const conditionMod = conditions.includes("aterrorizado") ? 0.25 : conditions.includes("nauseas_vomito") ? 0.5 : 1.0;

  const total = Number(((visionScore + noiseScore) * conditionMod).toFixed(2));
  return { total, visionScore: Number(visionScore.toFixed(2)), noiseScore: Number(noiseScore.toFixed(2)), cone };
}

function pickBestCover(enemy, playerPos, coverPositions = []) {
  if (!Array.isArray(coverPositions) || coverPositions.length === 0) return null;
  const ePos = enemy?.position || { x: 0, y: 0 };
  let best = null;
  let bestScore = -Infinity;

  for (const c of coverPositions) {
    if (!c || typeof c.x !== "number" || typeof c.y !== "number") continue;
    const dEnemy = distanceChebyshev(ePos, c);
    const dPlayer = distanceChebyshev(playerPos, c);
    // Favorece cobertura cercana sin pegarse al jugador
    const score = dPlayer * 1.4 - dEnemy * 0.9;
    if (score > bestScore) {
      bestScore = score;
      best = { x: c.x, y: c.y };
    }
  }
  return best;
}

function rollFallback(rng, sides, fallback) {
  if (rng && typeof rng.rollDie === "function") return rng.rollDie(sides);
  return fallback;
}

/**
 * IA parametrica y determinista por arquetipo (animal, sentient, intelligent)
 * sobre una base compartida de cono periferico, oclusion y memoria estilo Alien: Isolation.
 */
export function decideEnemyAction(state, enemyId, rng, options = {}) {
  const enemies = state?.activeZone?.enemies || [];
  const enemy = enemies.find((e) => e.id === enemyId);
  if (!enemy || enemy.alive === false || enemy.captured) {
    return { enemyId, archetype: "none", intent: "hold", targetPos: null, nextFacing: null, actionPayload: null, reason: "inactive" };
  }

  const archetype = ARCHETYPE_PROFILES[enemy.aiArchetype] ? enemy.aiArchetype : "sentient";
  const profile = ARCHETYPE_PROFILES[archetype];
  const conditions = Array.isArray(enemy.conditions) ? enemy.conditions : [];
  const playerPos = state?.player?.position || { x: 0, y: 0 };
  const noiseLevel = Number(options.noiseLevel ?? state?.lastNoiseLevel ?? 0);
  const coverPositions = state?.activeZone?.grid?.coverPositions || state?.activeZone?.grid?.interactiveProps || [];

  const perception = computePerceptionScore(enemy, state, noiseLevel, profile);
  const prevMem = enemy.aiMemory || {
    lastKnownPlayerPos: null,
    searchTTL: 0,
    callCooldown: Math.max(0, Number(enemy.callCooldown) || 0),
  };

  const nextMemory = {
    lastKnownPlayerPos: prevMem.lastKnownPlayerPos ? { ...prevMem.lastKnownPlayerPos } : null,
    searchTTL: Math.max(0, Number(prevMem.searchTTL) || 0),
    callCooldown: Math.max(0, Number(prevMem.callCooldown) || 0),
  };
  if (nextMemory.callCooldown > 0) nextMemory.callCooldown -= 1;

  const currentYaw = perception.cone.facingYaw;

  // 1. Prioridad absoluta: condiciones de Asco
  if (conditions.includes("aterrorizado")) {
    const dx = (enemy.position?.x ?? 0) - playerPos.x;
    const dy = (enemy.position?.y ?? 0) - playerPos.y;
    const fleeYaw = angleBetweenPointsDeg({ x: 0, y: 0 }, { x: dx, y: dy });
    const targetPos = {
      x: clamp((enemy.position?.x ?? 0) + Math.sign(dx || 1) * 2, 0, 15),
      y: clamp((enemy.position?.y ?? 0) + Math.sign(dy || 1) * 2, 0, 15),
    };
    return {
      enemyId,
      archetype,
      intent: "flee_terror",
      targetPos,
      nextFacing: { yawDeg: fleeYaw, cardinal: yawToCardinal(fleeYaw) },
      perception,
      actionPayload: { skipAttack: true },
      reason: "disgust_terror",
      nextMemory,
    };
  }

  if (conditions.includes("nauseas_vomito")) {
    const cover = pickBestCover(enemy, playerPos, coverPositions);
    return {
      enemyId,
      archetype,
      intent: "retreat_vomiting",
      targetPos: cover || { ...(enemy.position || { x: 0, y: 0 }) },
      nextFacing: { yawDeg: currentYaw, cardinal: yawToCardinal(currentYaw) },
      perception,
      actionPayload: { actionPenalty: -2, loseAction: true },
      reason: "disgust_vomiting",
      nextMemory,
    };
  }

  // 2. Contacto visual o acustico util -> actualiza memoria
  const sawPlayer = perception.cone.zone === "central" || (perception.cone.zone === "peripheral" && perception.total >= 11);
  if (sawPlayer || perception.total >= 14) {
    nextMemory.lastKnownPlayerPos = { x: playerPos.x, y: playerPos.y };
    nextMemory.searchTTL = profile.searchTTL;
  } else if (nextMemory.searchTTL > 0) {
    nextMemory.searchTTL -= 1;
  }

  const alertLevel = enemy?.awareness?.level || "ignorante";

  // 3. Rama por arquetipo
  if (archetype === "animal") {
    if (sawPlayer && perception.cone.dist <= 2.2) {
      const yaw = angleBetweenPointsDeg(enemy.position, playerPos);
      return { enemyId, archetype, intent: "engage", targetPos: { ...playerPos }, nextFacing: { yawDeg: yaw, cardinal: yawToCardinal(yaw) }, perception, actionPayload: { lunge: true }, reason: "animal_close_prey", nextMemory };
    }
    if (nextMemory.lastKnownPlayerPos && nextMemory.searchTTL > 0) {
      const roll = rollFallback(rng, 100, 50) / 100;
      const intent = roll <= profile.ambushBias ? "reposition_ambush" : "stalk_sweep";
      const yaw = angleBetweenPointsDeg(enemy.position, nextMemory.lastKnownPlayerPos);
      return { enemyId, archetype, intent, targetPos: { ...nextMemory.lastKnownPlayerPos }, nextFacing: { yawDeg: yaw, cardinal: yawToCardinal(yaw) }, perception, actionPayload: { stealthyStalk: true }, reason: "alien_isolation_hunt", nextMemory };
    }
    const turnYaw = normalizeDeg(currentYaw + (rollFallback(rng, 3, 2) - 2) * 45);
    return { enemyId, archetype, intent: "scan_turn", targetPos: null, nextFacing: { yawDeg: turnYaw, cardinal: yawToCardinal(turnYaw) }, perception, actionPayload: null, reason: "animal_peripheral_sweep", nextMemory };
  }

  if (archetype === "intelligent") {
    if (alertLevel === "alerta" && profile.canCallReinforcements && nextMemory.callCooldown === 0 && !sawPlayer) {
      nextMemory.callCooldown = 6;
      return { enemyId, archetype, intent: "alert_call", targetPos: nextMemory.lastKnownPlayerPos ? { ...nextMemory.lastKnownPlayerPos } : null, nextFacing: { yawDeg: currentYaw, cardinal: yawToCardinal(currentYaw) }, perception, actionPayload: { radioAlert: true }, reason: "tactical_callout", nextMemory };
    }
    if (sawPlayer || alertLevel === "alerta") {
      const cover = pickBestCover(enemy, playerPos, coverPositions);
      const useFlank = cover && (rollFallback(rng, 100, 50) / 100) <= profile.flankBias;
      const targetPos = useFlank ? cover : { ...playerPos };
      const yaw = angleBetweenPointsDeg(enemy.position, targetPos);
      return { enemyId, archetype, intent: useFlank ? "flank" : "engage", targetPos, nextFacing: { yawDeg: yaw, cardinal: yawToCardinal(yaw) }, perception, actionPayload: { useCover: Boolean(useFlank) }, reason: useFlank ? "intelligent_flank" : "direct_engagement", nextMemory };
    }
    if (nextMemory.lastKnownPlayerPos && nextMemory.searchTTL > 0) {
      const yaw = angleBetweenPointsDeg(enemy.position, nextMemory.lastKnownPlayerPos);
      return { enemyId, archetype, intent: "investigate", targetPos: { ...nextMemory.lastKnownPlayerPos }, nextFacing: { yawDeg: yaw, cardinal: yawToCardinal(yaw) }, perception, actionPayload: { methodical: true }, reason: "last_known_sector", nextMemory };
    }
    const turnYaw = normalizeDeg(currentYaw + 45);
    return { enemyId, archetype, intent: "scan_turn", targetPos: null, nextFacing: { yawDeg: turnYaw, cardinal: yawToCardinal(turnYaw) }, perception, actionPayload: null, reason: "patrol_scan", nextMemory };
  }

  // sentient (default)
  if (alertLevel === "alerta" && profile.canCallReinforcements && nextMemory.callCooldown === 0 && perception.cone.dist >= 3) {
    nextMemory.callCooldown = 5;
    return { enemyId, archetype, intent: "alert_call", targetPos: { ...playerPos }, nextFacing: { yawDeg: currentYaw, cardinal: yawToCardinal(currentYaw) }, perception, actionPayload: { alarm: true }, reason: "sentient_alarm", nextMemory };
  }
  if (sawPlayer || alertLevel === "alerta") {
    const yaw = angleBetweenPointsDeg(enemy.position, playerPos);
    return { enemyId, archetype, intent: "engage", targetPos: { ...playerPos }, nextFacing: { yawDeg: yaw, cardinal: yawToCardinal(yaw) }, perception, actionPayload: null, reason: "sentient_contact", nextMemory };
  }
  if (nextMemory.lastKnownPlayerPos && nextMemory.searchTTL > 0) {
    const yaw = angleBetweenPointsDeg(enemy.position, nextMemory.lastKnownPlayerPos);
    return { enemyId, archetype, intent: "investigate", targetPos: { ...nextMemory.lastKnownPlayerPos }, nextFacing: { yawDeg: yaw, cardinal: yawToCardinal(yaw) }, perception, actionPayload: null, reason: "investigate_last_pos", nextMemory };
  }
  if (perception.total >= 5 || alertLevel === "sospechoso") {
    const yaw = angleBetweenPointsDeg(enemy.position, playerPos);
    return { enemyId, archetype, intent: "scan_turn", targetPos: null, nextFacing: { yawDeg: yaw, cardinal: yawToCardinal(yaw) }, perception, actionPayload: null, reason: "turn_to_stimulus", nextMemory };
  }

  return { enemyId, archetype, intent: "hold", targetPos: null, nextFacing: { yawDeg: currentYaw, cardinal: yawToCardinal(currentYaw) }, perception, actionPayload: null, reason: "quiet_post", nextMemory };
}