// Adaptador Azgaar Fantasy Map Generator -> mapa persistible D-D Hextate.
// ESM puro (sin node:fs / node:zlib / require): usable desde core/ y web/.
// Entrada: exportos tipo Azgaar (cells/biomes/elevations/rivers/routes/regions/settlements),
// grids de casillas o objetos { width, height, rgba } de PNG. Salida: mapa con chunks
// 16x16, regiones, ríos, rutas, asentamientos y warnings estructurados.

import { createRng } from "../dice/rng.js";
import {
  TILE_TYPES,
  TILE_FLOOR,
  TILE_WALL,
  TILE_DOOR,
  TILE_COVER,
  TILE_SPAWN,
  TILE_STAIRS,
  TILE_CHEST,
  TILE_WATER,
  TILE_SHADOW,
  TILE_ECHO,
  TILE_LIGHT,
} from "../tile-system.js";
import { palette as defaultPalette } from "../palette.js";

const DEFAULT_CHUNK_SIZE = 16;
const MIN_DIM = 8;
const MAX_DIM = 512;

const BIOME_ALIASES = new Map([
  ["ocean", "ocean"], ["mar", "ocean"], ["water", "ocean"], ["agua", "ocean"],
  ["beach", "beach"], ["playa", "beach"],
  ["grassland", "grassland"], ["llano", "grassland"], ["plains", "grassland"], ["prairie", "grassland"],
  ["forest", "forest"], ["bosque", "forest"], ["woods", "forest"],
  ["jungle", "jungle"], ["selva", "jungle"],
  ["desert", "desert"], ["desierto", "desert"],
  ["tundra", "tundra"], ["tundra", "tundra"],
  ["snow", "snow"], ["nieve", "snow"],
  ["mountain", "mountain"], ["montaña", "mountain"], ["mountains", "mountain"], ["montana", "mountain"],
  ["swamp", "swamp"], ["pantano", "swamp"], ["marsh", "swamp"],
]);

const TILE_BY_BIOME = new Map([
  ["ocean", TILE_WATER],
  ["swamp", TILE_WATER],
  ["mountain", TILE_WALL],
  ["forest", TILE_COVER],
  ["jungle", TILE_COVER],
  ["desert", TILE_FLOOR],
  ["tundra", TILE_FLOOR],
  ["snow", TILE_FLOOR],
  ["beach", TILE_FLOOR],
  ["grassland", TILE_FLOOR],
]);

const SETTLEMENT_NAMES = [
  "Aldea de Ceniza", "Puerto del Vado", "Ciudad Alta", "Fortaleza de Hierro",
  "Bosque Olvidado", "Mercado de Piedra", "Refugio de Niebla", "Acueducto",
];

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

function isGrid(value) {
  return Array.isArray(value) && value.length > 0 && Array.isArray(value[0]);
}

function gridDimensions(grid) {
  if (!isGrid(grid)) return null;
  return { width: grid[0].length, height: grid.length };
}

function normalizeBiome(value) {
  if (typeof value === "string") {
    const key = value.trim().toLowerCase();
    if (BIOME_ALIASES.has(key)) return BIOME_ALIASES.get(key);
  }
  if (value && typeof value === "object") {
    const candidate = value.biome ?? value.type ?? value.id ?? value.name;
    if (typeof candidate === "string") return normalizeBiome(candidate);
  }
  return null;
}

function biomeFromTile(type) {
  if (type === TILE_WALL) return "mountain";
  if (type === TILE_WATER) return "ocean";
  if (type === TILE_COVER) return "forest";
  if (type === TILE_SPAWN || type === TILE_DOOR || type === TILE_STAIRS || type === TILE_CHEST) return "grassland";
  return "grassland";
}

function normalizeTileType(value) {
  if (typeof value !== "string") return TILE_FLOOR;
  if (TILE_TYPES[value]) return value;
  const match = Object.entries(TILE_TYPES).find(([, def]) => def.id === value);
  return match ? match[0] : TILE_FLOOR;
}

function tileTypeForCell({ biome, elevation, water, river, road, settlementId }) {
  if (settlementId) return TILE_SPAWN;
  if (water || river) return TILE_WATER;
  if (biome === "mountain") return TILE_WALL;
  if (biome === "forest" || biome === "jungle") return TILE_COVER;
  if (road) return TILE_FLOOR;
  if (BIOME_ALIASES.has(biome)) return TILE_BY_BIOME.get(biome) ?? TILE_FLOOR;
  if (Number.isFinite(elevation) && elevation > 0.78) return TILE_WALL;
  return TILE_FLOOR;
}

function pointFrom(value) {
  if (Array.isArray(value)) {
    return { x: finiteNumber(value[0], NaN), y: finiteNumber(value[1], NaN) };
  }
  if (value && typeof value === "object") {
    return { x: finiteNumber(value.x ?? value.tx ?? value[0], NaN), y: finiteNumber(value.y ?? value.ty ?? value[1], NaN) };
  }
  return null;
}

function pointsOf(entry) {
  if (!entry) return [];
  if (Array.isArray(entry.points)) return entry.points.map(pointFrom).filter(Boolean);
  if (Array.isArray(entry.path)) return entry.path.map(pointFrom).filter(Boolean);
  if (Array.isArray(entry.coordinates)) return entry.coordinates.map(pointFrom).filter(Boolean);
  if (Array.isArray(entry)) return entry.map(pointFrom).filter(Boolean);
  const single = pointFrom(entry);
  return single ? [single] : [];
}

