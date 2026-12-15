// core/engine/worldTick.js
import { cloneState } from "../state/clone.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Simula el avance probabilistico de regiones lejanas sin instanciar
 * cuadrillas ni entidades detalladas fuera del sector activo del jugador.
 */
export function runWorldTick(state, roller, options = {}) {
  const nextState = cloneState(state);
  const ticks = Math.max(1, Number(options.ticks) || 1);
  const activeZoneId = nextState.activeZone?.id ?? null;
  const currentTurn = nextState.meta?.turn ?? 0;
  const currentDay = nextState.worldClock?.day ?? 1;
  const currentTimeBlock = nextState.worldClock?.timeBlock ?? "dusk";

  const distantRegions = nextState.distantRegions ?? {};
  const events = [];
  const regionUpdates = [];

  for (const [regionId, rawRegion] of Object.entries(distantRegions)) {
    if (!rawRegion || typeof rawRegion !== "object" || regionId === activeZoneId) {
      continue;
    }

    const region = cloneState(rawRegion);
    region.tension = clamp(Number(region.tension) || 1, 0, 10);
    region.eventChance = clamp(
      typeof region.eventChance === "number" ? region.eventChance : 0.25,
      0,
      1
    );

    const possibleEvents =
      Array.isArray(region.eventPool) && region.eventPool.length > 0
        ? region.eventPool
        : ["patrol_shift", "supply_raid", "faction_rumor", "unrest_spike"];

    let triggeredInRegion = 0;

    for (let t = 0; t < ticks; t += 1) {
      const tensionBonus = region.tension * 0.03;
      const effectiveChance = clamp(region.eventChance + tensionBonus, 0, 0.95);
      const roll = roller ? roller.rollDie(100) / 100 : 0.5;

      if (roll <= effectiveChance) {
        const pickIndex = roller
          ? (roller.rollDie(possibleEvents.length) - 1)
          : 0;
        const eventKind = possibleEvents[pickIndex] ?? "distant_rumor";
        const severity = clamp(
          Math.round(region.tension / 2) + (roll <= effectiveChance * 0.35 ? 1 : 0),
          1,
          5
        );

        region.tension = clamp(region.tension + (severity >= 3 ? 1 : 0), 0, 10);
        triggeredInRegion += 1;

        events.push({
          id: `evt_${currentTurn}_${regionId}_${events.length + 1}`,
          regionId,
          type: eventKind,
          severity,
          tension: region.tension,
          turn: currentTurn,
          day: currentDay,
          timeBlock: currentTimeBlock,
          roll: Number(roll.toFixed(3)),
          chance: Number(effectiveChance.toFixed(3)),
        });
      } else {
        region.tension = clamp(region.tension - 0.25, 0, 10);
      }
    }

    region.lastTickTurn = currentTurn;
    distantRegions[regionId] = region;

    regionUpdates.push({
      regionId,
      tension: Number(region.tension.toFixed(2)),
      triggeredEvents: triggeredInRegion,
    });
  }

  nextState.distantRegions = distantRegions;

  return {
    nextState,
    events,
    regionUpdates,
  };
}