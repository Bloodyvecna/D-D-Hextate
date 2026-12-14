// core/rules/stealth_control.js
import { cloneState } from "../state/clone.js";
import { resolveCheck } from "../dice/formulas.js";
import { evaluateInsanityAccess } from "./sanity_disgust.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getDistance(a, b) {
  const dx = (a?.x ?? 0) - (b?.x ?? 0);
  const dy = (a?.y ?? 0) - (b?.y ?? 0);
  return Math.hypot(dx, dy);
}

function canStealthActOnEnemy(player, enemy, maxRange = 2.2) {
  if (!enemy || enemy.alive === false || enemy.captured) {
    return { ok: false, reason: "objetivo_invalido" };
  }

  const dist = getDistance(player.position, enemy.position);
  if (dist > maxRange) {
    return { ok: false, reason: "fuera_de_rango" };
  }

  const level = enemy.awareness?.level ?? "ignorante";
  const los = Boolean(enemy.awareness?.hasLineOfSight);
  const stealthValid =
    player.stealthState === "hidden" ||
    player.stealthState === "grappling" ||
    level === "ignorante" ||
    (level === "sospechoso" && !los);

  if (!stealthValid) {
    return { ok: false, reason: "objetivo_en_alerta_con_vision" };
  }

  return { ok: true, distance: dist };
}