function normalizeSettlements(raw, warnings, seed, branchId) {
  const source = raw.settlements ?? raw.burgs ?? raw.cities ?? raw.settlement ?? [];
  if (!Array.isArray(source)) {
    warnings.push(mapWarning("SETTLEMENTS_INVALID", "La lista de asentamientos no es un arreglo; se ignorará.", seed, branchId, { provided: typeof source }));
    return [];
  }
  return source
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const point = pointFrom(entry);
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      return {
        id: String(entry.id ?? entry.burgId ?? entry.name ?? `settlement_${index}`),
        name: String(entry.name ?? entry.label ?? `Asentamiento ${index + 1}`),
        x: Math.trunc(point.x),
        y: Math.trunc(point.y),
        faction: entry.faction ?? entry.factionControl ?? "Neutral",
        tier: entry.tier ?? entry.type ?? "town",
        province: entry.province ?? entry.regionId ?? null,
      };
    })
    .filter(Boolean);
}

function normalizeRivers(raw, warnings, seed, branchId) {
  const source = raw.rivers ?? raw.river ?? raw.watercourses ?? [];
  if (!Array.isArray(source)) {
    warnings.push(mapWarning("RIVERS_INVALID", "La lista de ríos no es un arreglo; se ignorará.", seed, branchId, { provided: typeof source }));
    return [];
  }
  return source
    .map((entry, index) => {
      const points = pointsOf(entry).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
      if (points.length < 2) return null;
      return {
        id: String(entry.id ?? `river_${index}`),
        name: String(entry.name ?? entry.label ?? `Río ${index + 1}`),
        points,
      };
    })
    .filter(Boolean);
}

function normalizeRoutes(raw, warnings, seed, branchId) {
  const source = raw.routes ?? raw.roads ?? raw.route ?? [];
  if (!Array.isArray(source)) {
    warnings.push(mapWarning("ROUTES_INVALID", "La lista de rutas no es un arreglo; se ignorará.", seed, branchId, { provided: typeof source }));
    return [];
  }
  return source
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const points = pointsOf(entry).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
      const chunkIds = Array.isArray(entry.chunkIds) ? entry.chunkIds.map(String) : [];
      if (points.length < 2 && chunkIds.length === 0) return null;
      return {
        id: String(entry.id ?? `route_${index}`),
        name: String(entry.name ?? entry.label ?? `Ruta ${index + 1}`),
        points,
        chunkIds,
        from: entry.from ?? entry.fromId ?? null,
        to: entry.to ?? entry.toId ?? null,
      };
    })
    .filter(Boolean);
}

function normalizeRegions(raw, warnings, seed, branchId) {
  const source = raw.regions ?? raw.provinces ?? raw.region ?? [];
  if (!Array.isArray(source)) {
    warnings.push(mapWarning("REGIONS_INVALID", "La lista de regiones no es un arreglo; se usará agregación por bioma.", seed, branchId, { provided: typeof source }));
    return [];
  }
  return source
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const point = pointFrom(entry.centroid ?? entry.center ?? entry);
      return {
        id: String(entry.id ?? entry.idProvince ?? `region_${index}`),
        name: String(entry.name ?? entry.label ?? `Región ${index + 1}`),
        biome: normalizeBiome(entry.biome ?? entry.type ?? entry.terrain),
        centroid: point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null,
        chunkIds: Array.isArray(entry.chunkIds) ? entry.chunkIds.map(String) : [],
      };
    })
    .filter(Boolean);
}

function mapWarning(code, message, seed, branchId, meta = {}) {
  return {
    eventId: `mapwarn_${branchId}_${seed}_${meta.seq ?? 0}_${code}`,
    code,
    level: meta.level ?? "WARN",
    tick: 0,
    seed,
    branchId,
    message,
    meta,
  };
}

function buildColorMap(palette) {
  const idToType = {};
  for (const [type, def] of Object.entries(TILE_TYPES)) idToType[def.id] = type;
  const map = new Map();
  for (const [hex, def] of Object.entries(palette?.colors ?? {})) {
    const type = idToType[def?.id] ?? (def?.id === "floor_street" ? TILE_FLOOR : null);
    if (type) map.set(hex.toUpperCase(), type);
  }
  return map;
}

