// core/index.js
import { createInitialState } from "./state/schema.js";
import { cloneState } from "./state/clone.js";
import { createRoller } from "./dice/roller.js";
import { evaluateZoneDetection } from "./rules/detection.js";
import { resolveDisgustForWitnesses } from "./rules/sanity_disgust.js";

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
    evaluateDetection: Boolean(action?.evaluateDetection),
    advanceWorld: Boolean(action?.advanceWorld),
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

export function createGameCore(config = {}) {
  const seed = config.seed ?? 1337;
  let state = config.initialState
    ? cloneState(config.initialState)
    : createInitialState({ seed });

  const roller = createRoller(seed);
  const aiAdapter = config.aiAdapter ?? null;
  const resolverFn = config.resolverFn ?? defaultFallbackResolver;
  const worldTickFn = config.worldTickFn ?? defaultFallbackWorldTick;

  function getState() {
    return cloneState(state);
  }

  function forkBranch(branchId) {
    if (!branchId || typeof branchId !== "string") {
      throw new Error("forkBranch requiere un branchId string no vacio.");
    }

    const forked = cloneState(state);
    forked.meta.branchId = branchId;
    forked.meta.parentBranchId = state.meta.branchId;

    return createGameCore({
      seed: roller.nextSeed(),
      initialState: forked,
      aiAdapter,
      resolverFn,
      worldTickFn,
    });
  }

  async function step(rawInputOrAction) {
    let action = rawInputOrAction;

    if (typeof rawInputOrAction === "string") {
      if (aiAdapter?.parseInput) {
        action = await aiAdapter.parseInput(rawInputOrAction, {
          player: state.player,
          activeZone: state.activeZone,
          meta: state.meta,
        });
      } else {
        action = { type: "inspect", rawText: rawInputOrAction };
      }
    }

    const resolution = resolverFn(state, action, roller);
    let workingState = cloneState(resolution.nextState);
    const mechanicResult = cloneState(resolution.mechanicResult ?? {});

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
    }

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
    }

    let worldEvents = [];
    if (resolution.advanceWorld) {
      const tickOut = worldTickFn(workingState, roller);
      workingState = tickOut.nextState ?? workingState;
      worldEvents = Array.isArray(tickOut.events) ? tickOut.events : [];
      if (worldEvents.length > 0) {
        workingState.pendingRumorsAndEvents.push(...worldEvents);
      }
    }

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
      } catch {
        // Conserva fallbackNarration sin interrumpir el turno
      }
    }

    return {
      state: getState(),
      action,
      mechanicResult,
      detectionResults,
      disgustResults,
      worldEvents,
      narration,
    };
  }

  return {
    getState,
    forkBranch,
    step,
  };
}