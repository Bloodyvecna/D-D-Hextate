// core/index.js
import { compilePngToChunks, loadCorePngPalette } from './engine/pngChunkCodec.js';
import { createInitialState } from "./state/schema.js";
import { cloneState } from "./state/clone.js";
import { createRoller } from "./dice/roller.js";
import { evaluateZoneDetection } from "./rules/detection.js";
import { resolveDisgustForWitnesses } from "./rules/sanity_disgust.js";
import { resolveStealthControl } from "./rules/stealth_control.js";
import { createCoreLogger } from "./engine/logger.js";
export {
  BASE_PROBABILITIES,
  FACTOR_TABLES,
  CHAIN_MODIFIERS,
  normalizeProbabilityInputs,
  clampProbability,
  PROBABILITY_TABLE_VERSION,
} from "./data/probability_tables.js";
export {
  resolveStealthProbability,
  resolveExecutionProbability,
  resolveSubmissionProbability,
  resolveDisgustProbability,
  resolveProbabilisticCheck,
} from "./rules/probability_resolvers.js";

function defaultFallbackResolver(state, action) {
  const nextState = cloneState(state);
  nextState.meta.turn += 1;

  const actionType = action?.type ?? "inspect";
  const mechanicResult = {
    actionType,
    success: true,
    rolls: [],
    disgustChecks: [],
    stateChanges: [`turn:${nextState.meta.turn}`, `action:${actionType}`],
    evaluateDetection: action?.evaluateDetection !== false,
    advanceWorld: Boolean(action?.advanceWorld),
    noiseLevel: Number(action?.noiseLevel) || 0,
    stealthControlOptions: action?.stealthControlOptions ?? null,
    brutalDisgustOptions: action?.brutalDisgustOptions ?? null,
  };

  return {
    nextState,
    mechanicResult,
    advanceWorld: mechanicResult.advanceWorld,
    fallbackNarration: `Turno ${nextState.meta.turn}: accion [${actionType}] ejecutada en ${nextState.activeZone.id}.`,
  };
}

function defaultFallbackWorldTick(state) {
  const nextState = cloneState(state);
  const events = [];
  const regionKeys = Object.keys(nextState.distantRegions || {});

  for (const regionId of regionKeys) {
    const region = nextState.distantRegions[regionId];
    if (region && typeof region.eventChance === "number" && region.eventChance > 0) {
      events.push({
        regionId,
        type: "distant_rumor",
        tension: region.tension ?? 1,
        turn: nextState.meta.turn,
      });
    }
  }

  return { nextState, events };
}

/**
 * Crea una instancia jugable, serializable y ramificable del core.
 */
