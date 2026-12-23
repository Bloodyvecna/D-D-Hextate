// Interpreta un mapa persistible en chunks 16x16 con casillas, características
// jugables y enlace económico (data/economy_chunks.json). Sigue los contratos de
// chunk-engine.js / tile-system.js y es ESM puro (sin node:*).

import { chunkFromTypeGrid, getTile, isWalkable, blocksLos } from "../chunk-engine.js";
import {
  TILE_TYPES,
  TILE_STAIRS,
  TILE_CHEST,
  TILE_DOOR,
  TILE_COVER,
  TILE_SPAWN,
  tileDef,
} from "../tile-system.js";
import { computeCommodityPrice } from "../engine/worldTick.js";
import { createRng } from "../dice/rng.js";

const DEFAULT_CHUNK_SIZE = 16;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

function finiteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function mapWarning(code, message, seed, branchId, meta = {}) {
  return {
    eventId: `interpret_${branchId}_${seed}_${meta.seq ?? 0}_${code}`,
    code,
    level: meta.level ?? "WARN",
    tick: 0,
    seed,
    branchId,
    message,
    meta,
  };
}

function isGrid(value) {
  return Array.isArray(value) && value.length > 0 && Array.isArray(value[0]);
}

function gridDimensions(grid) {
  if (!isGrid(grid)) return null;
  return { width: grid[0].length, height: grid.length };
}

function scanFeatures(typeGrid) {
  const stairs = [];
  const chests = [];
  const doors = [];
  const covers = [];
  const spawns = [];
  for (let y = 0; y < typeGrid.length; y += 1) {
    for (let x = 0; x < (typeGrid[y]?.length ?? 0); x += 1) {
      const type = typeGrid[y][x];
      if (type === TILE_STAIRS) stairs.push({ x, y });
      if (type === TILE_CHEST) chests.push({ x, y });
      if (type === TILE_DOOR) doors.push({ x, y });
      if (type === TILE_COVER) covers.push({ x, y });
      if (type === TILE_SPAWN) spawns.push({ x, y });
    }
  }
  return { stairs, chests, doors, covers, spawns };
}

function buildEconomyLookup(economyTable) {
  const map = new Map();
  const entries = Array.isArray(economyTable?.chunks) ? economyTable.chunks : [];
  for (const entry of entries) {
    if (!entry || !entry.chunkId) continue;
    map.set(String(entry.chunkId), entry);
  }
  return map;
}

function resolveEconomy(chunk, economyMap, links) {
  const candidates = [
    chunk.economyId,
    chunk.id,
    chunk.settlementId,
    chunk.regionId,
    chunk.name,
  ].filter(Boolean).map(String);
  if (links && typeof links === "object") {
    for (const [key, value] of Object.entries(links)) {
      if (key === chunk.id || key === chunk.settlementId || key === chunk.regionId) {
        candidates.unshift(String(value));
      }
    }
  }
  for (const candidate of candidates) {
    const entry = economyMap.get(candidate);
    if (entry) return entry;
  }
  return null;
}

function attachEconomy(chunk, entry, activeChunkId, economyMap) {
  if (!entry) return { ...chunk, economy: null, economyLinked: false };
  const distance = Number.isFinite(entry.distanceFromOrigin)
    ? Math.max(0, entry.distanceFromOrigin)
    : 1;
  return {
    ...chunk,
    economyLinked: true,
    economyId: entry.chunkId,
    economy: {
      ...entry,
      distanceFromOrigin: distance,
      distanceFromActive: activeChunkId && activeChunkId === entry.chunkId ? 0 : distance,
      adjacentChunks: Array.isArray(entry.adjacentChunks) ? entry.adjacentChunks : [],
      worldFactors: entry.worldFactors ?? {},
      commodities: entry.commodities ?? {},
    },
  };
}

