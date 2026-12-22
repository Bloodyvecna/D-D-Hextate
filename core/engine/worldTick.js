const TIME_BLOCKS = Object.freeze(['dawn', 'day', 'dusk', 'night']);

const DEFAULT_ECONOMY_TABLE = Object.freeze({
  schemaVersion: 1,
  pricingModel: {
    weights: {
      scarcity: 0.55,
      need: 0.45,
      distancePerChunk: 0.08,
      warTension: 0.35,
      blightOrDisgust: 0.3,
      tradeRouteHealth: -0.25,
      seasonMod: 0.2,
      modBias: 1.0
    },
    clampMinMult: 0.35,
    clampMaxMult: 4.5
  },
  chunks: []
});

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function hashSeed(input) {
  const str = String(input);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function mulberry32(seedInt) {
  let a = seedInt >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function safeClone(value, seen = new WeakMap()) {
  if (typeof structuredClone === 'function' && seen.size === 0) {
    try {
      return structuredClone(value);
    } catch {
      // Fallback recursivo para objetos con ciclos o no clonables
    }
  }
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const arr = [];
    seen.set(value, arr);
    for (let i = 0; i < value.length; i++) {
      arr.push(safeClone(value[i], seen));
    }
    return arr;
  }
  const obj = {};
  seen.set(value, obj);
  for (const key of Object.keys(value)) {
    obj[key] = safeClone(value[key], seen);
  }
  return obj;
}

function isNodeRuntime() {
  return typeof process !== 'undefined' && Boolean(process.versions?.node);
}

async function loadNodeEconomyTable() {
  const fsMod = await import('node:fs');
  const pathMod = await import('node:path');
  const urlMod = await import('node:url');
  const dir = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
  const candidate = pathMod.resolve(dir, '../../data/economy_chunks.json');
  if (!fsMod.existsSync(candidate)) {
    return DEFAULT_ECONOMY_TABLE;
  }
  return JSON.parse(fsMod.readFileSync(candidate, 'utf8'));
}

export async function loadDefaultEconomyTable(options = {}) {
  if (isNodeRuntime()) {
    try {
      return await loadNodeEconomyTable();
    } catch {
      return DEFAULT_ECONOMY_TABLE;
    }
  }
  if (typeof fetch === 'function') {
    const url = options.url || new URL('../../data/economy_chunks.json', import.meta.url).href;
    try {
      const res = await fetch(url);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      return DEFAULT_ECONOMY_TABLE;
    }
  }
  return DEFAULT_ECONOMY_TABLE;
}

function computeChunkDistance(chunkId, activeZoneId, economyMap, fallbackDist = 1) {
  if (!chunkId || chunkId === activeZoneId) return 0;
  const active = economyMap.get(activeZoneId);
  if (active && Array.isArray(active.adjacentChunks) && active.adjacentChunks.includes(chunkId)) {
    return 1;
  }
  const entry = economyMap.get(chunkId);
  if (entry && Number.isFinite(entry.distanceFromOrigin)) {
    return Math.max(1, entry.distanceFromOrigin);
  }
  return Math.max(1, fallbackDist);
}

export function computeCommodityPrice(commodity, distance, worldFactors, pricingModel) {
  const weights = pricingModel?.weights || {};
  const availability = clamp(Number(commodity.availability ?? 0.5), 0, 1);
  const need = clamp(Number(commodity.need ?? 0.5), 0, 1);
  const scarcity = 1 - availability;

  const warTension = clamp(Number(worldFactors?.warTension ?? 0.2), 0, 1);
  const blight = clamp(Number(worldFactors?.blightOrDisgust ?? 0.1), 0, 1);
  const tradeHealth = clamp(Number(worldFactors?.tradeRouteHealth ?? 0.5), 0, 1);
  const seasonMod = Number(worldFactors?.seasonMod ?? 0);
  const modBias = Number(worldFactors?.modBias ?? 0);

  const multRaw =
    1 +
    scarcity * (weights.scarcity ?? 0.55) +
    need * (weights.need ?? 0.45) +
    distance * (weights.distancePerChunk ?? 0.08) +
    warTension * (weights.warTension ?? 0.35) +
    blight * (weights.blightOrDisgust ?? 0.3) +
    tradeHealth * (weights.tradeRouteHealth ?? -0.25) +
    seasonMod * (weights.seasonMod ?? 0.2) +
    modBias * (weights.modBias ?? 1.0);

  const minMult = Number(pricingModel?.clampMinMult ?? 0.35);
  const maxMult = Number(pricingModel?.clampMaxMult ?? 4.5);
  const multiplier = clamp(multRaw, minMult, maxMult);
  const basePrice = Math.max(0.01, Number(commodity.basePrice ?? 1));

  return {
    basePrice,
    availability: Number(availability.toFixed(3)),
    need: Number(need.toFixed(3)),
    scarcity: Number(scarcity.toFixed(3)),
    distance,
    multiplier: Number(multiplier.toFixed(3)),
    unitPrice: Number((basePrice * multiplier).toFixed(2))
  };
}

export function advanceClock(worldClock) {
  const prev = worldClock && typeof worldClock === 'object' ? worldClock : {};
  const currentBlock = TIME_BLOCKS.includes(prev.timeBlock) ? prev.timeBlock : 'dusk';
  const idx = TIME_BLOCKS.indexOf(currentBlock);
  const nextIdx = (idx + 1) % TIME_BLOCKS.length;
  const dayDelta = nextIdx === 0 ? 1 : 0;
  return {
    day: Math.max(1, Number(prev.day ?? 1)) + dayDelta,
    timeBlock: TIME_BLOCKS[nextIdx],
    weather: prev.weather || 'clear'
  };
}

export function runWorldTick(state, ctx = {}) {
  const nextState = safeClone(state || {});
  const meta = nextState.meta || (nextState.meta = {});
  const tick = Number.isFinite(ctx.tick) ? ctx.tick : (Number(meta.turn ?? 0) + 1);
  const seed = ctx.seed ?? meta.seed ?? 1337;
  const branchId = ctx.branchId ?? meta.branchId ?? 'main';
  const cullingRadius = Math.max(1, Number(ctx.cullingRadius ?? 2));
  const maxDistantBatches = Math.max(1, Number(ctx.maxDistantBatches ?? 2));

  meta.schemaVersion = meta.schemaVersion ?? 1;
  meta.seed = seed;
  meta.branchId = branchId;
  meta.turn = tick;

  nextState.worldClock = advanceClock(nextState.worldClock);

  const table = ctx.economyTable || DEFAULT_ECONOMY_TABLE;
  const pricingModel = table.pricingModel || {};
  const econState = nextState.economy || (nextState.economy = { chunks: {}, prices: {} });

  const baseChunks = Array.isArray(table.chunks) ? table.chunks : [];
  const economyMap = new Map(baseChunks.map((c) => [c.chunkId, c]));

  const activeZoneId = nextState.activeZone?.id || 'campamento';
  const distantRegions = nextState.distantRegions || (nextState.distantRegions = {});
  const pendingRumors = nextState.pendingRumorsAndEvents || (nextState.pendingRumorsAndEvents = []);

  const events = [];
  const worldEvents = [];
  const economySnapshot = {};

  for (const baseChunk of baseChunks) {
    const id = baseChunk.chunkId;
    const saved = econState.chunks[id] || {};
    const factors = {
      ...(baseChunk.worldFactors || {}),
      ...(saved.worldFactors || {})
    };

    const dist = computeChunkDistance(id, activeZoneId, economyMap, baseChunk.distanceFromOrigin ?? 1);
    const isNear = dist <= cullingRadius;

    const rng = mulberry32(hashSeed(`${seed}:${branchId}:${tick}:${id}:econ`));
    const commoditiesOut = {};
    const pricesOut = {};

    const savedComms = saved.commodities || {};
    const baseComms = baseChunk.commodities || {};

    for (const [itemKey, baseComm] of Object.entries(baseComms)) {
      const curr = savedComms[itemKey] || baseComm;
      const restock = Number(baseComm.restockRate ?? 0.02);
      const consume = Number(baseComm.consumptionRate ?? 0.03);
      const jitter = (rng() - 0.5) * (isNear ? 0.03 : 0.08);

      const nextAvail = clamp(
        Number(curr.availability ?? baseComm.availability ?? 0.5) + restock - consume + jitter,
        0.02,
        1
      );
      const nextNeed = clamp(
        Number(curr.need ?? baseComm.need ?? 0.5) + (consume - restock) * 0.5 + jitter * 0.4,
        0.05,
        1
      );

      const commNode = {
        ...baseComm,
        availability: Number(nextAvail.toFixed(3)),
        need: Number(nextNeed.toFixed(3))
      };
      commoditiesOut[itemKey] = commNode;

      const pricing = computeCommodityPrice(commNode, dist, factors, pricingModel);
      pricesOut[itemKey] = pricing.unitPrice;
      commoditiesOut[itemKey].unitPrice = pricing.unitPrice;
      commoditiesOut[itemKey].multiplier = pricing.multiplier;
    }

    econState.chunks[id] = {
      chunkId: id,
      distanceFromActive: dist,
      worldFactors: factors,
      commodities: commoditiesOut,
      lastTick: tick
    };
    econState.prices[id] = pricesOut;
    economySnapshot[id] = { distanceFromActive: dist, prices: pricesOut };

    if (!isNear && id !== activeZoneId) {
      const reg = distantRegions[id] || (distantRegions[id] = { tension: factors.warTension ?? 0.3 });
      const batchSlot = (tick + hashSeed(id)) % maxDistantBatches;
      if (batchSlot === 0) {
        const delta = (rng() - 0.45) * 0.08;
        reg.tension = Number(clamp(Number(reg.tension ?? 0.3) + delta, 0, 1).toFixed(3));
        if (rng() < 0.18) {
          const rumor = {
            eventId: `${branchId}_${seed}_t${tick}_${id}_rumor`,
            tick,
            seed,
            branchId,
            type: 'distant_region_shift',
            chunkId: id,
            tension: reg.tension
          };
          pendingRumors.push(rumor);
          worldEvents.push(rumor);
          events.push(rumor);
        }
      }
    }
  }

  const tickEvent = {
    eventId: `${branchId}_${seed}_t${tick}_world_tick`,
    tick,
    seed,
    branchId,
    type: 'world_tick_advanced',
    activeZoneId,
    clock: nextState.worldClock
  };
  events.push(tickEvent);
  worldEvents.push(tickEvent);

  return {
    nextState,
    events,
    worldEvents,
    economySnapshot
  };
}

export const worldTick = runWorldTick;
export { TIME_BLOCKS };