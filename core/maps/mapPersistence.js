// Persistencia determinista del mapa D-D Hextate: JSON canónico, almacenamiento
// (localStorage/archivos) y round-trip PNG. ESM puro sin node:*; el acceso a fs
// se inyecta como funciones para mantener paridad con web/.

import { encodePNG } from "./pngExport.js";
import { normalizeAzgaarMap } from "./azgaarAdapter.js";
import { palette as defaultPalette } from "../palette.js";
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

export const DEFAULT_MAP_KEY = "dd-hextate:map:v1";
const DEFAULT_CHUNK_SIZE = 16;

const ID_TO_TYPE = (() => {
  const map = {};
  for (const [type, def] of Object.entries(TILE_TYPES)) map[def.id] = type;
  map["floor_street"] = "floor";
  return map;
})();

function finiteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

function clone(value) {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

function warning(code, message, seed, branchId, meta = {}) {
  return {
    eventId: `mapstore_${branchId}_${seed}_${meta.seq ?? 0}_${code}`,
    code,
    level: meta.level ?? "WARN",
    tick: 0,
    seed,
    branchId,
    message,
    meta,
  };
}

export function toTileKey(value) {
  if (typeof value !== "string") return TILE_FLOOR;
  if (TILE_TYPES[value]) return value;
  return ID_TO_TYPE[value] ?? TILE_FLOOR;
}

export function canonicalizeMap(map) {
  const copy = clone(map);
  const byId = (a, b) => String(a?.id ?? "").localeCompare(String(b?.id ?? ""));
  const byCoords = (a, b) => {
    const ak = `${a?.coords?.cy ?? 0}:${a?.coords?.cx ?? 0}:${a?.id ?? ""}`;
    const bk = `${b?.coords?.cy ?? 0}:${b?.coords?.cx ?? 0}:${b?.id ?? ""}`;
    return ak.localeCompare(bk);
  };
  if (Array.isArray(copy.chunks)) copy.chunks.sort(byCoords);
  for (const key of ["regions", "rivers", "routes", "settlements"]) {
    if (Array.isArray(copy[key])) copy[key].sort(byId);
  }
  if (Array.isArray(copy.warnings)) copy.warnings.sort((a, b) => String(a?.eventId ?? "").localeCompare(String(b?.eventId ?? "")));
  if (copy.stats && 'order' in copy.stats) delete copy.stats.order;
  return copy;
}

export function serializeMap(map, options = {}) {
  if (!map || typeof map !== "object") throw new TypeError("serializeMap espera un mapa.");
  const json = JSON.stringify(canonicalizeMap(map), null, options.pretty === false ? 0 : 2);
  return json;
}

function sanitizeGrid(grid, size, seed, branchId, warnings) {
  if (!Array.isArray(grid) || grid.length === 0) return null;
  let width = grid[0]?.length ?? 0;
  if (width < 1) return null;
  const next = Array.from({ length: size }, (_, y) => {
    const source = grid[y] ?? [];
    return Array.from({ length: size }, (_, x) => {
      const value = source[x];
      if (value === undefined) {
        warnings.push(warning("CHUNK_GRID_PADDED", "Grid de chunk incompleto; se rellenó con floor.", seed, branchId, { x, y }));
        return TILE_FLOOR;
      }
      const key = toTileKey(value);
      if (key === TILE_FLOOR && value !== undefined && !(TILE_TYPES[value] || ID_TO_TYPE[value])) {
        warnings.push(warning("UNKNOWN_TILE_TYPE", "Tipo de casilla desconocido; se usó floor.", seed, branchId, { value, x, y }));
      }
      return key;
    });
  });
  width = next[0].length;
  if (width !== size || next.length !== size) {
    warnings.push(warning("CHUNK_GRID_TRUNCATED", "Grid de chunk con dimensiones incorrectas; se ajustó.", seed, branchId, { size, width, height: next.length }));
  }
  return next;
}

function sanitizeFeatures(features) {
  if (!features || typeof features !== "object") return { stairs: [], chests: [], doors: [], covers: [], spawns: [] };
  const pick = (key) => (Array.isArray(features[key])
    ? features[key].map((point) => ({ x: finiteNumber(point?.x, 0), y: finiteNumber(point?.y, 0) })).filter((point) => point.x >= 0 && point.y >= 0)
    : []);
  return { stairs: pick("stairs"), chests: pick("chests"), doors: pick("doors"), covers: pick("covers"), spawns: pick("spawns") };
}

export function deserializeMap(raw, options = {}) {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      const seed = Number.isFinite(Number(options.seed ?? 1337)) ? Number(options.seed ?? 1337) >>> 0 : 1337;
      const branchId = String(options.branchId ?? "main");
      return { ok: false, map: null, warnings: [warning("MAP_JSON_INVALID", `JSON de mapa inválido: ${error.message}`, seed, branchId)] };
    }
  }
  const seed = Number.isFinite(Number(options.seed ?? data?.seed ?? 1337)) ? Number(options.seed ?? data?.seed ?? 1337) >>> 0 : 1337;
  const branchId = String(options.branchId ?? data?.branchId ?? "main");
  const warnings = [];
  let seq = 0;
  const warn = (code, message, meta = {}) => {
    seq += 1;
    warnings.push(warning(code, message, seed, branchId, { ...meta, seq }));
  };

  if (!data || typeof data !== "object") {
    warn("MAP_DATA_INVALID", "El mapa no es un objeto JSON válido.");
    return { ok: false, map: null, warnings };
  }

  const chunkSize = clampInt(data.chunkSize ?? DEFAULT_CHUNK_SIZE, 8, 64, DEFAULT_CHUNK_SIZE);
  const sourceChunks = Array.isArray(data.chunks) ? data.chunks : null;
  if (!sourceChunks) warn("MAP_CHUNKS_MISSING", "El mapa no contiene un arreglo de chunks.");

  let width = finiteNumber(data.width, 0);
  let height = finiteNumber(data.height, 0);
  if (width < 1 || height < 1) {
    let derivedWidth = 0;
    let derivedHeight = 0;
    for (const chunk of sourceChunks ?? []) {
      const size = clampInt(chunk?.size ?? chunkSize, 4, 128, chunkSize);
      derivedWidth = Math.max(derivedWidth, (chunk?.coords?.cx ?? 0) * size + size);
      derivedHeight = Math.max(derivedHeight, (chunk?.coords?.cy ?? 0) * size + size);
    }
    if (derivedWidth > 0 && derivedHeight > 0) {
      warn("DIMENSIONS_DERIVED", "Dimensiones ausentes; se derivaron de los chunks.", { width: derivedWidth, height: derivedHeight });
      width = derivedWidth;
      height = derivedHeight;
    } else {
      warn("DIMENSIONS_INVALID", "Dimensiones inválidas y sin chunks para derivarlas; se usó 16x16.");
      width = 16;
      height = 16;
    }
  }
  if (width % chunkSize !== 0 || height % chunkSize !== 0) {
    warn("CHUNK_ALIGNMENT", "El mapa no está alineado a múltiplos de chunkSize.", { width, height, chunkSize });
  }

  const chunks = [];
  for (const source of sourceChunks ?? []) {
    if (!source || typeof source !== "object") {
      warn("CHUNK_INVALID", "Chunk inválido; se omitió.");
      continue;
    }
    const size = clampInt(source.size ?? chunkSize, 4, 128, chunkSize);
    const coords = source.coords ?? {
      cx: Number(String(source.id ?? "").match(/chunk_(-?\d+)_(-?\d+)/)?.[1] ?? 0),
      cy: Number(String(source.id ?? "").match(/chunk_(-?\d+)_(-?\d+)/)?.[2] ?? 0),
    };
    const grid = sanitizeGrid(source.grid, size, seed, branchId, warnings);
    if (!grid) {
      warn("CHUNK_GRID_MISSING", "Chunk sin grid válido; se omitió.", { chunkId: source.id ?? null });
      continue;
    }
    chunks.push({
      ...source,
      id: String(source.id ?? `chunk_${coords.cx}_${coords.cy}`),
      coords: { cx: finiteNumber(coords.cx, 0), cy: finiteNumber(coords.cy, 0) },
      size,
      biome: typeof source.biome === "string" ? source.biome : "grassland",
      regionId: source.regionId ?? null,
      elevation: finiteNumber(source.elevation, 0.5),
      water: Boolean(source.water),
      river: Boolean(source.river),
      road: Boolean(source.road),
      settlementId: source.settlementId ?? null,
      faction: source.faction ?? null,
      grid,
      features: sanitizeFeatures(source.features),
    });
  }

  if (chunks.length === 0) {
    warn("MAP_NO_VALID_CHUNKS", "El mapa no contiene chunks válidos.");
    return { ok: false, map: null, warnings };
  }

  const map = {
    ...data,
    schemaVersion: finiteNumber(data.schemaVersion, 1),
    seed,
    branchId,
    chunkSize,
    width,
    height,
    cols: Math.ceil(width / chunkSize),
    rows: Math.ceil(height / chunkSize),
    regions: Array.isArray(data.regions) ? data.regions : [],
    rivers: Array.isArray(data.rivers) ? data.rivers : [],
    routes: Array.isArray(data.routes) ? data.routes : [],
    settlements: Array.isArray(data.settlements) ? data.settlements : [],
    chunks,
    warnings: [...warnings, ...(Array.isArray(data.warnings) ? data.warnings : [])],
    stats: data.stats ?? {},
  };
  map.warnings.sort((a, b) => String(a?.eventId ?? "").localeCompare(String(b?.eventId ?? "")));
  return { ok: true, map, warnings };
}