export function createGameCore(config = {}) {
  const seed = config.seed ?? 1337;
  let state = config.initialState
    ? cloneState(config.initialState)
    : createInitialState({ seed });

  const roller = createRoller(seed);
  const aiAdapter = config.aiAdapter ?? null;
  const resolverFn = config.resolverFn ?? defaultFallbackResolver;
  const worldTickFn = config.worldTickFn ?? defaultFallbackWorldTick;
  const logger =
    config.logger ??
    createCoreLogger({
      maxEntries: config.maxLogEntries ?? 250,
      minLevel: config.logMinLevel ?? "debug",
    });

  logger.info(
    "core_init",
    `Instancia inicializada en rama [${state.meta.branchId}]`,
    {
      seed,
      zoneId: state.activeZone?.id ?? null,
      parentBranchId: state.meta.parentBranchId ?? null,
    },
    { turn: state.meta.turn, branchId: state.meta.branchId }
  );

  function getState() {
    return cloneState(state);
  }

  function getLogs(filter = {}) {
    return logger.getEntries(filter);
  }

  function exportLogs(format = "text", filter = {}) {
    return format === "json" ? logger.toJSON(filter) : logger.toText(filter);
  }

  function forkBranch(branchId) {
    if (!branchId || typeof branchId !== "string") {
      logger.error(
        "branch_fork",
        "Intento de ramificacion con branchId invalido",
        { branchId },
        { turn: state.meta.turn, branchId: state.meta.branchId }
      );
      throw new Error("forkBranch requiere un branchId string no vacio.");
    }

    const forked = cloneState(state);
    const previousBranchId = state.meta.branchId;
    forked.meta.branchId = branchId;
    forked.meta.parentBranchId = previousBranchId;

    const childSeed = roller.nextSeed();
    const childLogger = createCoreLogger({
      maxEntries: config.maxLogEntries ?? 250,
      minLevel: config.logMinLevel ?? "debug",
    });

    childLogger.info(
      "branch_fork",
      `Rama [${branchId}] clonada desde [${previousBranchId}]`,
      { parentBranchId: previousBranchId, childSeed },
      { turn: forked.meta.turn, branchId }
    );

    logger.info(
      "branch_fork",
      `Clonada rama hija [${branchId}]`,
      { childSeed },
      { turn: state.meta.turn, branchId: previousBranchId }
    );

    return createGameCore({
      seed: childSeed,
      initialState: forked,
      aiAdapter,
      resolverFn,
      worldTickFn,
      logger: childLogger,
    });
  }

  async function step(rawInputOrAction) {
    let action = rawInputOrAction;

    if (typeof rawInputOrAction === "string") {
      if (aiAdapter?.parseInput) {
        try {
          action = await aiAdapter.parseInput(rawInputOrAction, {
            player: state.player,
            activeZone: state.activeZone,
            meta: state.meta,
          });
        } catch (err) {
          logger.warn(
            "ai_parse",
            "Fallo en parseInput; usando accion de respaldo",
            { error: String(err?.message ?? err), rawInputOrAction },
            { turn: state.meta.turn, branchId: state.meta.branchId }
          );
          action = { type: "inspect", rawText: rawInputOrAction };
        }
      } else {
        action = { type: "inspect", rawText: rawInputOrAction };
      }
    }

    const resolution = resolverFn(state, action, roller);
    let workingState = cloneState(resolution.nextState);
    const mechanicResult = cloneState(resolution.mechanicResult ?? {});
    const currentTurn = workingState.meta.turn;
    const currentBranch = workingState.meta.branchId;

    // 1. Mecanicas de sigilo, ejecuciones, forcejeo, sumision o captura
    let stealthResult = null;
    if (mechanicResult.stealthControlOptions) {
      stealthResult = resolveStealthControl(
        workingState,
        roller,
        mechanicResult.stealthControlOptions
      );
      workingState = stealthResult.nextState;
      mechanicResult.stealthResult = stealthResult;
      mechanicResult.success = stealthResult.success;
      mechanicResult.noiseLevel =
        typeof stealthResult.noiseLevel === "number"
          ? stealthResult.noiseLevel
          : Number(mechanicResult.noiseLevel) || 0;

      if (stealthResult.brutalDisgustOptions) {
        mechanicResult.brutalDisgustOptions = stealthResult.brutalDisgustOptions;
      }

      logger.info(
        "stealth_control",
        `Modo [${stealthResult.mode}] -> ${stealthResult.reason}`,
        {
          success: stealthResult.success,
          targetEnemyId: stealthResult.targetEnemyId ?? null,
          propId: stealthResult.usedProp?.id ?? null,
          noiseLevel: mechanicResult.noiseLevel,
        },
        { turn: currentTurn, branchId: currentBranch }
      );
    }

    // 2. Insanidad y check de Asco en testigos cercanos
    let disgustResults = [];
    if (mechanicResult.brutalDisgustOptions) {
      const disgustOut = resolveDisgustForWitnesses(
        workingState,
        roller,
        mechanicResult.brutalDisgustOptions
      );
      workingState = disgustOut.nextState;
      disgustResults = disgustOut.disgustChecks;
      mechanicResult.insanityAccess = disgustOut.access;
      mechanicResult.disgustChecks = disgustResults;
      mechanicResult.triggeredVomiting = disgustOut.triggeredVomiting;
      mechanicResult.triggeredTerror = disgustOut.triggeredTerror;
      mechanicResult.disgustEvents = disgustOut.events;

      logger.info(
        "sanity_disgust",
        `Check de Asco resuelto (${disgustResults.length} testigos)`,
        {
          allowed: disgustOut.access.allowed,
          vomiting: disgustOut.triggeredVomiting,
          terror: disgustOut.triggeredTerror,
          playerInsanity: workingState.player.insanity,
        },
        { turn: currentTurn, branchId: currentBranch }
      );
    }

    // 3. Percepcion tipo Far Cry en el sector activo
    let detectionResults = [];
    let initiativeOrder = [];
    if (mechanicResult.evaluateDetection !== false) {
      const detOut = evaluateZoneDetection(workingState, {
        noiseLevel: Number(mechanicResult.noiseLevel) || 0,
      });
      workingState = detOut.nextState;
      detectionResults = detOut.detectionResults;
      initiativeOrder = detOut.initiativeOrder;
      mechanicResult.alertTriggered = detOut.alertTriggered;
      mechanicResult.initiativeOrder = initiativeOrder;

      const changed = detectionResults.filter((d) => d.levelChanged);
      if (changed.length > 0 || detOut.alertTriggered) {
        logger.info(
          "detection",
          detOut.alertTriggered
            ? "Alerta activada en el sector"
            : `Cambios de percepcion en ${changed.length} enemigo(s)`,
          {
            alertTriggered: detOut.alertTriggered,
            changes: changed.map((c) => ({
              id: c.enemyId,
              from: c.previousLevel,
              to: c.newLevel,
              meter: c.newMeter,
            })),
          },
          { turn: currentTurn, branchId: currentBranch }
        );
      }
    }

    // 4. Simulacion probabilistica en regiones lejanas cuando avanza el mundo
    let worldEvents = [];
    if (resolution.advanceWorld) {
      const tickOut = worldTickFn(workingState, roller);
      workingState = tickOut.nextState ?? workingState;
      worldEvents = Array.isArray(tickOut.events) ? tickOut.events : [];
      if (worldEvents.length > 0) {
        workingState.pendingRumorsAndEvents.push(...worldEvents);
      }

      logger.info(
        "world_tick",
        `Tick mundial ejecutado (${worldEvents.length} evento(s) lejano(s))`,
        {
          eventsCount: worldEvents.length,
          regions: worldEvents.map((e) => e.regionId),
        },
        { turn: currentTurn, branchId: currentBranch }
      );
    }

    // 5. Registro ligero de turno para auditoria y ramas
    if (!Array.isArray(workingState.log)) {
      workingState.log = [];
    }
    workingState.log.push({
      turn: workingState.meta.turn,
      branchId: workingState.meta.branchId,
      actionType: action?.type ?? "unknown",
      disgustChecksCount: disgustResults.length,
      worldEventsCount: worldEvents.length,
    });

    state = workingState;

    // 6. Capa narrativa acotada con fallback determinista
    const aiPayload = {
      meta: state.meta,
      zone: state.activeZone,
      player: {
        id: state.player.id,
        name: state.player.name,
        sanity: state.player.sanity,
        insanity: state.player.insanity,
        stealthState: state.player.stealthState,
      },
      mechanicResult,
      detectionResults,
      disgustResults,
      worldEvents,
    };

    let narration = resolution.fallbackNarration ?? "";
    if (aiAdapter?.narrate) {
      try {
        const aiText = await aiAdapter.narrate(aiPayload);
        if (typeof aiText === "string" && aiText.trim().length > 0) {
          narration = aiText.trim();
        }
      } catch (err) {
        logger.warn(
          "ai_narrate",
          "Fallo en narrate; usando narracion de respaldo",
          { error: String(err?.message ?? err) },
          { turn: currentTurn, branchId: currentBranch }
        );
      }
    }

    return {
      state: getState(),
      action,
      mechanicResult,
      stealthResult,
      detectionResults,
      disgustResults,
      worldEvents,
      narration,
    };
  }

  return {
    getState,
    getLogs,
    exportLogs,
    forkBranch,
    step,
  };
}
export function hasLineOfSight(chunk, from, to) {
  let x0 = from.x;
  let y0 = from.y;
  const x1 = to.x;
  const y1 = to.y;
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
    if (x0 === x1 && y0 === y1) break;
    if (chunk.losMask[y0]?.[x0] === 1) return false;
  }
  return true;
}