export function interpretMap(map, options = {}) {
  if (!map || typeof map !== "object") {
    throw new TypeError("interpretMap espera un mapa persistible.");
  }
  const seed = Number.isFinite(Number(map.seed)) ? Number(map.seed) >>> 0 : 1337;
  const branchId = String(map.branchId ?? "main");
  const chunkSize = clampInt(options.chunkSize ?? map.chunkSize ?? DEFAULT_CHUNK_SIZE, 8, 64, DEFAULT_CHUNK_SIZE);
  const warnings = [];
  let seq = 0;
  const warn = (code, message, meta = {}) => {
    seq += 1;
    warnings.push(mapWarning(code, message, seed, branchId, { ...meta, seq }));
  };

  const sourceChunks = Array.isArray(map.chunks) ? map.chunks : [];
  if (sourceChunks.length === 0) warn("MAP_CHUNKS_MISSING", "El mapa no contiene chunks; se devuelve una interpretación vacía.");
  if (!Number.isFinite(Number(map.width)) || !Number.isFinite(Number(map.height)) || map.width < 1 || map.height < 1) {
    warn("DIMENSIONS_INVALID", "Dimensiones de mapa inválidas.", { width: map.width, height: map.height });
  }
  if (Number(map.width) % chunkSize !== 0 || Number(map.height) % chunkSize !== 0) {
    warn("CHUNK_ALIGNMENT", "Las dimensiones del mapa no son múltiplos de chunkSize.", {
      width: map.width, height: map.height, chunkSize,
    });
  }

  const economyMap = buildEconomyLookup(options.economyTable);
  const interpretedChunks = [];
  const linkedIds = new Set();

  for (const source of sourceChunks) {
    if (!source || !Array.isArray(source.grid)) {
      warn("CHUNK_INVALID", "Chunk sin grid; se omitió.", { chunkId: source?.id ?? null });
      continue;
    }
    const dims = gridDimensions(source.grid);
    const size = clampInt(source.size ?? chunkSize, 4, 128, chunkSize);
    if (!dims || dims.width !== size || dims.height !== size) {
      warn("CHUNK_SIZE_MISMATCH", "El grid del chunk no coincide con su size; se usó el tamaño del grid.", {
        chunkId: source.id, expected: size, received: dims,
      });
    }
    const grid = dims && dims.width === size && dims.height === size
      ? source.grid
      : source.grid;

    const id = String(source.id ?? `chunk_${source.coords?.cx ?? 0}_${source.coords?.cy ?? 0}`);
    const coords = source.coords ?? {
      cx: Number(id.match(/chunk_(-?\d+)_(-?\d+)/)?.[1] ?? 0),
      cy: Number(id.match(/chunk_(-?\d+)_(-?\d+)/)?.[2] ?? 0),
    };
    const base = chunkFromTypeGrid(id, coords.cx, coords.cy, grid);
    const features = scanFeatures(base.typeGrid);

    // Enriquecimiento jugable: features explícitas del mapa y de la cuadrícula.
    const stairs = features.stairs.length > 0
      ? features.stairs
      : (source.features?.stairs ?? []).map(({ x, y }) => ({ x, y }));
    const chests = features.chests.length > 0
      ? features.chests
      : (source.features?.chests ?? []).map(({ x, y }) => ({ x, y }));
    const doors = features.doors.length > 0
      ? features.doors
      : (source.features?.doors ?? []).map(({ x, y }) => ({ x, y }));
    const covers = features.covers.length > 0
      ? features.covers
      : (source.features?.covers ?? []).map(({ x, y }) => ({ x, y }));
    const spawns = features.spawns.length > 0
      ? features.spawns
      : (source.features?.spawns ?? []).map(({ x, y }) => ({ x, y }));

    const economyEntry = resolveEconomy(source, economyMap, options.economyLinks);
    const withEconomy = attachEconomy(
      {
        ...base,
        biome: source.biome ?? "grassland",
        regionId: source.regionId ?? null,
        elevation: finiteNumber(source.elevation, 0.5),
        water: Boolean(source.water),
        river: Boolean(source.river),
        road: Boolean(source.road),
        settlementId: source.settlementId ?? null,
        faction: source.faction ?? null,
        stairs,
        chests,
        doors,
        covers,
        spawns,
        features: { stairs, chests, doors, covers, spawns },
      },
      economyEntry,
      options.activeChunkId ?? source.id,
      economyMap,
    );
    if (withEconomy.economyLinked) linkedIds.add(withEconomy.economyId);
    interpretedChunks.push(withEconomy);
  }

  const interpreted = {
    schemaVersion: 1,
    chunkSize,
    width: Number(map.width) || sourceChunks[0]?.size * chunkSize || 0,
    height: Number(map.height) || sourceChunks[0]?.size * chunkSize || 0,
    seed,
    branchId,
    chunks: interpretedChunks,
    economyTable: options.economyTable ?? null,
    linkedChunkIds: [...linkedIds],
    warnings: [...(Array.isArray(map.warnings) ? map.warnings : []), ...warnings],
    stats: {
      chunks: interpretedChunks.length,
      linkedChunks: linkedIds.size,
      stairs: interpretedChunks.reduce((acc, chunk) => acc + chunk.stairs.length, 0),
      chests: interpretedChunks.reduce((acc, chunk) => acc + chunk.chests.length, 0),
      doors: interpretedChunks.reduce((acc, chunk) => acc + chunk.doors.length, 0),
      waterChunks: interpretedChunks.filter((chunk) => chunk.water).length,
      riverChunks: interpretedChunks.filter((chunk) => chunk.river).length,
      roadChunks: interpretedChunks.filter((chunk) => chunk.road).length,
    },
  };
  return interpreted;
}

