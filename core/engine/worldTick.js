// core/engine/worldTick.js
import { cloneState } from "../state/clone.js";
import { createRng } from "../dice/rng.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function deriveTensionBand(tension) {
  if (tension >= 20) return "critical";
  if (tension >= 13) return "high";
  if (tension >= 6) return "medium";
  return "low";
}

function ensureRng(rngOrRoller, seed, namespace) {
  if (rngOrRoller && typeof rngOrRoller.rollDie === "function") {
    return {
      rollDie: (sides) => rngOrRoller.rollDie(sides),
      chance: (p) =>
        typeof rngOrRoller.chance === "function"
          ? rngOrRoller.chance(p)
          : rngOrRoller.rollDie(100) / 100 <= p,
      pick: (pool, fallback) => {
        if (!Array.isArray(pool) || pool.length === 0) return fallback;
        if (typeof rngOrRoller.pick === "function") return rngOrRoller.pick(pool, fallback);
        const idx = clamp(rngOrRoller.rollDie(pool.length) - 1, 0, pool.length - 1);
        return pool[idx] ?? fallback;
      },
      snapshot: () =>
        typeof rngOrRoller.snapshot === "function" ? rngOrRoller.snapshot() : null,
    };
  }

  const fallback = createRng(seed, namespace);
  return {
    rollDie: (sides) => fallback.rollDie(sides),
    chance: (p) => fallback.chance(p),
    pick: (pool, fallbackItem) => fallback.pick(pool, fallbackItem),
    snapshot: () => fallback.snapshot(),
  };
}

const DEFAULT_POOLS = {
  low: [
    "street_brawl",
    "faction_rumor",
    "minor_skirmish",
    "bar_scuffle",
    "theft_report",
  ],
  medium: [
    "gang_riot",
    "zone_dispute",
    "supply_shortage",
    "patrol_clash",
    "black_market_heat",
    "quarantine_check",
  ],
  high: [
    "armed_clashes",
    "district_lockdown",
    "blockade_crisis",
    "ambush_wave",
    "power_outage",
  ],
  echo: [
    "aftershock_skirmish",
    "stray_shots_rumor",
    "scavenger_dispute",
  ],
};

/**
 * Simula regiones fuera de vista con descarga progresiva desde High -> Low,
 * cooldown entre cargas, eventos escalonados y RNG determinista compartido.
 */