export function saveMap(map, storage, options = {}) {
  if (!storage || typeof storage.setItem !== "function") {
    return { ok: false, error: "storage.setItem no está disponible." };
  }
  const key = options.key ?? DEFAULT_MAP_KEY;
  try {
    const json = serializeMap(map, { pretty: options.pretty !== false });
    storage.setItem(key, json);
    return { ok: true, key, bytes: json.length };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export function loadMap(storage, options = {}) {
  const key = options.key ?? DEFAULT_MAP_KEY;
  if (!storage || typeof storage.getItem !== "function") {
    return { ok: false, map: null, warnings: [warning("STORAGE_UNAVAILABLE", "Storage sin getItem.", options.seed ?? 1337, options.branchId ?? "main")] };
  }
  let raw = null;
  try {
    raw = storage.getItem(key);
  } catch (error) {
    return { ok: false, map: null, warnings: [warning("STORAGE_READ_ERROR", error.message, options.seed ?? 1337, options.branchId ?? "main")] };
  }
  if (raw === null || raw === undefined) {
    return { ok: false, map: null, warnings: [warning("MAP_NOT_FOUND", `No hay mapa guardado en ${key}.`, options.seed ?? 1337, options.branchId ?? "main")] };
  }
  return deserializeMap(raw, options);
}

export function createFileSystemStorage({ readFile, writeFile }, directory, key = DEFAULT_MAP_KEY) {
  const filePath = `${directory}/${key}.json`;
  return {
    getItem() {
      try {
        return readFile(filePath, "utf8");
      } catch {
        return null;
      }
    },
    setItem(_key, value) {
      writeFile(filePath, value, "utf8");
      return true;
    },
  };
}

function buildFullGrid(map) {
  const chunkSize = clampInt(map.chunkSize ?? DEFAULT_CHUNK_SIZE, 4, 128, DEFAULT_CHUNK_SIZE);
  let width = finiteNumber(map.width, 0);
  let height = finiteNumber(map.height, 0);
  if (width < 1 || height < 1) {
    for (const chunk of map.chunks ?? []) {
      const size = clampInt(chunk.size ?? chunkSize, 4, 128, chunkSize);
      width = Math.max(width, (chunk.coords?.cx ?? 0) * size + size);
      height = Math.max(height, (chunk.coords?.cy ?? 0) * size + size);
    }
  }
  const grid = Array.from({ length: Math.max(1, height) }, () => Array(Math.max(1, width)).fill(TILE_FLOOR));
  for (const chunk of map.chunks ?? []) {
    const size = clampInt(chunk.size ?? chunkSize, 4, 128, chunkSize);
    const x0 = (chunk.coords?.cx ?? 0) * size;
    const y0 = (chunk.coords?.cy ?? 0) * size;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const gx = x0 + x;
        const gy = y0 + y;
        if (gx >= grid[0].length || gy >= grid.length) continue;
        const value = chunk.grid?.[y]?.[x] ?? chunk.tiles?.[y]?.[x];
        grid[gy][gx] = toTileKey(value);
      }
    }
  }
  return { grid, width: grid[0].length, height: grid.length };
}