function decodePixels(raw, palette, warnings, seed, branchId) {
  const width = Math.trunc(finiteNumber(raw.width, 0));
  const height = Math.trunc(finiteNumber(raw.height, 0));
  const rgba = raw.rgba;
  if (!(width > 0 && height > 0) || !(rgba instanceof Uint8Array || Array.isArray(rgba))) {
    warnings.push(mapWarning("PIXELS_INVALID", "Datos PNG sin width/height o rgba válidos; se usará un mapa vacío.", seed, branchId));
    return null;
  }
  if (rgba.length < width * height * 4) {
    warnings.push(mapWarning("PIXELS_TRUNCATED", "El buffer rgba está truncado; se completará con floor.", seed, branchId, { width, height, expected: width * height * 4, actual: rgba.length }));
  }
  const colorMap = buildColorMap(palette);
  const grid = [];
  const unknown = new Set();
  for (let y = 0; y < height; y += 1) {
    const row = [];
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx] ?? 0;
      const g = rgba[idx + 1] ?? 0;
      const b = rgba[idx + 2] ?? 0;
      const a = rgba[idx + 3] ?? 255;
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("")}`;
      const type = a < 128 ? TILE_FLOOR : colorMap.get(hex);
      if (type) row.push(type);
      else {
        unknown.add(hex);
        row.push(TILE_FLOOR);
      }
    }
    grid.push(row);
  }
  if (unknown.size > 0) {
    warnings.push(mapWarning("PALETTE_COLOR_MISMATCH", `Colores no reconocidos en el PNG (${unknown.size} únicos); se usó floor.`, seed, branchId, { colors: [...unknown].slice(0, 8), count: unknown.size }));
  }
  return { width, height, grid, biome: "imported", elevation: 0.5 };
}

function padGrid(grid, width, height, fallbackValue) {
  const next = Array.from({ length: height }, (_, y) => {
    const source = grid[y] ?? [];
    return Array.from({ length: width }, (_, x) => (x < source.length ? source[x] : fallbackValue));
  });
  return next;
}

function computeRegionsFromBiomes(biomeGrid, width, height, chunkSize = DEFAULT_CHUNK_SIZE) {
  const regionGrid = Array.from({ length: height }, () => Array(width).fill(null));
  const regions = [];
  let counter = 0;
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (regionGrid[y][x] !== null) continue;
      const biome = biomeGrid[y][x];
      const id = `region_${String(counter).padStart(3, "0")}`;
      counter += 1;
      const chunkIds = new Set();
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      const queue = [[x, y]];
      regionGrid[y][x] = id;
      while (queue.length > 0) {
        const [cx, cy] = queue.pop();
        chunkIds.add(`chunk_${Math.floor(cx / chunkSize)}_${Math.floor(cy / chunkSize)}`);
        minX = Math.min(minX, cx);
        maxX = Math.max(maxX, cx);
        minY = Math.min(minY, cy);
        maxY = Math.max(maxY, cy);
        sumX += cx;
        sumY += cy;
        count += 1;
        for (const [dx, dy] of directions) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (regionGrid[ny][nx] !== null) continue;
          if (biomeGrid[ny][nx] !== biome) continue;
          regionGrid[ny][nx] = id;
          queue.push([nx, ny]);
        }
      }
      regions.push({
        id,
        name: `Región ${counter}`,
        biome,
        centroid: { x: sumX / count, y: sumY / count },
        bounds: { minX, minY, maxX, maxY },
        chunkIds: [...chunkIds],
        cellCount: count,
      });
    }
  }
  return { regionGrid, regions };
}

function assignRegionByCentroid(regions, width, height) {
  const regionGrid = Array.from({ length: height }, () => Array(width).fill(null));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let best = regions[0]?.id ?? null;
      let bestDistance = Infinity;
      for (const region of regions) {
        if (!region.centroid) continue;
        const distance = (x - region.centroid.x) ** 2 + (y - region.centroid.y) ** 2;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = region.id;
        }
      }
      regionGrid[y][x] = best;
    }
  }
  return regionGrid;
}

function markLine(cells, width, height, points, onPoint) {
  for (let i = 0; i < points.length - 1; i += 1) {
    const x0 = points[i].x;
    const y0 = points[i].y;
    const x1 = points[i + 1].x;
    const y1 = points[i + 1].y;
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let x = x0;
    let y = y0;
    while (true) {
      if (x >= 0 && y >= 0 && x < width && y < height) onPoint(cells[y][x], x, y);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
    }
  }
}

function buildChunkMetadata(cells, elevations, waterGrid, riverGrid, roadGrid, settlementGrid, regionGrid, width, height, chunkSize) {
  const chunks = [];
  const chunksX = Math.ceil(width / chunkSize);
  const chunksY = Math.ceil(height / chunkSize);
  for (let cy = 0; cy < chunksY; cy += 1) {
    for (let cx = 0; cx < chunksX; cx += 1) {
      const x0 = cx * chunkSize;
      const y0 = cy * chunkSize;
      const x1 = Math.min(width, x0 + chunkSize);
      const y1 = Math.min(height, y0 + chunkSize);
      const counts = new Map();
      const biomeCounts = new Map();
      let elevationSum = 0;
      let cellsCount = 0;
      let water = false;
      let river = false;
      let road = false;
      let settlementId = null;
      let faction = null;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const biome = cells[y][x] ?? "grassland";
          biomeCounts.set(biome, (biomeCounts.get(biome) ?? 0) + 1);
          elevationSum += finiteNumber(elevations[y][x], 0.5);
          cellsCount += 1;
          if (waterGrid[y][x]) water = true;
          if (riverGrid[y][x]) river = true;
          if (roadGrid[y][x]) road = true;
          if (settlementGrid[y][x]) {
            settlementId = settlementGrid[y][x];
            faction = faction ?? settlementId;
          }
        }
      }
      let biome = "grassland";
      let best = -1;
      for (const [key, count] of biomeCounts) if (count > best) { best = count; biome = key; }
      const regionId = regionGrid[y0]?.[x0] ?? null;
      chunks.push({
        id: `chunk_${cx}_${cy}`,
        coords: { cx, cy },
        size: chunkSize,
        biome,
        regionId,
        elevation: Number((elevationSum / Math.max(1, cellsCount)).toFixed(4)),
        water,
        river,
        road,
        settlementId,
        faction,
      });
    }
  }
  return chunks;
}

function assembleMap({
  cells, elevations, waterGrid, riverGrid, roadGrid, settlementGrid, regionGrid,
  width, height, chunkSize, seed, branchId, source, regions, settlements, rivers, routes, warnings, features, tileOverride,
}) {
  const biomeGrid = cells;
  const computedRegions = computeRegionsFromBiomes(biomeGrid, width, height, chunkSize);
  const regionAssignments = regionGrid ?? computedRegions.regionGrid;
  const regionList = regions ?? computedRegions.regions;
  const chunks = buildChunkMetadata(
    biomeGrid, elevations, waterGrid, riverGrid, roadGrid, settlementGrid, regionAssignments,
    width, height, chunkSize,
  );
  const settlementById = new Map(settlements.map((settlement) => [settlement.id, settlement]));
  for (const chunk of chunks) {
    chunk.faction = chunk.settlementId ? settlementById.get(chunk.settlementId)?.faction ?? null : null;
  }

  const rng = createRng(seed, `map-features:${branchId}`);
  const gridChunks = chunks.map((chunk) => {
    const { cx, cy } = chunk.coords;
    const x0 = cx * chunkSize;
    const y0 = cy * chunkSize;
    const grid = Array.from({ length: chunkSize }, (_, ly) => {
      const gy = y0 + ly;
      return Array.from({ length: chunkSize }, (_, lx) => {
        const gx = x0 + lx;
        if (gx >= width || gy >= height) return TILE_FLOOR;
        if (settlementGrid[gy][gx]) return TILE_SPAWN;
        if (tileOverride) return tileOverride[gy][gx];
        return tileTypeForCell({
          biome: biomeGrid[gy][gx],
          elevation: finiteNumber(elevations[gy][gx], 0.5),
          water: waterGrid[gy][gx],
          river: riverGrid[gy][gx],
          road: roadGrid[gy][gx],
          settlementId: settlementGrid[gy][gx],
        });
      });
    });

    // Escenarios deterministas: escaleras junto a asentamientos y cofres en biomas hostiles.
    // Las importaciones desde PNG/grid conservan el grid exacto y no generan features.
    if (!features?.fixed) {
      const settlementCells = [];
      for (let y = 0; y < chunkSize; y += 1) {
        for (let x = 0; x < chunkSize; x += 1) {
          const gx = x0 + x;
          const gy = y0 + y;
          if (gx < width && gy < height && settlementGrid[gy][gx]) settlementCells.push({ x, y });
        }
      }
      let stairsPlaced = false;
      if (settlementCells.length > 0) {
        const anchor = settlementCells[0];
        for (let radius = 1; radius <= 4 && !stairsPlaced; radius += 1) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
            const sx = anchor.x + dx * radius;
            const sy = anchor.y + dy * radius;
            if (sx < 0 || sy < 0 || sx >= chunkSize || sy >= chunkSize) continue;
            if (grid[sy][sx] === TILE_FLOOR) {
              grid[sy][sx] = TILE_STAIRS;
              stairsPlaced = true;
              break;
            }
          }
        }
      }
      if (!stairsPlaced && (chunk.biome === "mountain" || chunk.biome === "forest" || chunk.settlementId || rng.chance(0.18))) {
        // Cofre determinista en una casilla despejada lejana al borde.
        const cx = 2 + (rng.nextFloat() * (chunkSize - 4)) | 0;
        const cy = 2 + (rng.nextFloat() * (chunkSize - 4)) | 0;
        if (grid[cy][cx] === TILE_FLOOR) grid[cy][cx] = TILE_CHEST;
      }
    }

    const tiles = grid.map((row) => row.map((type) => TILE_TYPES[type]?.id ?? type));
    const stairs = grid.flatMap((row, y) => row.map((type, x) => (type === TILE_STAIRS ? { x, y } : null))).filter(Boolean);
    const chests = grid.flatMap((row, y) => row.map((type, x) => (type === TILE_CHEST ? { x, y } : null))).filter(Boolean);
    const doors = grid.flatMap((row, y) => row.map((type, x) => (type === TILE_DOOR ? { x, y } : null))).filter(Boolean);
    const covers = grid.flatMap((row, y) => row.map((type, x) => (type === TILE_COVER ? { x, y } : null))).filter(Boolean);
    const spawns = grid.flatMap((row, y) => row.map((type, x) => (type === TILE_SPAWN ? { x, y } : null))).filter(Boolean);

    return {
      ...chunk,
      grid,
      tiles,
      features: { stairs, chests, doors, covers, spawns },
    };
  });

  return {
    schemaVersion: 1,
    seed,
    branchId,
    chunkSize,
    width,
    height,
    cols: Math.ceil(width / chunkSize),
    rows: Math.ceil(height / chunkSize),
    source,
    regions: regionList,
    rivers,
    routes,
    settlements,
    chunks: gridChunks,
    warnings,
    stats: {
      width,
      height,
      chunks: gridChunks.length,
      regionCount: regionList.length,
      riverCount: rivers.length,
      routeCount: routes.length,
      settlementCount: settlements.length,
      stairs: gridChunks.reduce((acc, c) => acc + c.features.stairs.length, 0),
      chests: gridChunks.reduce((acc, c) => acc + c.features.chests.length, 0),
      features: features ?? { generatedBy: "azgaarAdapter" },
    },
  };
}

export function normalizeAzgaarMap(raw, options = {}) {
  const fallbackSeed = Number.isFinite(Number(options.seed ?? raw?.seed ?? 1337)) ? Number(options.seed ?? raw?.seed ?? 1337) >>> 0 : 1337;
  const fallbackBranch = String(options.branchId ?? raw?.branchId ?? "main");
  if (!raw || typeof raw !== "object") {
    const empty = normalizeAzgaarMap(
      {
        width: 16,
        height: 16,
        cells: Array.from({ length: 16 }, () => Array(16).fill("grassland")),
        elevations: Array.from({ length: 16 }, () => Array(16).fill(0.5)),
      },
      { seed: fallbackSeed, branchId: fallbackBranch, chunkSize: 16 },
    );
    empty.warnings.unshift(mapWarning("MAP_DATA_INVALID", "Entrada de mapa no es un objeto; se generó un mapa vacío 16x16.", fallbackSeed, fallbackBranch, { seq: 0 }));
    return empty;
  }
  if (typeof raw !== "object") {
    throw new TypeError("normalizeAzgaarMap espera un objeto con datos de mapa.");
  }
  const seed = Number.isFinite(Number(options.seed ?? raw.seed ?? raw.meta?.seed))
    ? Number(options.seed ?? raw.seed ?? raw.meta?.seed) >>> 0
    : 1337;
  const branchId = String(options.branchId ?? raw.branchId ?? raw.meta?.branchId ?? "main");
  const chunkSize = clampInt(options.chunkSize ?? 16, 8, 64, DEFAULT_CHUNK_SIZE);
  const warnings = [];
  let seq = 0;
  const warn = (code, message, meta = {}) => {
    seq += 1;
    warnings.push(mapWarning(code, message, seed, branchId, { ...meta, seq }));
  };

  const usesPixels = Boolean(raw.rgba) && !raw.cells && !raw.biomes && !raw.grid && !raw.tiles;
  const pixels = usesPixels ? decodePixels(raw, options.palette ?? defaultPalette, warnings, seed, branchId) : null;
  let width = Math.trunc(finiteNumber(options.width ?? raw.width, 0));
  let height = Math.trunc(finiteNumber(options.height ?? raw.height, 0));
  let cells = null;
  let elevations = null;
  let waterGrid = null;
  let riverGrid = null;
  let roadGrid = null;
  let biomeGrid = null;
  let tileOverride = null;

  if (pixels) {
    width = pixels.width;
    height = pixels.height;
    cells = pixels.grid.map((row) => row.map(biomeFromTile));
    tileOverride = pixels.grid;
    elevations = cells.map((row) => row.map(() => 0.5));
    waterGrid = cells.map((row) => row.map((type) => type === TILE_WATER));
    riverGrid = waterGrid.map((row) => row.map(() => false));
    roadGrid = cells.map((row) => row.map(() => false));
  } else {
    const cellGrid = raw.cells ?? raw.biomes ?? raw.terrain?.biomes ?? null;
    const elevationGrid = raw.elevations ?? raw.terrain?.elevations ?? raw.heights ?? null;
    const tileGrid = raw.grid ?? raw.tiles ?? null;
    const cellDims = gridDimensions(cellGrid);
    const tileDims = gridDimensions(tileGrid);
    const elevationDims = gridDimensions(elevationGrid);

    if (cellGrid && Array.isArray(cellGrid[0]) && typeof cellGrid[0][0] === "string") {
      cells = cellGrid;
    } else if (tileGrid && isGrid(tileGrid)) {
      tileOverride = tileGrid.map((row) => row.map(normalizeTileType));
      cells = tileOverride.map((row) => row.map(biomeFromTile));
    } else {
      warn("MAP_DATA_MISSING", "No se encontraron cells/biomes ni grid de casillas; se generará un mapa vacío 16x16.");
      cells = Array.from({ length: 16 }, () => Array(16).fill("grassland"));
    }

    if (elevationGrid) {
      if (elevationDims.width === cells[0].length && elevationDims.height === cells.length) {
        elevations = elevationGrid.map((row) => row.map((value) => finiteNumber(value, 0.5)));
      } else {
        warn("ELEVATION_DIMENSION_MISMATCH", "Las elevations no coinciden con cells; se usó 0.5.", { expected: { width: cells[0].length, height: cells.length }, received: elevationDims });
        elevations = cells.map(() => cells[0].map(() => 0.5));
      }
    } else {
      elevations = cells.map(() => cells[0].map(() => 0.5));
    }

    waterGrid = raw.water ?? raw.waterMask ?? null;
    riverGrid = raw.riversMask ?? null;
    roadGrid = raw.roadsMask ?? null;
    const normalizeMask = (mask, fallback) => {
      if (!isGrid(mask)) return fallback;
      return mask.map((row) => row.map((value) => Boolean(value)));
    };
    waterGrid = normalizeMask(waterGrid, cells.map(() => cells[0].map(() => false)));
    riverGrid = normalizeMask(riverGrid, waterGrid.map((row) => row.map(() => false)));
    roadGrid = normalizeMask(roadGrid, cells.map(() => cells[0].map(() => false)));

    width = cells[0].length;
    height = cells.length;
    if (raw.width != null && Number(raw.width) !== width) warn("DIMENSIONS_MISMATCH", "raw.width no coincide con cells; se usó el tamaño de cells.");
    if (raw.height != null && Number(raw.height) !== height) warn("DIMENSIONS_MISMATCH", "raw.height no coincide con cells; se usó el tamaño de cells.");
  }

  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    warn("DIMENSIONS_INVALID", "Dimensiones inválidas; se usó 16x16.");
    width = 16;
    height = 16;
    cells = cells ?? Array.from({ length: 16 }, () => Array(16).fill("grassland"));
    elevations = elevations ?? cells.map(() => cells[0].map(() => 0.5));
    waterGrid = waterGrid ?? cells.map(() => cells[0].map(() => false));
    riverGrid = riverGrid ?? waterGrid.map((row) => row.map(() => false));
    roadGrid = roadGrid ?? cells.map(() => cells[0].map(() => false));
  }

  const targetWidth = Math.ceil(width / chunkSize) * chunkSize;
  const targetHeight = Math.ceil(height / chunkSize) * chunkSize;
  if (targetWidth !== width || targetHeight !== height) {
    warn("CHUNK_ALIGNMENT", "Las dimensiones no son múltiplos de chunkSize; se rellenó el mapa para alinear chunks.", { width, height, targetWidth, targetHeight, chunkSize });
  }
  width = targetWidth;
  height = targetHeight;
  cells = padGrid(cells, width, height, "grassland");
  elevations = padGrid(elevations, width, height, 0.5);
  waterGrid = padGrid(waterGrid, width, height, false);
  riverGrid = padGrid(riverGrid, width, height, false);
  roadGrid = padGrid(roadGrid, width, height, false);

  // Normalizar biomas y advertir desconocidos.
  const biomeCounts = new Map();
  const normalizedCells = cells.map((row) => row.map((value) => {
    const biome = normalizeBiome(value);
    if (!biome) {
      warn("UNKNOWN_BIOME", "Bioma no reconocido; se usó grassland.", { value: String(value) });
      biomeCounts.set("grassland", (biomeCounts.get("grassland") ?? 0) + 1);
      return "grassland";
    }
    biomeCounts.set(biome, (biomeCounts.get(biome) ?? 0) + 1);
    return biome;
  }));

  const settlements = normalizeSettlements(raw, warnings, seed, branchId);
  const rivers = normalizeRivers(raw, warnings, seed, branchId);
  const routes = normalizeRoutes(raw, warnings, seed, branchId);
  const providedRegions = normalizeRegions(raw, warnings, seed, branchId);

  waterGrid = waterGrid.map((row) => row.map((value) => Boolean(value)));
  riverGrid = riverGrid.map((row) => row.map((value) => Boolean(value)));
  roadGrid = roadGrid.map((row) => row.map((value) => Boolean(value)));

  // Aplicar ríos (recorrido de Bresenham) y rutas.
  for (const river of rivers) {
    markLine(normalizedCells, width, height, river.points, (cell, x, y) => {
      waterGrid[y][x] = true;
      riverGrid[y][x] = true;
      if (cell === "mountain") normalizedCells[y][x] = "grassland";
    });
  }
  for (const route of routes) {
    markLine(normalizedCells, width, height, route.points, (cell, x, y) => {
      if (!waterGrid[y][x]) roadGrid[y][x] = true;
    });
  }

  // Asentamientos: asegurar tierra y marcar casilla.
  const settlementGrid = Array.from({ length: height }, () => Array(width).fill(null));
  for (const settlement of settlements) {
    if (settlement.x < 0 || settlement.y < 0 || settlement.x >= width || settlement.y >= height) {
      warn("SETTLEMENT_OUT_OF_BOUNDS", "Asentamiento fuera de los límites del mapa; se omitió.", { id: settlement.id, x: settlement.x, y: settlement.y });
      continue;
    }
    if (waterGrid[settlement.y][settlement.x] || normalizedCells[settlement.y][settlement.x] === "mountain") {
      normalizedCells[settlement.y][settlement.x] = "grassland";
      waterGrid[settlement.y][settlement.x] = false;
      riverGrid[settlement.y][settlement.x] = false;
      warn("SETTLEMENT_INACCESSIBLE", "Asentamiento sobre agua/montaña; se reclamó como tierra.", { id: settlement.id, x: settlement.x, y: settlement.y });
    }
    settlementGrid[settlement.y][settlement.x] = settlement.id;
  }

  // Regiones: usar las proporcionadas o agrupar por bioma.
  let regions = providedRegions;
  let regionGrid = null;
  if (regions.length > 0) {
    regionGrid = assignRegionByCentroid(regions, width, height);
    if (raw.regions ?? raw.provinces ?? raw.region) {
      const covered = regionGrid.some((row) => row.some((id) => id !== null));
      if (!covered) warn("REGION_ASSIGNMENT_FALLBACK", "Regiones sin centroide; se usó asignación por celda.", {});
    }
  } else {
    const computed = computeRegionsFromBiomes(normalizedCells, width, height, chunkSize);
    regionGrid = computed.regionGrid;
    regions = computed.regions;
    regions.forEach((region, index) => {
      region.name = `Región ${index + 1}`;
    });
  }

  const assembled = assembleMap({
    cells: normalizedCells,
    elevations,
    waterGrid,
    riverGrid,
    roadGrid,
    settlementGrid,
    regionGrid,
    width,
    height,
    chunkSize,
    seed,
    branchId,
    source: raw.source ?? raw.generator ?? "azgaar",
    regions,
    settlements,
    rivers,
    routes,
    warnings,
    features: { imported: true, fixed: Boolean(tileOverride) },
    tileOverride,
  });

  assembled.stats.biomes = Object.fromEntries([...biomeCounts.entries()].sort(([a], [b]) => a.localeCompare(b)));
  return assembled;
}

function valueNoise(x, y, seed, octaves = 4) {
  let value = 0;
  let amplitude = 1;
  let frequency = 0.08;
  let norm = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    const xi = Math.floor(x * frequency);
    const yi = Math.floor(y * frequency);
    const xf = x * frequency - xi;
    const yf = y * frequency - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const hash = (ix, iy) => {
      let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    };
    const a = hash(xi, yi);
    const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1);
    const d = hash(xi + 1, yi + 1);
    const top = a + (b - a) * u;
    const bottom = c + (d - c) * u;
    value += (top + (bottom - top) * v) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return value / norm;
}

function biomeForClimate(temp, precip, elevation) {
  if (elevation < 0.16) return "ocean";
  if (elevation < 0.2) return "beach";
  if (elevation > 0.78) return "mountain";
  if (temp < 0.25) return precip > 0.55 ? "snow" : "tundra";
  if (temp < 0.5) return precip > 0.6 ? "forest" : precip > 0.3 ? "grassland" : "tundra";
  if (temp < 0.75) return precip > 0.65 ? "jungle" : precip > 0.35 ? "forest" : "grassland";
  return precip > 0.65 ? "jungle" : precip > 0.35 ? "grassland" : "desert";
}

function flowRiver(cells, elevations, waterGrid, riverGrid, startX, startY, width, height, maxSteps = 512, collectPath = false) {
  const path = [];
  let x = startX;
  let y = startY;
  let steps = 0;
  while (steps < maxSteps) {
    if (x <= 0 || x >= width - 1 || y <= 0 || y >= height - 1) {
      waterGrid[y][x] = true;
      riverGrid[y][x] = true;
      if (collectPath) path.push({ x, y });
      return collectPath ? path : true;
    }
    waterGrid[y][x] = true;
    riverGrid[y][x] = true;
    if (collectPath) path.push({ x, y });
    const neighbors = [
      [x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1],
      [x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x + 1, y + 1],
    ];
    let best = null;
    let bestElevation = Infinity;
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (waterGrid[ny][nx]) continue;
      const elevation = elevations[ny][nx];
      if (elevation < bestElevation) {
        bestElevation = elevation;
        best = [nx, ny];
      }
    }
    if (!best) break;
    x = best[0];
    y = best[1];
    steps += 1;
  }
  return collectPath ? path : false;
}

export function generateAzgaarLikeMap(options = {}) {
  const seed = Number.isFinite(Number(options.seed ?? 1337)) ? (Number(options.seed ?? 1337) >>> 0) : 1337;
  const branchId = String(options.branchId ?? "main");
  const requestedChunkSize = clampInt(options.chunkSize ?? 16, 8, 64, DEFAULT_CHUNK_SIZE);
  let width = clampInt(options.width ?? 64, MIN_DIM, MAX_DIM, 64);
  let height = clampInt(options.height ?? 64, MIN_DIM, MAX_DIM, 64);
  const warnings = [];
  let warningSeq = 0;
  const addWarning = (code, message, meta = {}) => {
    warningSeq += 1;
    warnings.push(mapWarning(code, message, seed, branchId, { ...meta, seq: warningSeq }));
  };
  const alignedWidth = Math.ceil(width / requestedChunkSize) * requestedChunkSize;
  const alignedHeight = Math.ceil(height / requestedChunkSize) * requestedChunkSize;
  if (alignedWidth !== width || alignedHeight !== height) {
    addWarning("CHUNK_ALIGNMENT", "Dimensiones generadas alineadas a chunkSize.", {
      width, height, targetWidth: alignedWidth, targetHeight: alignedHeight, chunkSize: requestedChunkSize,
    });
  }
  width = alignedWidth;
  height = alignedHeight;
  const chunkSize = requestedChunkSize;

  const cells = Array.from({ length: height }, () => Array(width).fill("grassland"));
  const elevations = Array.from({ length: height }, () => Array(width).fill(0.5));
  const waterGrid = Array.from({ length: height }, () => Array(width).fill(false));
  const riverGrid = Array.from({ length: height }, () => Array(width).fill(false));
  const roadGrid = Array.from({ length: height }, () => Array(width).fill(false));
  const settlementGrid = Array.from({ length: height }, () => Array(width).fill(null));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const continent = valueNoise(x, y, seed, 5);
      const detail = valueNoise(x * 2.7 + 31, y * 2.7 + 17, seed + 99, 3);
      const elevation = clamp(continent * 0.72 + detail * 0.28, 0, 1);
      const lat = 1 - y / Math.max(1, height - 1);
      const temp = clamp(0.25 + lat * 0.6 + (valueNoise(x, y, seed + 7, 3) - 0.5) * 0.25, 0, 1);
      const coastProximity = elevation < 0.24 ? 1 - elevation / 0.24 : 0;
      const precip = clamp(valueNoise(x * 1.7 + 5, y * 1.7 + 9, seed + 19, 4) * 0.75 + coastProximity * 0.25, 0, 1);
      const biome = biomeForClimate(temp, precip, elevation);
      cells[y][x] = biome;
      elevations[y][x] = elevation;
      if (biome === "ocean") waterGrid[y][x] = true;
    }
  }

  // Ríos: nacen en altitud y desembocan hacia el océano.
  const riverCount = clampInt(options.rivers ?? 3, 0, 8, 3);
  const rng = createRng(seed, `azgaar-rivers:${branchId}`);
  const riverEntries = [];
  for (let i = 0; i < riverCount; i += 1) {
    let start = null;
    for (let attempt = 0; attempt < 200 && !start; attempt += 1) {
      const x = 2 + Math.floor(rng.nextFloat() * (width - 4));
      const y = 2 + Math.floor(rng.nextFloat() * (height - 4));
      if (elevations[y][x] > 0.42 && cells[y][x] !== "ocean") start = [x, y];
    }
    if (start) {
      const path = flowRiver(cells, elevations, waterGrid, riverGrid, start[0], start[1], width, height, 512, true);
      if (path && path.length > 1) {
        riverEntries.push({ id: `river_${i + 1}`, name: `Río ${i + 1}`, points: path });
      }
    }
  }

  // Asentamientos sobre tierra firme, separados entre sí.
  const settlementCount = clampInt(options.settlements ?? 5, 0, 12, 5);
  const settlements = [];
  const used = new Set();
  for (let i = 0; i < settlementCount * 40 && settlements.length < settlementCount; i += 1) {
    const x = 2 + Math.floor(rng.nextFloat() * (width - 4));
    const y = 2 + Math.floor(rng.nextFloat() * (height - 4));
    if (waterGrid[y][x] || elevations[y][x] > 0.75) continue;
    if (cells[y][x] === "mountain") continue;
    let tooClose = false;
    for (const existing of settlements) {
      if (Math.abs(existing.x - x) + Math.abs(existing.y - y) < 6) { tooClose = true; break; }
    }
    if (tooClose) continue;
    const key = `${x},${y}`;
    if (used.has(key)) continue;
    used.add(key);
    settlements.push({
      id: `settlement_${settlements.length + 1}`,
      name: SETTLEMENT_NAMES[settlements.length % SETTLEMENT_NAMES.length],
      x,
      y,
      faction: i % 3 === 0 ? "Milicia" : i % 3 === 1 ? "Colonos" : "Comerciantes",
      tier: settlements.length === 0 ? "city" : "town",
      province: null,
    });
  }
  for (const settlement of settlements) {
    cells[settlement.y][settlement.x] = "grassland";
    elevations[settlement.y][settlement.x] = Math.min(elevations[settlement.y][settlement.x], 0.6);
    waterGrid[settlement.y][settlement.x] = false;
    riverGrid[settlement.y][settlement.x] = false;
    settlementGrid[settlement.y][settlement.x] = settlement.id;
  }

  // Rutas: conexiones en L con desvío mínimo por agua.
  const routes = [];
  for (let i = 0; i < settlements.length - 1; i += 1) {
    const a = settlements[i];
    const b = settlements[i + 1];
    const points = [{ x: a.x, y: a.y }];
    let cx = a.x;
    let cy = a.y;
    const pathX = [];
    while (cx !== b.x) { cx += cx < b.x ? 1 : -1; pathX.push({ x: cx, y: cy }); }
    const pathY = [];
    while (cy !== b.y) { cy += cy < b.y ? 1 : -1; pathY.push({ x: cx, y: cy }); }
    for (const point of [...pathX, ...pathY]) {
      if (waterGrid[point.y][point.x]) {
        // Desvía una celda si es posible.
        const detour = point.x + 1 < width && !waterGrid[point.y][point.x + 1]
          ? { x: point.x + 1, y: point.y }
          : point.x - 1 >= 0 && !waterGrid[point.y][point.x - 1]
            ? { x: point.x - 1, y: point.y }
            : point;
        if (!points.some((p) => p.x === detour.x && p.y === detour.y)) points.push(detour);
        continue;
      }
      if (!points.some((p) => p.x === point.x && p.y === point.y)) points.push(point);
    }
    points.push({ x: b.x, y: b.y });
    const unique = [];
    for (const point of points) {
      if (!unique.some((p) => p.x === point.x && p.y === point.y)) unique.push(point);
    }
    routes.push({
      id: `route_${i + 1}`,
      name: `Ruta ${a.name} - ${b.name}`,
      points: unique,
      chunkIds: [],
      from: a.id,
      to: b.id,
    });
  }

  const map = normalizeAzgaarMap(
    {
      source: "azgaar-like-generated",
      seed,
      branchId,
      width,
      height,
      cells,
      elevations,
      water: waterGrid,
      riversMask: riverGrid,
      roadsMask: roadGrid,
      settlements,
      rivers: riverEntries,
      routes,
      regions: [],
    },
    { seed, branchId, chunkSize },
  );

  // normalizeAzgaarMap no recibe warnings; reinyectamos las de generación.
  map.warnings = [...warnings, ...map.warnings];
  map.warnings.sort((a, b) => a.eventId.localeCompare(b.eventId));
  map.stats.alignmentWarnings = warnings.length;
  return map;
}

export {
  normalizeBiome,
  tileTypeForCell,
  buildColorMap,
  mapWarning,
  DEFAULT_CHUNK_SIZE,
};