export function resolveStealthControl(state, roller, options = {}) {
  const nextState = cloneState(state);
  const {
    mode = "execution",
    targetEnemyId = null,
    propId = null,
    chainCount = 1,
    brutality = 75,
    witnessRadius = 8,
    baseDc = 14,
  } = options;

  const player = nextState.player;
  const enemies = nextState.activeZone?.enemies ?? [];
  const props = nextState.activeZone?.grid?.interactiveProps ?? [];
  const usedProp = propId ? props.find((p) => p.id === propId) ?? null : null;

  if (mode === "struggle_release") {
    const target = enemies.find((e) => e.id === (targetEnemyId || player.grappleTargetId));
    const playerCheck = resolveCheck(roller, {
      abilityScore: player.attributes?.FUE ?? 10,
      proficiencyBonus: 2,
      proficient: true,
      dc: 12 + (Number(target?.stats?.grappleMod) || 0),
      extraDice: player.extraDice ?? [],
    });

    if (target) {
      target.restrainedByPlayer = !playerCheck.success;
    }
    player.grappleTargetId = playerCheck.success ? null : target?.id ?? null;
    player.stealthState = playerCheck.success ? "hidden" : "grappling";

    return {
      nextState,
      success: playerCheck.success,
      mode,
      usedProp,
      check: playerCheck,
      brutalDisgustOptions: null,
      noiseLevel: playerCheck.success ? 1 : 3,
      reason: playerCheck.success ? "liberado_o_controlado" : "forcejeo_perdido",
    };
  }

  const target = enemies.find((e) => e.id === targetEnemyId);
  const eligibility = canStealthActOnEnemy(player, target);
  if (!eligibility.ok) {
    return {
      nextState,
      success: false,
      mode,
      usedProp,
      check: null,
      brutalDisgustOptions: null,
      noiseLevel: 2,
      reason: eligibility.reason,
    };
  }

  if (mode === "grapple_submit") {
    const grappleCheck = resolveCheck(roller, {
      abilityScore: player.attributes?.FUE ?? 10,
      proficiencyBonus: 2,
      proficient: true,
      flatBonus: usedProp ? 2 : 0,
      dc: 12 + (Number(target.stats?.grappleMod) || 0),
      extraDice: player.extraDice ?? [],
    });

    if (grappleCheck.success) {
      target.restrainedByPlayer = true;
      player.stealthState = "grappling";
      player.grappleTargetId = target.id;
    } else {
      target.awareness.level = "alerta";
      target.awareness.meter = Math.max(Number(target.awareness.meter) || 0, 90);
      player.stealthState = "exposed";
    }

    return {
      nextState,
      success: grappleCheck.success,
      mode,
      usedProp,
      targetEnemyId: target.id,
      check: grappleCheck,
      brutalDisgustOptions: null,
      noiseLevel: grappleCheck.success ? 1 : 4,
      reason: grappleCheck.success ? "enemigo_sometido" : "forcejeo_fallido",
    };
  }

  if (mode === "capture") {
    const isRestrained = Boolean(target.restrainedByPlayer);
    const captureCheck = resolveCheck(roller, {
      abilityScore: player.attributes?.FUE ?? 10,
      proficiencyBonus: 2,
      proficient: true,
      flatBonus: (isRestrained ? 4 : 0) + (usedProp ? 2 : 0),
      dc: isRestrained ? 10 : 15 + (Number(target.stats?.grappleMod) || 0),
      extraDice: player.extraDice ?? [],
    });

    if (captureCheck.success) {
      target.captured = true;
      target.restrainedByPlayer = false;
      player.grappleTargetId = null;
      player.stealthState = "hidden";
    } else {
      target.restrainedByPlayer = false;
      player.grappleTargetId = null;
      target.awareness.level = "alerta";
      target.awareness.meter = 100;
      player.stealthState = "exposed";
    }

    return {
      nextState,
      success: captureCheck.success,
      mode,
      usedProp,
      targetEnemyId: target.id,
      check: captureCheck,
      brutalDisgustOptions: null,
      noiseLevel: captureCheck.success ? 1 : 4,
      reason: captureCheck.success ? "enemigo_capturado" : "captura_fallida",
    };
  }

  const isBrutal = mode === "brutal_execution" || Number(chainCount) > 1;
  const insanityCheck = isBrutal
    ? evaluateInsanityAccess(player, { chainCount })
    : { allowed: true };

  if (isBrutal && !insanityCheck.allowed) {
    return {
      nextState,
      success: false,
      mode,
      usedProp,
      targetEnemyId: target.id,
      check: null,
      brutalDisgustOptions: null,
      noiseLevel: 1,
      reason: "insanidad_insuficiente",
      insanityRequirement: insanityCheck,
    };
  }

  const execCheck = resolveCheck(roller, {
    abilityScore: player.attributes?.DES ?? 10,
    proficiencyBonus: 2,
    proficient: true,
    flatBonus: (usedProp ? 3 : 0) + (target.restrainedByPlayer ? 3 : 0),
    dc: 11,
    extraDice: player.extraDice ?? [],
  });

  let brutalDisgustOptions = null;

  if (execCheck.success) {
    const damage = Math.max(
      target.hp.current,
      Math.max(1, execCheck.combinedTotal)
    );
    target.hp.current = Math.max(0, target.hp.current - damage);
    target.alive = target.hp.current > 0;
    target.restrainedByPlayer = false;
    if (player.grappleTargetId === target.id) {
      player.grappleTargetId = null;
    }

    if (isBrutal) {
      brutalDisgustOptions = {
        sourcePos: { x: target.position.x, y: target.position.y },
        targetEnemyId: target.id,
        brutality: clamp(Number(brutality) + (usedProp ? 10 : 0), 1, 100),
        chainCount: Math.max(1, Number(chainCount) || 1),
        witnessRadius,
        baseDc,
      };
    }
  } else {
    target.awareness.level = "alerta";
    target.awareness.meter = 100;
    player.stealthState = "exposed";
  }

  return {
    nextState,
    success: execCheck.success,
    mode,
    usedProp,
    targetEnemyId: target.id,
    check: execCheck,
    brutalDisgustOptions,
    noiseLevel: isBrutal ? 3 : 1,
    reason: execCheck.success
      ? isBrutal
        ? "ejecucion_brutal_exitosa"
        : "ejecucion_exitosa"
      : "ejecucion_fallida",
  };
}