function paletteRgba(palette) {
  const hexById = new Map();
  const hexToType = new Map();
  const idToType = ID_TO_TYPE;
  for (const [hex, def] of Object.entries(palette?.colors ?? {})) {
    let type = idToType[def?.id];
    if (!type && def?.id === "floor_street") type = "floor";
    if (!type) continue;
    hexToType.set(hex.toUpperCase(), type);
    hexById.set(def.id, hex.toUpperCase());
  }
  const fallback = palette?.defaultTile ?? { id: "floor_stone" };
  const fallbackHex = Object.entries(palette?.colors ?? {}).find(([, def]) => def?.id === fallback.id)?.[0]
    ?? Object.entries(palette?.colors ?? {})[0]?.[0]
    ?? "#C8C8C8";
  const parseHex = (hex) => {
    const value = hex.replace("#", "");
    return [
      parseInt(value.slice(0, 2), 16),
      parseInt(value.slice(2, 4), 16),
      parseInt(value.slice(4, 6), 16),
      255,
    ];
  };
  const fallbackRgba = parseHex(fallbackHex);
  return { hexToType, hexById, fallbackRgba };
}

export function mapToPng(map, options = {}) {
  if (!map || !Array.isArray(map.chunks)) throw new TypeError("mapToPng espera un mapa con chunks.");
  const palette = options.palette ?? defaultPalette;
  const warnings = [];
  let seq = 0;
  const warn = (code, message, meta = {}) => {
    seq += 1;
    warnings.push(warning(code, message, map.seed ?? 1337, map.branchId ?? "main", { ...meta, seq }));
  };
  const { grid, width, height } = buildFullGrid(map);
  const { hexToType, hexById, fallbackRgba } = paletteRgba(palette);
  const rgba = new Uint8Array(width * height * 4);
  const missingColors = new Set();

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const type = grid[y][x];
      const typeId = TILE_TYPES[type]?.id;
      const paletteId = type === "floor" || type === "floor2" ? "floor_street" : typeId;
      const hex = paletteId ? hexById.get(paletteId) : null;
      const rgb = hex ? parseHexSafe(hex) : null;
      if (!rgb) {
        missingColors.add(TILE_TYPES[type]?.id ?? type);
        rgba.fill(fallbackRgba, (y * width + x) * 4, (y * width + x) * 4 + 4);
        continue;
      }
      rgba[(y * width + x) * 4] = rgb[0];
      rgba[(y * width + x) * 4 + 1] = rgb[1];
      rgba[(y * width + x) * 4 + 2] = rgb[2];
      rgba[(y * width + x) * 4 + 3] = 255;
    }
  }
  if (missingColors.size > 0) {
    warn("PNG_COLOR_MISSING", `Casillas sin color en el PNG palette (${ [...missingColors].join(", ") }); se usó el color por defecto.`, { colors: [...missingColors] });
  }
  const png = encodePNG(rgba, width, height);
  return { png, width, height, warnings };
}