export function runWorldTick(state, rngOrRoller, options = {}) {
  const nextState = cloneState(state);
  const ticks = Math.max(1, Number(options.ticks) || 1);
  const activeZoneId = nextState.activeZone?.id ?? null;
  const currentTurn = nextState.meta?.turn ?? 0;
  const currentDay = nextState.worldClock?.day ?? 1;
  const currentTimeBlock = nextState.worldClock?.timeBlock ?? "dusk";
  const baseSeed = nextState.meta?.seed ?? 777;
  const branchId = nextState.meta?.branchId ?? "main";

  const rng = ensureRng(rngOrRoller, baseSeed, `world_tick:${branchId}`);
  const distantRegions = nextState.distantRegions ?? {};
  const events = [];
  const regionUpdates = [];

  for (const [regionId, rawRegion] of Object.entries(distantRegions)) {
    if (!rawRegion || typeof rawRegion !== "object" || regionId === activeZoneId) {
      continue;
    }

    const region = cloneState(rawRegion);
    const minTension = clamp(
      typeof region.minTension === "number" ? region.minTension : 1,
      0,
      5
    );
    const cooldownDuration = Math.max(
      1,
      Number(options.cooldownTurns ?? region.cooldownDuration) || 4
    );
    const dischargeStep = Math.max(
      0.5,
      Number(options.dischargeStep ?? region.dischargeStep) || 2.5
    );

    region.tension = clamp(Number(region.tension) || minTension, minTension, 20);
    region.cooldownTurns = Math.max(0, Number(region.cooldownTurns) || 0);
    region.dischargeActive = Boolean(region.dischargeActive);
    region.eventChance = clamp(
      typeof region.eventChance === "number" ? region.eventChance : 0.35,
      0,
      1
    );

    const lowPool = region.lowEvents || DEFAULT_POOLS.low;
    const mediumPool = region.mediumEvents || DEFAULT_POOLS.medium;
    const highPool = region.highEvents || DEFAULT_POOLS.high;
    const echoPool = region.echoEvents || DEFAULT_POOLS.echo;

    let triggeredInRegion = 0;

    for (let t = 0; t < ticks; t += 1) {
      const prevBand = deriveTensionBand(region.tension);

      if (region.dischargeActive || region.cooldownTurns > 0) {
        if (region.cooldownTurns > 0) {
          region.cooldownTurns -= 1;
        }

        region.tension = clamp(region.tension - dischargeStep, minTension, 20);
        const nextBand = deriveTensionBand(region.tension);

        if (nextBand === "low" && region.cooldownTurns === 0) {
          region.dischargeActive = false;
        }

        const echoRoll = rng.rollDie(20);
        if (echoRoll >= 16 && nextBand !== "low") {
          const echoType = rng.pick(echoPool, "aftershock_skirmish");
          triggeredInRegion += 1;
          events.push({
            id: `evt_${currentTurn}_${regionId}_${events.length + 1}`,
            regionId,
            type: echoType,
            severity: 1,
            roll20: echoRoll,
            tension: Number(region.tension.toFixed(2)),
            band: nextBand,
            cooldownTurns: region.cooldownTurns,
            turn: currentTurn,
            day: currentDay,
            timeBlock: currentTimeBlock,
          });
        }

        region.status = nextBand;
        continue;
      }

      const chanceBonus = (region.tension / 20) * 0.25;
      const effectiveChance = clamp(region.eventChance + chanceBonus, 0, 0.9);
      const triggered = rng.chance(effectiveChance);

      if (triggered) {
        const d20 = rng.rollDie(20);
        const pressureRoll = clamp(d20 + Math.floor(region.tension / 5), 1, 20);

        let eventType;
        let severity;

        if (pressureRoll >= 20) {
          eventType = region.raidEvent || "full_raid";
          severity = 5;
          region.tension = 20;
          region.dischargeActive = true;
          region.cooldownTurns = cooldownDuration;
        } else if (pressureRoll >= 15 || prevBand === "high") {
          eventType = rng.pick(highPool, "armed_clashes");
          severity = 4;
          region.tension = clamp(region.tension + 3, minTension, 19);
          region.dischargeActive = true;
          region.cooldownTurns = cooldownDuration;
        } else if (pressureRoll >= 9) {
          eventType = rng.pick(mediumPool, "zone_dispute");
          severity = 2;
          region.tension = clamp(region.tension + 2, minTension, 19);
        } else {
          eventType = rng.pick(lowPool, "street_brawl");
          severity = 1;
          region.tension = clamp(region.tension + 1, minTension, 19);
        }

        region.status = deriveTensionBand(region.tension);
        triggeredInRegion += 1;

        events.push({
          id: `evt_${currentTurn}_${regionId}_${events.length + 1}`,
          regionId,
          type: eventType,
          severity,
          roll20: d20,
          pressureRoll,
          tension: Number(region.tension.toFixed(2)),
          band: region.status,
          cooldownTurns: region.cooldownTurns,
          turn: currentTurn,
          day: currentDay,
          timeBlock: currentTimeBlock,
        });
      } else {
        region.tension = clamp(region.tension - 0.5, minTension, 20);
        region.status = deriveTensionBand(region.tension);
      }
    }

    region.lastTickTurn = currentTurn;
    region.rngSnapshot = rng.snapshot();
    distantRegions[regionId] = region;

    regionUpdates.push({
      regionId,
      tension: Number(region.tension.toFixed(2)),
      band: region.status,
      cooldownTurns: region.cooldownTurns,
      dischargeActive: region.dischargeActive,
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