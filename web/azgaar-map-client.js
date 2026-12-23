// Consumidor navegador del adaptador Azgaar -> chunks de D-D Hextate.
// Espejo del pipeline de core/: generación/importación, interpretación 16x16,
// persistencia en localStorage y exportación/importación PNG. Sin node:*.

import { generateAzgaarLikeMap, normalizeAzgaarMap } from "../core/maps/azgaarAdapter.js";
import { interpretMap, getVisibleChunks, simulateDistantEconomy } from "../core/maps/mapInterpreter.js";
import {
  serializeMap,
  deserializeMap,
  loadMap,
  mapToPng,
  mapFromPng,
  saveMap,
  DEFAULT_MAP_KEY,
} from "../core/maps/mapPersistence.js";

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
}

export function createBrowserStorage() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Modo privado/restringido: se usa almacenamiento en memoria.
  }
  return memoryStorage();
}

export async function loadEconomyTable(url = "../data/economy_chunks.json") {
  try {
    const response = await fetch(url);
    if (response.ok) return await response.json();
  } catch {
    // Se mantiene la tabla por defecto sin chunks.
  }
  return { schemaVersion: 1, chunks: [] };
}

export function createAzgaarMapClient(options = {}) {
  const storage = options.storage ?? createBrowserStorage();
  const economyTable = options.economyTable ?? { schemaVersion: 1, chunks: [] };
  const key = options.key ?? DEFAULT_MAP_KEY;
  let economyLinks = options.economyLinks ?? null;
  let current = options.map ?? null;
  let interpreted = current
    ? interpretMap(current, { economyTable, economyLinks })
    : null;

  function rebuild(map) {
    current = map;
    interpreted = map ? interpretMap(map, { economyTable, economyLinks }) : null;
    return interpreted;
  }

  function persist(map) {
    if (!map) return { ok: false, error: "No hay mapa para guardar." };
    return saveMap(map, storage, { key });
  }

  return {
    get map() {
      return current;
    },
    get interpreted() {
      return interpreted;
    },

    generate(params = {}) {
      const map = generateAzgaarLikeMap({
        seed: 1337,
        branchId: "main",
        width: 64,
        height: 64,
        chunkSize: 16,
        rivers: 3,
        settlements: 5,
        ...params,
      });
      const interp = rebuild(map);
      const saved = persist(map);
      return { map, interpreted: interp, saved };
    },

    importAzgaar(raw, params = {}) {
      const map = normalizeAzgaarMap(raw, {
        seed: raw?.seed,
        branchId: raw?.branchId,
        chunkSize: params.chunkSize ?? 16,
        ...(params.options ?? {}),
      });
      const interp = rebuild(map);
      const saved = persist(map);
      return { map, interpreted: interp, saved, warnings: map.warnings };
    },

    importSerialized(raw, params = {}) {
      const result = deserializeMap(raw, params);
      if (!result.ok) return result;
      const interp = rebuild(result.map);
      const saved = persist(result.map);
      return { map: result.map, interpreted: interp, saved, warnings: result.warnings };
    },

    importAny(raw, params = {}) {
      if (raw && typeof raw === "object" && Array.isArray(raw.chunks)) {
        return this.importSerialized(raw, params);
      }
      return this.importAzgaar(raw, params);
    },

    save() {
      return persist(current);
    },

    load() {
      const result = loadMap(storage, { key });
      if (result.ok) rebuild(result.map);
      return result;
    },

    setEconomyLinks(links) {
      economyLinks = links ?? null;
      if (current) rebuild(current);
      return interpreted;
    },

    visible(options = {}) {
      return interpreted ? getVisibleChunks(interpreted, options) : [];
    },

    simulate(options = {}) {
      return interpreted ? simulateDistantEconomy(interpreted, options) : null;
    },

    toPNG(options = {}) {
      if (!current) return Promise.reject(new Error("No hay mapa para exportar."));
      return Promise.resolve(mapToPng(current, { palette: options.palette }));
    },

    async fromPNG(png, decodePng, options = {}) {
      const result = await mapFromPng(png, decodePng, {
        ...options,
        seed: options.seed ?? current?.seed,
        branchId: options.branchId ?? current?.branchId,
      });
      if (result.ok) {
        rebuild(result.map);
        persist(result.map);
      }
      return result;
    },

    async downloadPNG(filename = "dd-hextate-map.png", options = {}) {
      const { png } = await this.toPNG(options);
      const blob = new Blob([png], { type: "image/png" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
      return { filename, bytes: png.length };
    },

    serialize() {
      return current ? serializeMap(current) : null;
    },
  };
}

export { serializeMap, deserializeMap, loadMap, saveMap, mapToPng, mapFromPng, normalizeAzgaarMap, generateAzgaarLikeMap };