export function getLocalChunk(interpreted, cx, cy) {
  if (!interpreted || !Array.isArray(interpreted.chunks)) return null;
  return interpreted.chunks.find((chunk) => chunk.coords?.cx === cx && chunk.coords?.cy === cy) ?? null;
}

export function getChunkAtWorld(interpreted, x, y) {
  if (!interpreted) return null;
  const chunkSize = interpreted.chunkSize ?? DEFAULT_CHUNK_SIZE;
  return getLocalChunk(interpreted, Math.floor(x / chunkSize), Math.floor(y / chunkSize));
}

export function getVisibleChunks(interpreted, options = {}) {
  if (!interpreted) return [];
  const chunkSize = interpreted.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const radius = Math.max(0, clampInt(options.radius ?? 1, 0, 64, 1));
  const cx = Math.floor(Number(options.x ?? 0) / chunkSize);
  const cy = Math.floor(Number(options.y ?? 0) / chunkSize);
  const visible = [];
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const chunk = getLocalChunk(interpreted, cx + dx, cy + dy);
      if (chunk) visible.push(chunk);
    }
  }
  return visible;
}

export function chunkDistance(interpreted, a, b) {
  if (!a || !b) return Infinity;
  if (a.id && a.id === b.id) return 0;
  const ax = a.coords?.cx ?? 0;
  const ay = a.coords?.cy ?? 0;
  const bx = b.coords?.cx ?? 0;
  const by = b.coords?.cy ?? 0;
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

function hashNumber(value) {
  const str = String(value);
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

export function simulateDistantEconomy(interpreted, options = {}) {
  if (!interpreted) {
    return { tick: 0, seed: 0, branchId: "main", activeChunkId: null, nearEconomy: {}, distantSummary: {}, events: [] };
  }
  const seed = Number.isFinite(Number(options.seed ?? interpreted.seed)) ? Number(options.seed ?? interpreted.seed) >>> 0 : 1337;
  const branchId = String(options.branchId ?? interpreted.branchId ?? "main");
  const tick = clampInt(options.tick ?? 0, 0, Number.MAX_SAFE_INTEGER, 0);
  const radius = Math.max(1, clampInt(options.cullingRadius ?? 2, 1, 64, 2));
  const activeChunkId = options.activeChunkId ?? interpreted.chunks[0]?.id ?? null;
  const activeChunk = interpreted.chunks.find((chunk) => chunk.id === activeChunkId) ?? interpreted.chunks[0] ?? null;
  const economyTable = interpreted.economyTable;
  const entries = Array.isArray(economyTable?.chunks) ? economyTable.chunks : [];
  const economyMap = buildEconomyLookup(economyTable);
  const nearEconomy = {};
  const distantSummary = {};
  const events = [];

  for (const chunk of interpreted.chunks) {
    const distance = chunkDistance(interpreted, activeChunk, chunk);
    const entry = chunk.economy ?? economyMap.get(chunk.id) ?? null;
    const chunkDistanceValue = entry?.distanceFromOrigin ?? distance;

    if (distance <= radius) {
      const rng = createRng(seed, `economy:${chunk.id}:${tick}`);
      const commodities = {};
      const sourceCommodities = entry?.commodities ?? {};
      for (const [itemKey, baseComm] of Object.entries(sourceCommodities)) {
        const restock = finiteNumber(baseComm.restockRate, 0.02);
        const consume = finiteNumber(baseComm.consumptionRate, 0.03);
        const jitter = (rng.nextFloat() - 0.5) * 0.04;
        const availability = clamp(finiteNumber(baseComm.availability, 0.5) + restock - consume + jitter, 0.02, 1);
        const need = clamp(finiteNumber(baseComm.need, 0.5) + (consume - restock) * 0.5 + jitter * 0.4, 0.05, 1);
        const node = { ...baseComm, availability, need };
        const pricing = computeCommodityPrice(node, chunkDistanceValue, entry?.worldFactors ?? {}, economyTable?.pricingModel ?? {});
        commodities[itemKey] = {
          ...node,
          unitPrice: pricing.unitPrice,
          multiplier: pricing.multiplier,
          distance: chunkDistanceValue,
        };
      }
      nearEconomy[chunk.id] = {
        chunkId: chunk.id,
        biome: chunk.biome,
        regionId: chunk.regionId,
        distanceFromActive: distance,
        distanceFromOrigin: chunkDistanceValue,
        worldFactors: entry?.worldFactors ?? {},
        commodities,
      };
      continue;
    }

    // Fuera de vista: solo resumen determinista; no se simulan commodities ni se renderiza.
    const rng = createRng(seed, `distant:${chunk.id}:${tick}`);
    distantSummary[chunk.id] = {
      chunkId: chunk.id,
      biome: chunk.biome,
      regionId: chunk.regionId,
      distanceFromActive: distance,
      tension: Number((0.15 + rng.nextFloat() * 0.7).toFixed(3)),
      eventChance: Number((0.1 + rng.nextFloat() * 0.25).toFixed(3)),
      simulated: false,
    };
    events.push({
      eventId: `${branchId}_${seed}_t${tick}_${chunk.id}_distant`,
      tick,
      seed,
      branchId,
      type: "distant_chunk_summary",
      chunkId: chunk.id,
      simulated: false,
    });
  }

  return {
    tick,
    seed,
    branchId,
    activeChunkId: activeChunk?.id ?? null,
    nearRadius: radius,
    nearEconomy,
    distantSummary,
    events,
  };
}

export function chunkEnvironment(chunk, x, y) {
  if (!chunk) return null;
  const env = chunk.environmentVars?.[y]?.[x];
  if (env) return env;
  const type = getTile(chunk, x, y);
  return tileDef(type)?.environment ?? null;
}

export function tileFacts(chunk, x, y) {
  if (!chunk) return null;
  const type = getTile(chunk, x, y);
  if (!type) return null;
  const def = tileDef(type);
  const obstacle = chunk.obstacleProps?.[y]?.[x] ?? null;
  return {
    x,
    y,
    type,
    id: def.id,
    walkable: obstacle?.walkable ?? isWalkable(chunk, x, y),
    blocksLos: obstacle?.blocksLos ?? blocksLos(chunk, x, y),
    blocksMovement: obstacle?.blocksMovement ?? !def.walkable,
    cover: obstacle?.cover ?? def.cover ?? 0,
    obstacleType: obstacle?.obstacleType ?? def.obstacle ?? null,
    destructible: obstacle?.destructible ?? false,
    hp: obstacle?.hp ?? null,
    maxHp: obstacle?.maxHp ?? null,
    lootOrDebrisOnBreak: obstacle?.lootOrDebrisOnBreak ?? null,
    vaultableOrClimbable: obstacle?.vaultableOrClimbable ?? false,
    heightClass: obstacle?.heightClass ?? "low",
    state: obstacle?.state ?? "intact",
    environment: def.environment ?? null,
    environmentOverrides: obstacle?.environmentOverrides ?? null,
  };
}

export { TILE_TYPES, DEFAULT_CHUNK_SIZE };