function parseHexSafe(hex) {
  const value = String(hex).replace("#", "");
  if (value.length !== 6) return null;
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return [r, g, b].every((channel) => Number.isFinite(channel)) ? [r, g, b] : null;
}

export async function mapFromPng(pngBytes, decodePng, options = {}) {
  if (typeof decodePng !== "function") {
    throw new TypeError("mapFromPng requiere una función decodePng(buffer) -> { width, height, rgba }.");
  }
  const input = typeof Buffer !== "undefined" && pngBytes instanceof Uint8Array && !Buffer.isBuffer(pngBytes)
    ? Buffer.from(pngBytes)
    : pngBytes;
  const decoded = await decodePng(input);
  if (!decoded || !Array.isArray(decoded.rgba) && !(decoded.rgba instanceof Uint8Array)) {
    throw new TypeError("decodePng debe devolver { width, height, rgba }.");
  }
  const width = Math.trunc(finiteNumber(decoded.width, 0));
  const height = Math.trunc(finiteNumber(decoded.height, 0));
  const warnings = [];
  let seq = 0;
  const warn = (code, message, meta = {}) => {
    seq += 1;
    warnings.push(warning(code, message, options.seed ?? 1337, options.branchId ?? "main", { ...meta, seq }));
  };
  if (width < 1 || height < 1) {
    warn("PNG_DIMENSIONS_INVALID", `Dimensiones PNG inválidas: ${width}x${height}.`);
    return { ok: false, map: null, warnings };
  }
  const palette = options.palette ?? defaultPalette;
  const { hexToType } = paletteRgba(palette);
  const grid = [];
  const unknown = new Set();
  for (let y = 0; y < height; y += 1) {
    const row = [];
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const r = decoded.rgba[idx] ?? 0;
      const g = decoded.rgba[idx + 1] ?? 0;
      const b = decoded.rgba[idx + 2] ?? 0;
      const a = decoded.rgba[idx + 3] ?? 255;
      const hex = `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0").toUpperCase()).join("")}`;
      const type = a < 128 ? TILE_FLOOR : hexToType.get(hex);
      if (type) row.push(type);
      else {
        unknown.add(hex);
        row.push(TILE_FLOOR);
      }
    }
    grid.push(row);
  }
  if (unknown.size > 0) {
    warn("PALETTE_COLOR_MISMATCH", `Colores PNG no reconocidos (${unknown.size} únicos); se usó floor.`, { colors: [...unknown].slice(0, 8), count: unknown.size });
  }
  const normalized = normalizeAzgaarMap(
    {
      source: "png",
      width,
      height,
      grid,
      seed: options.seed,
      branchId: options.branchId,
    },
    { seed: options.seed, branchId: options.branchId, chunkSize: options.chunkSize ?? 16, palette },
  );
  normalized.warnings = [...warnings, ...normalized.warnings];
  normalized.warnings.sort((a, b) => String(a.eventId).localeCompare(String(b.eventId)));
  normalized.stats.pngRoundTrip = true;
  return { ok: true, map: normalized, warnings: normalized.warnings };
}