export function move(state, chunk, dx, dy) {
  const nextState = structuredClone(state);
  const nx = nextState.player.x + dx;
  const ny = nextState.player.y + dy;

  if (
    ny < 0 || ny >= chunk.size ||
    nx < 0 || nx >= chunk.size ||
    chunk.collisionGrid[ny][nx] === 1
  ) {
    nextState.logs.push({
      level: 'WARN',
      code: 'MOVE_BLOCKED',
      from: { x: nextState.player.x, y: nextState.player.y },
      to: { x: nx, y: ny },
      tick: nextState.tick,
      seed: nextState.seed,
      branchId: nextState.branchId
    });
    return nextState;
  }

  const env = chunk.environmentVars[ny][nx];
  const baseNoise = 10;
  const effectiveNoise = baseNoise * env.noiseMultiplier;
  const effectivePerception = Math.max(1, 10 + env.perceptionModifier);

  nextState.player = { x: nx, y: ny };
  nextState.tick += 1;
  nextState.logs.push({
    level: 'INFO',
    code: 'MOVE_OK',
    to: { x: nx, y: ny },
    effectiveNoise,
    effectivePerception,
    tick: nextState.tick,
    seed: nextState.seed,
    branchId: nextState.branchId
  });
  return nextState;
}

export function loadChunkFromPngBuffer(pngBuffer, context = {}, palette = loadCorePngPalette()) {
  const compiled = compilePngToChunks(pngBuffer, { ...context, palette });
  return {
    ...compiled,
    source: 'core-vanilla-png'
  };
}
export { compilePngToChunks, loadCorePngPalette };
