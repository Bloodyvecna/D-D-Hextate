// Tester exterior de D-D Hextate.
// Importa directamente desde core/ (ESM puro, sin node:* ni mirrors en web/).
// Excluye el generador procedural interior/dungeon y los antiguos módulos
// de PNG duplicados: no se usan en esta ruta.
// La decodificación PNG de Node vive en core/engine/pngChunkCodec.js y
// core/maps/pngAddon.js (solo tests/backend); aquí se usa createImageBitmap.

import { generateAzgaarLikeMap, normalizeAzgaarMap } from "../core/maps/azgaarAdapter.js";
import {
  interpretMap,
  getLocalChunk,
  getChunkAtWorld,
  simulateDistantEconomy,
  tileFacts,
} from "../core/maps/mapInterpreter.js";
import {
  serializeMap,
  deserializeMap,
  saveMap,
  loadMap,
  mapToPng,
  mapFromPng,
} from "../core/maps/mapPersistence.js";
import { generateInteriorScrawlMap } from "../core/maps/interiorScrawlAdapter.js";
import { runWorldTick } from "../core/engine/worldTick.js";
import { createInitialState } from "../core/state/schema.js";
import { createRoller } from "../core/dice/roller.js";
import { resolveCheck } from "../core/dice/formulas.js";
import { resolveProbabilisticCheck } from "../core/rules/probability_resolvers.js";
import { evaluateZoneDetection } from "../core/rules/detection.js";
import { resolveStealthControl } from "../core/rules/stealth_control.js";
import {
  resolveDisgustForWitnesses,
  stabilizeSanity,
} from "../core/rules/sanity_disgust.js";
import {
  TILE_TYPES,
  TILE_FLOOR,
  tileColor,
  tileDef,
} from "../core/tile-system.js";

const SAVE_KEY = "dd-hextate:tester:map:v1";
const TILE_IDS = Object.keys(TILE_TYPES);

const ui = {
  map: null,
  interpreted: null,
  economyTable: null,
  economyLinks: {},
  activeChunk: { cx: 0, cy: 0 },
  game: null,
  roller: null,
  logs: [],
  warnings: [],
  lastWorldTick: null,
  lastMapEconomy: null,
  lastRules: null,
  lastStealth: null,
  seq: 0,
};

const $ = (id) => document.getElementById(id);

function createScenarioZone() {
  return {
    id: "sector_01",
    name: "Sector 01 · escenario fijo de reglas",
    adjacentZoneIds: ["sector_02"],
    grid: {
      width: 16,
      height: 16,
      obstacles: [],
      interactiveProps: [{ id: "prop_pole", type: "pole", x: 3, y: 1 }],
    },
    environmentVars: { noiseMultiplier: 1, perceptionModifier: 0 },
    enemies: [
      {
        id: "enemy_guard",
        name: "Guardia de puesto",
        archetype: "guard",
        position: { x: 2, y: 1, facing: "N" },
        stats: { armorClass: 12, nerveMod: 0, grappleMod: 0 },
        awareness: { level: "ignorante", meter: 0, hasLineOfSight: false, lastKnownPlayerPos: null },
        disgust: { meter: 0, threshold: 40, lastCheck: null },
      },
      {
        id: "enemy_captain",
        name: "Capitán",
        archetype: "captain",
        position: { x: 9, y: 9, facing: "W" },
        stats: { armorClass: 14, nerveMod: 1, grappleMod: 1 },
        awareness: { level: "ignorante", meter: 0, hasLineOfSight: false, lastKnownPlayerPos: null },
        disgust: { meter: 0, threshold: 40, lastCheck: null },
      },
    ],
  };
}

function createGame(seed, branchId) {
  return createInitialState({
    seed: Number.isFinite(Number(seed)) ? Number(seed) >>> 0 : 1337,
    branchId: String(branchId ?? "main").trim() || "main",
    player: {
      position: { x: 1, y: 1, zoneId: "sector_01" },
      sanity: 80,
      insanity: 20,
      stealthState: "hidden",
      extraDice: ["1d6"],
    },
    activeZone: createScenarioZone(),
  });
}

function setStatus(message, isError = false) {
  const status = $("status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("error", Boolean(isError));
}

function dedupeByEventId(items) {
  const seen = new Set();
  return (items ?? []).filter((entry) => {
    const id = entry?.eventId;
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function addLog(level, code, message, meta = {}) {
  ui.seq += 1;
  const entry = {
    eventId: `tester_${ui.game.meta.branchId}_${ui.game.meta.seed}_t${ui.game.meta.turn}_${ui.seq}_${code}`,
    level: level ?? "INFO",
    code,
    tick: ui.game.meta.turn,
    seed: ui.game.meta.seed,
    branchId: ui.game.meta.branchId,
    message,
    meta,
  };
  ui.logs.push(entry);
  if (ui.logs.length > 500) ui.logs.splice(0, ui.logs.length - 500);
  renderLogs();
  return entry;
}

function addCoreWarning(warning) {
  if (!warning) return null;
  ui.seq += 1;
  const entry = {
    eventId: warning.eventId ?? `tester_warn_${ui.game.meta.branchId}_${ui.game.meta.seed}_${ui.seq}_${warning.code ?? "WARN"}`,
    code: warning.code ?? "WARN",
    level: warning.level ?? "WARN",
    tick: Number.isFinite(Number(warning.tick)) ? Number(warning.tick) : ui.game.meta.turn,
    seed: Number.isFinite(Number(warning.seed)) ? Number(warning.seed) : ui.game.meta.seed,
    branchId: warning.branchId ?? ui.game.meta.branchId,
    message: warning.message ?? String(warning.code ?? "advertencia"),
    meta: warning.meta && typeof warning.meta === "object" ? warning.meta : warning,
  };
  ui.warnings.push(entry);
  renderWarnings();
  return entry;
}

function mergeWarnings(items) {
  const existing = new Map(ui.warnings.map((entry) => [entry.eventId, entry]));
  for (const entry of dedupeByEventId(items)) {
    if (entry?.eventId) existing.set(entry.eventId, entry);
  }
  ui.warnings = [...existing.values()];
  renderWarnings();
}

function parseDiceList(value) {
  return String(value ?? "")
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function resetGameState(seed, branchId) {
  ui.game = createGame(seed, branchId);
  ui.roller = createRoller(seed);
  ui.lastStealth = null;
  ui.lastRules = null;
  renderRulesTargets();
  renderRules();
}

function autoEconomyLinks(map, table) {
  const ids = new Set((table?.chunks ?? []).map((entry) => String(entry.chunkId)));
  const links = {};
  for (const chunk of map?.chunks ?? []) {
    const candidates = [chunk.id, chunk.settlementId, chunk.regionId, chunk.name, chunk.biome]
      .filter(Boolean)
      .map(String);
    const hit = candidates.find((candidate) => ids.has(candidate));
    if (hit) links[chunk.id] = hit;
  }
  return links;
}

function reinterpret() {
  if (!ui.map) return;
  const activeId = getLocalChunk(ui.interpreted, ui.activeChunk.cx, ui.activeChunk.cy)?.id ?? null;
  ui.interpreted = interpretMap(ui.map, {
    economyTable: ui.economyTable,
    economyLinks: ui.economyLinks,
    activeChunkId: activeId ?? undefined,
  });
  mergeWarnings([...(ui.map.warnings ?? []), ...(ui.interpreted.warnings ?? [])]);
}

function setMap(map, options = {}) {
  ui.map = map;
  ui.economyLinks = options.economyLinks ?? autoEconomyLinks(map, ui.economyTable);
  ui.activeChunk = options.activeChunk ?? { cx: 0, cy: 0 };
  if (options.replaceWarnings) ui.warnings = [];
  reinterpret();
  if (!getLocalChunk(ui.interpreted, ui.activeChunk.cx, ui.activeChunk.cy)) {
    ui.activeChunk = { cx: 0, cy: 0 };
    reinterpret();
  }
  renderAll();
}

function fullGridFromInterpreted(interpreted) {
  if (!interpreted) return [];
  let width = Number(interpreted.width) || 0;
  let height = Number(interpreted.height) || 0;
  if (width < 1 || height < 1) {
    for (const chunk of interpreted.chunks ?? []) {
      const size = chunk.size ?? interpreted.chunkSize ?? 16;
      width = Math.max(width, (chunk.coords?.cx ?? 0) * size + size);
      height = Math.max(height, (chunk.coords?.cy ?? 0) * size + size);
    }
  }
  const grid = Array.from({ length: Math.max(1, height) }, () => Array(Math.max(1, width)).fill(TILE_FLOOR));
  for (const chunk of interpreted.chunks ?? []) {
    const size = chunk.size ?? interpreted.chunkSize ?? 16;
    const offsetX = (chunk.coords?.cx ?? 0) * size;
    const offsetY = (chunk.coords?.cy ?? 0) * size;
    for (let y = 0; y < chunk.typeGrid.length; y += 1) {
      for (let x = 0; x < chunk.typeGrid[y].length; x += 1) {
        const gx = offsetX + x;
        const gy = offsetY + y;
        if (gx >= 0 && gy >= 0 && gx < width && gy < height) grid[gy][gx] = chunk.typeGrid[y][x];
      }
    }
  }
  return grid;
}

function drawTypeGrid(canvas, typeGrid) {
  if (!canvas) return;
  const rows = typeGrid?.length ?? 0;
  const cols = typeGrid?.[0]?.length ?? 0;
  if (!rows || !cols) {
    canvas.width = 1;
    canvas.height = 1;
    return;
  }
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(cols, rows);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const [r, g, b, a] = tileColor(typeGrid[y][x], x, y);
      const index = (y * cols + x) * 4;
      image.data[index] = r;
      image.data[index + 1] = g;
      image.data[index + 2] = b;
      image.data[index + 3] = a;
    }
  }
  ctx.putImageData(image, 0, 0);

  const showGrid = cols <= 32 && rows <= 32;
  if (showGrid) {
    ctx.strokeStyle = "rgba(0, 0, 0, 0.18)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= cols; x += 1) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, rows);
      ctx.stroke();
    }
    for (let y = 0; y <= rows; y += 1) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(cols, y + 0.5);
      ctx.stroke();
    }
  }
}

function drawPlaceholder(canvas) {
  if (!canvas) return;
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#090c11";
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = "#1c2432";
  for (let i = 0; i <= 64; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, 64);
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(64, i + 0.5);
    ctx.stroke();
  }
  ctx.fillStyle = "#5b6779";
  ctx.font = "10px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText("sin mapa", 32, 34);
}

function renderMeta() {
  const el = $("meta");
  if (!el) return;
  if (!ui.map) {
    el.textContent = "Sin mapa.";
    return;
  }
  const summary = {
    schemaVersion: ui.map.schemaVersion,
    seed: ui.map.seed,
    branchId: ui.map.branchId,
    dimensions: `${ui.map.width}x${ui.map.height}`,
    chunkSize: ui.map.chunkSize,
    chunks: ui.interpreted?.chunks?.length ?? ui.map.chunks?.length ?? 0,
    cols: ui.map.cols ?? Math.ceil(ui.map.width / ui.map.chunkSize),
    rows: ui.map.rows ?? Math.ceil(ui.map.height / ui.map.chunkSize),
    regions: ui.map.regions?.length ?? 0,
    rivers: ui.map.rivers?.length ?? 0,
    routes: ui.map.routes?.length ?? 0,
    settlements: ui.map.settlements?.length ?? 0,
    linkedChunks: ui.interpreted?.linkedChunkIds ?? [],
    stats: ui.interpreted?.stats ?? null,
    warnings: (ui.map.warnings ?? []).map((entry) => entry.code),
  };
  el.textContent = JSON.stringify(summary, null, 2);
}

function renderMap() {
  const canvas = $("mapCanvas");
  if (!canvas) return;
  if (!ui.interpreted) {
    drawPlaceholder(canvas);
    return;
  }
  drawTypeGrid(canvas, fullGridFromInterpreted(ui.interpreted));
}

function syncEconomySelect() {
  const select = $("economyLink");
  const chunk = getLocalChunk(ui.interpreted, ui.activeChunk.cx, ui.activeChunk.cy);
  if (!select || !chunk) return;
  if (document.activeElement === select) return;
  const value = ui.economyLinks[chunk.id] ?? "";
  if (select.value !== value) select.value = value;
}

function renderChunk() {
  const chunk = getLocalChunk(ui.interpreted, ui.activeChunk.cx, ui.activeChunk.cy);
  const factsEl = $("chunkFacts");
  const jsonEl = $("chunkJson");
  const gridEl = $("chunkGridJson");
  if (!chunk) {
    drawTypeGrid($("chunkCanvas"), Array.from({ length: 16 }, () => Array(16).fill(TILE_FLOOR)));
    if (factsEl) factsEl.textContent = "Chunk activo no encontrado.";
    if (jsonEl) jsonEl.textContent = "null";
    if (gridEl) gridEl.textContent = "null";
    return;
  }

  drawTypeGrid($("chunkCanvas"), chunk.typeGrid);
  syncEconomySelect();

  const globalX = Number($("tileX")?.value);
  const globalY = Number($("tileY")?.value);
  const size = chunk.size ?? 16;
  const localX = globalX - chunk.coords.cx * size;
  const localY = globalY - chunk.coords.cy * size;
  const inChunk = Number.isInteger(localX) && Number.isInteger(localY) && localX >= 0 && localY >= 0 && localX < size && localY < size;
  const facts = inChunk ? tileFacts(chunk, localX, localY) : null;
  const economy = chunk.economy ?? null;

  if (factsEl) {
    factsEl.textContent = JSON.stringify({
      chunk: {
        id: chunk.id,
        coords: chunk.coords,
        size: chunk.size,
        biome: chunk.biome,
        regionId: chunk.regionId,
        elevation: chunk.elevation,
        water: chunk.water,
        river: chunk.river,
        road: chunk.road,
        settlementId: chunk.settlementId,
        faction: chunk.faction,
      },
      features: {
        stairs: chunk.stairs,
        chests: chunk.chests,
        doors: chunk.doors,
        covers: chunk.covers,
        spawns: chunk.spawns,
      },
      selectedTile: inChunk
        ? { ...facts, globalX, globalY, localX, localY }
        : { globalX, globalY, inChunk: false },
      economyLinked: chunk.economyLinked,
      economyId: chunk.economyId ?? null,
      economy: economy
        ? {
            chunkId: economy.chunkId,
            distanceFromOrigin: economy.distanceFromOrigin,
            distanceFromActive: economy.distanceFromActive,
            commodities: economy.commodities,
          }
        : null,
      environment: inChunk ? chunk.environmentVars?.[localY]?.[localX] ?? null : null,
    }, null, 2);
  }

  if (jsonEl) {
    jsonEl.textContent = JSON.stringify({
      id: chunk.id,
      coords: chunk.coords,
      size: chunk.size,
      biome: chunk.biome,
      regionId: chunk.regionId,
      elevation: chunk.elevation,
      water: chunk.water,
      river: chunk.river,
      road: chunk.road,
      settlementId: chunk.settlementId,
      faction: chunk.faction,
      features: chunk.features,
      economyLinked: chunk.economyLinked,
      economyId: chunk.economyId ?? null,
      economy: chunk.economy,
      stairs: chunk.stairs,
      chests: chunk.chests,
      doors: chunk.doors,
      covers: chunk.covers,
      spawns: chunk.spawns,
    }, null, 2);
  }

  if (gridEl) gridEl.textContent = JSON.stringify(chunk.typeGrid, null, 2);
}

function renderEconomySelectOptions() {
  const select = $("economyLink");
  if (!select) return;
  const previous = select.value;
  select.replaceChildren();
  const auto = document.createElement("option");
  auto.value = "";
  auto.textContent = "auto (por id / asentamiento / región)";
  select.append(auto);
  for (const entry of ui.economyTable?.chunks ?? []) {
    const option = document.createElement("option");
    option.value = String(entry.chunkId ?? "");
    option.textContent = String(entry.chunkId ?? "");
    select.append(option);
  }
  if ([...select.options].some((entry) => entry.value === previous)) select.value = previous;
}

function renderEconomy() {
  const el = $("economyOut");
  if (!el) return;
  if (!ui.lastWorldTick && !ui.lastMapEconomy) {
    el.textContent = "Sin tick de economía.";
    return;
  }
  const world = ui.lastWorldTick
    ? {
        tick: ui.lastWorldTick.nextState?.meta?.tick ?? ui.lastWorldTick.events?.[0]?.tick ?? null,
        events: ui.lastWorldTick.events ?? [],
        economySnapshot: ui.lastWorldTick.economySnapshot ?? null,
        worldClock: ui.lastWorldTick.nextState?.worldClock ?? null,
      }
    : null;
  const mapSimulation = ui.lastMapEconomy
    ? {
        tick: ui.lastMapEconomy.tick,
        activeChunkId: ui.lastMapEconomy.activeChunkId,
        nearChunks: Object.keys(ui.lastMapEconomy.nearEconomy ?? {}),
        distantChunks: Object.keys(ui.lastMapEconomy.distantSummary ?? {}),
        events: ui.lastMapEconomy.events ?? [],
      }
    : null;
  el.textContent = JSON.stringify({ worldTick: world, mapSimulation }, null, 2);
}

function renderRulesTargets() {
  const select = $("stealthTarget");
  if (!select) return;
  const previous = select.value;
  const enemies = ui.game?.activeZone?.enemies ?? [];
  select.replaceChildren();
  for (const enemy of enemies) {
    if (enemy.alive === false || enemy.captured) continue;
    const option = document.createElement("option");
    option.value = enemy.id;
    option.textContent = `${enemy.id} (${enemy.name})`;
    select.append(option);
  }
  if ([...select.options].some((entry) => entry.value === previous)) select.value = previous;
}

function renderRules() {
  const el = $("rulesOut");
  if (!el) return;
  el.textContent = ui.lastRules ? JSON.stringify(ui.lastRules, null, 2) : "Sin acciones de reglas.";
}

function renderLogs() {
  const host = $("logs");
  if (!host) return;
  host.replaceChildren();
  if (ui.logs.length === 0) {
    const empty = document.createElement("p");
    empty.className = "log-empty";
    empty.textContent = "Sin logs.";
    host.append(empty);
    return;
  }
  for (const entry of ui.logs.slice(-200).reverse()) {
    const row = document.createElement("div");
    row.className = `log-entry ${entry.level === "ERROR" ? "log-err" : entry.level === "WARN" ? "log-warn" : ""}`;
    const head = document.createElement("div");
    head.className = "log-head";
    head.textContent = `[t${entry.tick}] ${entry.level} ${entry.code} · ${entry.eventId}`;
    const message = document.createElement("p");
    message.textContent = entry.message;
    const meta = document.createElement("div");
    meta.className = "log-meta";
    meta.textContent = entry.meta && Object.keys(entry.meta).length > 0 ? JSON.stringify(entry.meta) : "";
    row.append(head, message, meta);
    host.append(row);
  }
}

function renderWarnings() {
  const host = $("warnings");
  if (!host) return;
  host.replaceChildren();
  if (ui.warnings.length === 0) {
    const empty = document.createElement("p");
    empty.className = "log-empty";
    empty.textContent = "Sin advertencias estructuradas.";
    host.append(empty);
    return;
  }
  for (const entry of ui.warnings.slice(-200).reverse()) {
    const row = document.createElement("div");
    row.className = `log-entry ${entry.level === "ERROR" ? "log-err" : "log-warn"}`;
    const head = document.createElement("div");
    head.className = "log-head";
    head.textContent = `[t${entry.tick}] ${entry.level} ${entry.code} · ${entry.eventId}`;
    const message = document.createElement("p");
    message.textContent = entry.message;
    const meta = document.createElement("div");
    meta.className = "log-meta";
    meta.textContent = entry.meta && Object.keys(entry.meta).length > 0 ? JSON.stringify(entry.meta) : "";
    row.append(head, message, meta);
    host.append(row);
  }
}

function renderRaw() {
  const el = $("rawJson");
  if (!el) return;
  const payload = {
    map: ui.map
      ? {
          schemaVersion: ui.map.schemaVersion,
          seed: ui.map.seed,
          branchId: ui.map.branchId,
          dimensions: `${ui.map.width}x${ui.map.height}`,
          chunkSize: ui.map.chunkSize,
          chunks: ui.map.chunks?.length ?? 0,
          warnings: (ui.map.warnings ?? []).map((entry) => entry.code),
        }
      : null,
    interpreted: ui.interpreted
      ? {
          stats: ui.interpreted.stats,
          linkedChunkIds: ui.interpreted.linkedChunkIds,
          warnings: ui.interpreted.warnings.map((entry) => entry.code),
        }
      : null,
    warnings: ui.warnings,
    logs: ui.logs.slice(-100),
    lastWorldTick: ui.lastWorldTick
      ? {
          tick: ui.lastWorldTick.nextState?.meta?.tick ?? null,
          events: ui.lastWorldTick.events ?? [],
          economySnapshot: ui.lastWorldTick.economySnapshot ?? null,
        }
      : null,
    lastMapEconomy: ui.lastMapEconomy
      ? {
          tick: ui.lastMapEconomy.tick,
          nearChunkIds: Object.keys(ui.lastMapEconomy.nearEconomy ?? {}),
          distantChunkIds: Object.keys(ui.lastMapEconomy.distantSummary ?? {}),
          events: ui.lastMapEconomy.events ?? [],
        }
      : null,
    lastRules: ui.lastRules,
  };
  el.textContent = JSON.stringify(payload, null, 2);
}

function renderAll() {
  renderMeta();
  renderMap();
  renderChunk();
  renderEconomy();
  renderRulesTargets();
  renderRules();
  renderLogs();
  renderWarnings();
  renderRaw();
}

function generateMap(options = {}) {
  const seed = Number.isFinite(Number(options.seed)) ? Number(options.seed) >>> 0 : 1337;
  const branchId = String(options.branchId ?? "main").trim() || "main";
  const width = Math.max(16, Math.ceil((Number(options.width) || 64) / 16) * 16);
  const height = Math.max(16, Math.ceil((Number(options.height) || 64) / 16) * 16);
  const rivers = Math.max(0, Math.min(8, Number(options.rivers) || 0));
  const settlements = Math.max(0, Math.min(12, Number(options.settlements) || 0));

  const map = generateAzgaarLikeMap({
    seed,
    branchId,
    width,
    height,
    chunkSize: 16,
    rivers,
    settlements,
  });

  ui.economyLinks = autoEconomyLinks(map, ui.economyTable);
  ui.activeChunk = { cx: 0, cy: 0 };
  setMap(map, { replaceWarnings: true });
  resetGameState(map.seed, map.branchId);
  addLog("INFO", "MAP_GENERATED", "Mapa exterior Azgaar generado.", {
    width: map.width,
    height: map.height,
    chunks: map.chunks.length,
    warnings: map.warnings?.length ?? 0,
  });
  setStatus("Mapa exterior generado y cargado en el tester.");
  return map;
}

function generateInterior() {
  const archetype = $("interiorArchetype")?.value ?? "everyday_interior";
  const width = Number($("interiorWidth")?.value) || 64;
  const height = Number($("interiorHeight")?.value) || 64;
  const anchorChunk = $("interiorAnchorChunk")?.value?.trim() || "chunk_0_0";
  const ax = Number($("interiorAnchorX")?.value) || 0;
  const ay = Number($("interiorAnchorY")?.value) || 0;
  const seed = Number($("seed")?.value) || 1337;
  const branchId = $("branchId")?.value?.trim() || "main";
  const map = generateInteriorScrawlMap({
    seed,
    branchId,
    archetype,
    width,
    height,
    chunkSize: 16,
    overworldAnchor: { overworldChunkId: anchorChunk, x: ax, y: ay },
  });
  ui.economyLinks = {};
  ui.activeChunk = { cx: 0, cy: 0 };
  setMap(map, { replaceWarnings: true });
  resetGameState(map.seed, map.branchId);
  addLog("INFO", "INTERIOR_GENERATED", "Interior procedural generado.", {
    archetype: map.archetype,
    width: map.width,
    height: map.height,
    chunks: map.chunks.length,
    portals: map.portals.length,
  });
  setStatus(`Interior ${archetype} generado (${map.width}x${map.height}).`);
  return map;
}

function loadLocalMap() {
  try {
    if (typeof localStorage === "undefined") return { ok: false, missing: true, error: "localStorage no está disponible." };
    if (localStorage.getItem(SAVE_KEY) === null) return { ok: false, missing: true };
    return loadMap(localStorage, { key: SAVE_KEY });
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function saveLocalMap() {
  if (!ui.map) {
    addCoreWarning({ code: "NO_MAP", message: "No hay mapa para guardar." });
    setStatus("No hay mapa para guardar.", true);
    return;
  }
  try {
    const result = saveMap(ui.map, localStorage, { key: SAVE_KEY });
    if (result.ok) {
      addLog("INFO", "MAP_SAVED", "Mapa guardado en localStorage.", { key: SAVE_KEY, bytes: result.bytes });
      setStatus("Mapa guardado en localStorage.");
    } else {
      addCoreWarning({ code: "SAVE_FAILED", message: result.error ?? "No se pudo guardar.", tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
      setStatus(`No se pudo guardar: ${result.error}`, true);
    }
  } catch (error) {
    addCoreWarning({ code: "SAVE_THREW", message: error.message, tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
    setStatus(`No se pudo guardar: ${error.message}`, true);
  }
}

function loadLocalMapIntoUi() {
  const result = loadLocalMap();
  if (!result.ok) {
    if (result.missing) {
      setStatus("No hay guardado local en esta clave.", true);
      return false;
    }
    addCoreWarning({ code: "LOAD_FAILED", message: result.error ?? "No se pudo cargar.", tick: 0, seed: ui.map?.seed ?? 0, branchId: ui.map?.branchId ?? "main" });
    setStatus(`No se pudo cargar: ${result.error ?? "error desconocido"}`, true);
    return false;
  }
  ui.economyLinks = autoEconomyLinks(result.map, ui.economyTable);
  ui.activeChunk = { cx: 0, cy: 0 };
  setMap(result.map, { replaceWarnings: true });
  resetGameState(result.map.seed, result.map.branchId);
  addLog("INFO", "MAP_LOADED", "Mapa cargado desde localStorage.", { key: SAVE_KEY, chunks: result.map.chunks?.length ?? 0 });
  setStatus("Mapa cargado desde localStorage.");
  return true;
}

async function loadEconomyTable() {
  try {
    const response = await fetch("../data/economy_chunks.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    ui.economyTable = await response.json();
    addLog("INFO", "ECONOMY_LOADED", "Tabla económica cargada desde data/economy_chunks.json.", {
      chunks: ui.economyTable?.chunks?.length ?? 0,
    });
  } catch (error) {
    ui.economyTable = { schemaVersion: 1, chunks: [] };
    addCoreWarning({
      code: "ECONOMY_LOAD_FAILED",
      message: `No se pudo cargar data/economy_chunks.json: ${error.message}`,
      tick: 0,
      seed: ui.game?.meta.seed ?? 1337,
      branchId: ui.game?.meta.branchId ?? "main",
      url: "../data/economy_chunks.json",
    });
  }
  renderEconomySelectOptions();
}

function populateTileTypes() {
  const select = $("tileType");
  if (!select) return;
  select.replaceChildren();
  for (const id of TILE_IDS) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = `${id} (${tileDef(id)?.id ?? id})`;
    select.append(option);
  }
  select.value = TILE_FLOOR;
}

function jumpToChunk() {
  if (!ui.interpreted) {
    addCoreWarning({ code: "NO_MAP", message: "No hay mapa activo.", tick: 0, seed: 0, branchId: "main" });
    return;
  }
  const cx = Number($("chunkX")?.value);
  const cy = Number($("chunkY")?.value);
  if (!Number.isInteger(cx) || !Number.isInteger(cy)) {
    addCoreWarning({ code: "CHUNK_COORD_INVALID", message: "Coordenadas de chunk inválidas.", tick: 0, seed: ui.map?.seed ?? 0, branchId: ui.map?.branchId ?? "main" });
    return;
  }
  const chunk = getLocalChunk(ui.interpreted, cx, cy);
  if (!chunk) {
    addCoreWarning({ code: "CHUNK_NOT_FOUND", message: `El chunk (${cx},${cy}) no existe en este mapa.`, tick: 0, seed: ui.map?.seed ?? 0, branchId: ui.map?.branchId ?? "main" });
    return;
  }
  ui.activeChunk = { cx, cy };
  reinterpret();
  renderAll();
  addLog("INFO", "CHUNK_SELECTED", `Chunk activo (${cx},${cy}).`, { chunkId: chunk.id });
  setStatus(`Chunk activo: ${chunk.id}.`);
}

function setTileAt(x, y, type) {
  if (!ui.map || !ui.interpreted) {
    addCoreWarning({ code: "NO_MAP", message: "No hay mapa activo.", tick: 0, seed: 0, branchId: "main" });
    return false;
  }
  if (!TILE_TYPES[type]) {
    addCoreWarning({ code: "TILE_TYPE_INVALID", message: `Tipo de tile desconocido: ${type}.`, tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
    return false;
  }
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    addCoreWarning({ code: "TILE_COORD_INVALID", message: `Coordenadas de tile inválidas: (${x},${y}).`, tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
    return false;
  }
  const chunk = getChunkAtWorld(ui.interpreted, x, y);
  if (!chunk) {
    addCoreWarning({ code: "TILE_OUT_OF_BOUNDS", message: `Tile (${x},${y}) fuera del mapa.`, tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
    return false;
  }
  const size = chunk.size ?? 16;
  const localX = x - chunk.coords.cx * size;
  const localY = y - chunk.coords.cy * size;
  if (localX < 0 || localY < 0 || localX >= size || localY >= size) {
    addCoreWarning({ code: "TILE_OUT_OF_CHUNK", message: `Tile (${x},${y}) no pertenece al chunk activo.`, tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
    return false;
  }
  const source = ui.map.chunks.find((entry) => entry.id === chunk.id);
  if (
    !source
    || !Array.isArray(source.grid)
    || !Array.isArray(source.grid[localY])
    || source.grid[localY][localX] === undefined
  ) {
    addCoreWarning({ code: "CHUNK_GRID_MISSING", message: `El chunk ${chunk.id} no tiene un grid accesible.`, tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
    return false;
  }
  const previous = source.grid[localY][localX];
  source.grid[localY][localX] = type;
  ui.activeChunk = { cx: chunk.coords.cx, cy: chunk.coords.cy };
  reinterpret();
  renderAll();
  addLog("INFO", "TILE_EDITED", `Tile (${x},${y}) cambiado de ${previous} a ${type} en ${chunk.id}.`, {
    chunkId: chunk.id,
    localX,
    localY,
    previous,
    next: type,
  });
  setStatus(`Tile (${x},${y}) -> ${type}.`);
  return true;
}

function applyTileFromForm() {
  const x = Number($("tileX")?.value);
  const y = Number($("tileY")?.value);
  const type = $("tileType")?.value;
  setTileAt(x, y, type);
}

function applyEconomyLink() {
  const chunk = getLocalChunk(ui.interpreted, ui.activeChunk.cx, ui.activeChunk.cy);
  if (!chunk) {
    addCoreWarning({ code: "NO_ACTIVE_CHUNK", message: "No hay chunk activo.", tick: 0, seed: ui.map?.seed ?? 0, branchId: ui.map?.branchId ?? "main" });
    return;
  }
  const value = $("economyLink")?.value ?? "";
  if (value) ui.economyLinks[chunk.id] = value;
  else delete ui.economyLinks[chunk.id];
  reinterpret();
  renderAll();
  addLog("INFO", "ECONOMY_LINK_UPDATED", `Enlace económico del chunk ${chunk.id}: ${value || "auto"}.`, {
    chunkId: chunk.id,
    economyId: value || null,
  });
  setStatus(value ? `Enlace económico: ${value}.` : "Enlace económico: auto.");
}

function buildProbabilisticInputs() {
  const player = ui.game?.player ?? {};
  const enemies = ui.game?.activeZone?.enemies ?? [];
  return {
    seed: ui.game?.meta?.seed ?? 1337,
    branchId: ui.game?.meta?.branchId ?? "main",
    kind: $("rollKind")?.value ?? "stealth",
    actorState: player.stealthState === "hidden" ? "oculto" : "alerta",
    weather: ui.game?.worldClock?.weather ?? "clear",
    noiseLevel: Number($("noiseLevel")?.value) || 0,
    alertLevel: player.insanity >= 90 ? 4 : player.insanity >= 75 ? 3 : player.insanity >= 50 ? 2 : 0,
    lightLevel: "penumbra",
    coverFactor: "sin_cobertura",
    sanity: player.sanity,
    insanity: player.insanity,
    witnessCount: enemies.filter((enemy) => enemy.alive !== false && !enemy.captured).length,
    distance: 1,
    witnessRadius: Number($("witnessRadius")?.value) || 8,
    brutality: Number($("brutality")?.value) || 75,
    chainCount: Number($("chainCount")?.value) || 1,
    restrained: false,
    usedProp: false,
  };
}

function runRoll() {
  if (!ui.game) return;
  const result = resolveCheck(ui.roller, {
    abilityScore: Number($("ability")?.value) || 10,
    proficiencyBonus: Number($("prof")?.value) || 0,
    proficient: true,
    flatBonus: 0,
    dc: Number($("dc")?.value) || 12,
    extraDice: parseDiceList($("extraDice")?.value),
  });
  ui.lastRules = { action: "resolve_check", result };
  addLog(result.success ? "INFO" : "WARN", result.success ? "CHECK_SUCCESS" : "CHECK_FAILURE", `Comprobación ${result.checkTotal} vs CD ${result.dc}.`, {
    d20: result.d20,
    extraDice: result.extraDiceResult,
    margin: result.margin,
  });
  renderAll();
  setStatus(result.success ? "Check superado." : "Check fallido.");
}

function runProbabilisticRoll() {
  if (!ui.game) return;
  const result = resolveProbabilisticCheck(buildProbabilisticInputs());
  ui.lastRules = { action: "resolve_probabilistic_check", kind: $("rollKind")?.value, result };
  addLog(result.success ? "INFO" : "WARN", result.success ? "PROBABILITY_SUCCESS" : "PROBABILITY_FAILURE", `Roll ${result.kind}: probabilidad ${result.probability}, d20 ${result.d20}, success=${result.success}.`, {
    probabilityRoll: result.probabilityRoll,
    extraDie: result.extraDie,
    criticalSuccess: result.criticalSuccess,
    criticalFailure: result.criticalFailure,
    allowed: result.resolution?.allowed ?? null,
    edgeCase: result.resolution?.edgeCase ?? null,
  });
  renderAll();
  setStatus(result.success ? "Roll probabilístico exitoso." : "Roll probabilístico fallido.");
}

function runDetection() {
  if (!ui.game) return;
  const noiseLevel = Number($("noiseLevel")?.value) || 0;
  const result = evaluateZoneDetection(ui.game, { noiseLevel });
  ui.game = result.nextState;
  ui.lastRules = {
    action: "evaluate_zone_detection",
    noiseLevel,
    alertTriggered: result.alertTriggered,
    detectionResults: result.detectionResults,
    initiativeOrder: result.initiativeOrder,
  };
  for (const entry of result.detectionResults) {
    addLog(entry.levelChanged ? "WARN" : "INFO", entry.levelChanged ? "AWARENESS_CHANGED" : "AWARENESS_KEPT", `${entry.enemyId}: ${entry.previousLevel} (${entry.previousMeter}) -> ${entry.newLevel} (${entry.newMeter}).`, {
      distance: entry.distance,
      hasLineOfSight: entry.hasLineOfSight,
    });
  }
  if (result.alertTriggered) {
    addLog("WARN", "ALERT_TRIGGERED", "La detección activó alerta en el sector.", {});
  }
  renderRulesTargets();
  renderAll();
  setStatus(result.alertTriggered ? "Detección: alerta activada." : "Detección evaluada.");
}

function runStealth() {
  if (!ui.game) return;
  const result = resolveStealthControl(ui.game, ui.roller, {
    mode: $("stealthMode")?.value ?? "execution",
    targetEnemyId: $("stealthTarget")?.value || null,
    chainCount: Number($("chainCount")?.value) || 1,
    brutality: Number($("brutality")?.value) || 75,
    witnessRadius: Number($("witnessRadius")?.value) || 8,
    baseDc: 14,
  });
  ui.lastStealth = result;
  if (result.nextState) ui.game = result.nextState;
  ui.lastRules = {
    action: "resolve_stealth_control",
    mode: $("stealthMode")?.value,
    targetEnemyId: $("stealthTarget")?.value || null,
    success: result.success,
    reason: result.reason,
    check: result.check,
    noiseLevel: result.noiseLevel,
    brutalDisgustOptions: result.brutalDisgustOptions,
    insanityRequirement: result.insanityRequirement ?? null,
  };
  addLog(result.success ? "INFO" : "WARN", result.success ? "STEALTH_SUCCESS" : "STEALTH_FAILURE", `Sigilo [${result.mode}] -> ${result.reason}.`, {
    targetEnemyId: result.targetEnemyId ?? null,
    check: result.check
      ? {
          d20: result.check.d20?.chosen ?? null,
          total: result.check.checkTotal ?? null,
          dc: result.check.dc ?? null,
          success: result.check.success ?? null,
        }
      : null,
    noiseLevel: result.noiseLevel,
  });
  if (result.insanityRequirement) {
    addLog("WARN", "INSANITY_BLOCKED", "No se permitió la ejecución por insuficiencia de insanidad.", {
      insanity: result.insanityRequirement.insanity,
      allowed: result.insanityRequirement.allowed,
      effectiveChain: result.insanityRequirement.effectiveChain,
    });
  }
  renderRulesTargets();
  renderAll();
  setStatus(result.success ? "Sigilo resuelto con éxito." : "Sigilo fallido o no permitido.");
}

function runDisgust() {
  if (!ui.game) return;
  const options = ui.lastStealth?.brutalDisgustOptions ?? {
    sourcePos: ui.game.player.position,
    brutality: Number($("brutality")?.value) || 75,
    chainCount: Number($("chainCount")?.value) || 1,
    witnessRadius: Number($("witnessRadius")?.value) || 8,
    baseDc: 14,
  };
  const result = resolveDisgustForWitnesses(ui.game, ui.roller, options);
  ui.game = result.nextState;
  ui.lastRules = {
    action: "resolve_disgust_for_witnesses",
    options,
    access: result.access,
    disgustChecks: result.disgustChecks,
    triggeredVomiting: result.triggeredVomiting,
    triggeredTerror: result.triggeredTerror,
    events: result.events,
    mentalDelta: result.mentalDelta,
  };
  addLog("INFO", "DISGUST_RESOLVED", `Asco: ${result.disgustChecks.length} testigos, vómito=${result.triggeredVomiting.length}, terror=${result.triggeredTerror.length}.`, {
    sanityDelta: result.mentalDelta.sanityDelta,
    insanityDelta: result.mentalDelta.insanityDelta,
  });
  for (const check of result.disgustChecks) {
    addLog(check.outcome === "resiste" ? "INFO" : "WARN", `DISGUST_${check.outcome.toUpperCase()}`, `${check.enemyId}: d20 ${check.d20}+${check.nerveMod} vs CD ${check.dc} -> ${check.outcome} (disgusto ${check.previousDisgust}->${check.newDisgust}).`, {
      passed: check.passed,
      distance: check.distance,
    });
  }
  for (const event of result.events) {
    addLog(event.type === "disgust_witness_skipped" ? "INFO" : "WARN", event.type.toUpperCase(), event.type, {
      witnessId: event.witnessId ?? null,
      reason: event.reason ?? null,
      outcome: event.outcome ?? null,
    });
  }
  renderRulesTargets();
  renderAll();
  setStatus("Asco/insanidad resuelto.");
}

function runStabilize() {
  if (!ui.game) return;
  const result = stabilizeSanity(ui.game, { sanityGain: 3, insanityDecay: 2 });
  ui.game = result.nextState;
  ui.lastRules = { action: "stabilize_sanity", sanity: result.sanity, insanity: result.insanity };
  addLog("INFO", "SANITY_STABILIZED", `Sanidad estabilizada a ${result.sanity}, insanidad a ${result.insanity}.`, {});
  renderAll();
  setStatus("Sanidad estabilizada.");
}

function runWorldTickAction() {
  if (!ui.map) {
    addCoreWarning({ code: "NO_MAP", message: "No hay mapa activo para el tick.", tick: 0, seed: 0, branchId: "main" });
    return;
  }
  if (!ui.economyTable || (ui.economyTable.chunks ?? []).length === 0) {
    addCoreWarning({ code: "ECONOMY_TABLE_MISSING", message: "La tabla económica está vacía o no se cargó.", tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
    return;
  }
  const activeChunk = getLocalChunk(ui.interpreted, ui.activeChunk.cx, ui.activeChunk.cy);
  const activeEconomyId = ui.economyLinks[activeChunk?.id] ?? "campamento";
  const tick = (ui.game?.meta?.turn ?? 0) + 1;
  const base = createInitialState({
    seed: ui.map.seed,
    branchId: ui.map.branchId,
    activeZone: {
      id: activeEconomyId,
      name: "Zona activa económica",
      grid: { width: 16, height: 16, obstacles: [], interactiveProps: [] },
      enemies: [],
    },
    worldClock: ui.game?.worldClock,
    distantRegions: ui.game?.distantRegions,
  });
  const result = runWorldTick(base, {
    economyTable: ui.economyTable,
    tick,
    cullingRadius: 1,
    maxDistantBatches: 2,
  });
  ui.lastWorldTick = result;
  const near = Object.entries(result.economySnapshot ?? {})
    .filter(([, entry]) => (entry?.distanceFromActive ?? 99) <= 1)
    .map(([id]) => id);
  const distant = Object.keys(result.economySnapshot ?? {}).filter((id) => !near.includes(id));
  addLog("INFO", "WORLD_TICK", `Tick off-screen ${tick}: ${Object.keys(result.economySnapshot ?? {}).length} chunks económicos, ${near.length} cercanos, ${result.events.length} eventos.`, {
    tick,
    cullingRadius: 1,
    near,
    distant,
    eventTypes: result.events.map((entry) => entry.type),
  });
  renderAll();
  setStatus(`Tick off-screen ${tick} ejecutado (${near.length} cerca / ${distant.length} lejos).`);
}

function runMapEconomySimulation() {
  if (!ui.interpreted) {
    addCoreWarning({ code: "NO_MAP", message: "No hay mapa activo para simular economía.", tick: 0, seed: 0, branchId: "main" });
    return;
  }
  const activeChunk = getLocalChunk(ui.interpreted, ui.activeChunk.cx, ui.activeChunk.cy);
  const tick = (ui.game?.meta?.turn ?? 0) + 1;
  const result = simulateDistantEconomy(ui.interpreted, {
    tick,
    cullingRadius: 1,
    activeChunkId: activeChunk?.id ?? undefined,
    seed: ui.map.seed,
    branchId: ui.map.branchId,
  });
  ui.lastMapEconomy = result;
  addLog("INFO", "MAP_ECHO_SIMULATION", `Simulación del mapa: ${Object.keys(result.nearEconomy ?? {}).length} cerca(s), ${Object.keys(result.distantSummary ?? {}).length} fuera de vista.`, {
    tick,
    activeChunkId: result.activeChunkId,
  });
  renderAll();
  setStatus(`Simulación del mapa: ${Object.keys(result.nearEconomy ?? {}).length} cerca(s).`);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function exportPng() {
  if (!ui.map) {
    addCoreWarning({ code: "NO_MAP", message: "No hay mapa para exportar a PNG.", tick: 0, seed: 0, branchId: "main" });
    return;
  }
  try {
    const { png, warnings: pngWarnings } = mapToPng(ui.map);
    for (const warning of pngWarnings) addCoreWarning(warning);
    downloadBlob(new Blob([png], { type: "image/png" }), `dd-hextate-${ui.map.branchId}-${ui.map.seed}.png`);
    addLog("INFO", "PNG_EXPORTED", "PNG exportado desde el mapa canónico.", { bytes: png.length, warnings: pngWarnings.length });
    setStatus(`PNG exportado (${png.length} bytes).`);
  } catch (error) {
    addCoreWarning({ code: "PNG_EXPORT_ERROR", message: error.message, tick: 0, seed: ui.map.seed, branchId: ui.map.branchId });
    setStatus(`Error al exportar PNG: ${error.message}`, true);
  }
}

function fallbackCopy(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

async function copyJson() {
  if (!ui.map) {
    addCoreWarning({ code: "NO_MAP", message: "No hay mapa para copiar JSON.", tick: 0, seed: 0, branchId: "main" });
    return;
  }
  const json = serializeMap(ui.map);
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(json);
    else fallbackCopy(json);
    addLog("INFO", "JSON_COPIED", "JSON canónico copiado al portapapeles.", { bytes: json.length });
    setStatus("JSON canónico copiado.");
  } catch (error) {
    fallbackCopy(json);
    addLog("INFO", "JSON_COPIED_FALLBACK", "JSON copiado con fallback de portapapeles.", { bytes: json.length, error: error.message });
    setStatus("JSON copiado (fallback).");
  }
}

async function decodePngBytes(bytes) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width, height, rgba: data };
  } finally {
    bitmap.close?.();
  }
}

async function importJsonFile(file) {
  setStatus("LEYENDO JSON…");
  try {
    const text = await file.text();
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (error) {
      addCoreWarning({ code: "JSON_INVALID", message: `JSON inválido: ${error.message}`, tick: 0, seed: 0, branchId: "main", file: file.name });
      setStatus("JSON inválido.", true);
      return;
    }
    let result;
    if (raw && typeof raw === "object" && Array.isArray(raw.chunks)) {
      result = deserializeMap(text, { seed: raw.seed, branchId: raw.branchId });
    } else {
      const normalized = normalizeAzgaarMap(raw, { seed: raw?.seed, branchId: raw?.branchId, chunkSize: 16 });
      result = { ok: true, map: normalized, warnings: normalized.warnings ?? [] };
    }
    if (!result.ok) {
      for (const warning of result.warnings ?? []) addCoreWarning(warning);
      setStatus(`No se pudo importar: ${result.warnings?.[0]?.message ?? "mapa inválido"}`, true);
      return;
    }
    ui.economyLinks = autoEconomyLinks(result.map, ui.economyTable);
    ui.activeChunk = { cx: 0, cy: 0 };
    setMap(result.map, { replaceWarnings: true });
    resetGameState(result.map.seed, result.map.branchId);
    addLog("INFO", "MAP_IMPORTED", "Mapa importado desde JSON.", {
      file: file.name,
      chunks: result.map.chunks?.length ?? 0,
      warnings: result.warnings?.length ?? 0,
    });
    setStatus("JSON importado.");
  } catch (error) {
    addCoreWarning({ code: "IMPORT_JSON_ERROR", message: error.message, tick: 0, seed: 0, branchId: "main", file: file.name });
    setStatus(`Error al importar JSON: ${error.message}`, true);
  }
}

async function importPngFile(file) {
  setStatus("LEYENDO PNG…");
  try {
    const buffer = await file.arrayBuffer();
    const pngBytes = new Uint8Array(buffer);
    const result = await mapFromPng(pngBytes, decodePngBytes, {
      seed: Number($("seed")?.value) || 1337,
      branchId: $("branchId")?.value.trim() || "main",
      chunkSize: 16,
    });
    if (!result.ok) {
      for (const warning of result.warnings ?? []) addCoreWarning(warning);
      setStatus(`No se pudo importar el PNG: ${result.warnings?.[0]?.message ?? "mapa inválido"}`, true);
      return;
    }
    ui.economyLinks = autoEconomyLinks(result.map, ui.economyTable);
    ui.activeChunk = { cx: 0, cy: 0 };
    setMap(result.map, { replaceWarnings: true });
    resetGameState(result.map.seed, result.map.branchId);
    addLog("INFO", "PNG_IMPORTED", "Mapa importado desde PNG.", {
      file: file.name,
      bytes: pngBytes.length,
      warnings: result.warnings?.length ?? 0,
    });
    setStatus("PNG importado.");
  } catch (error) {
    addCoreWarning({ code: "PNG_IMPORT_ERROR", message: error.message, tick: 0, seed: 0, branchId: "main", file: file.name });
    setStatus(`Error al importar PNG: ${error.message}`, true);
  }
}

function bindEvents() {
  $("btnGenerateInterior")?.addEventListener("click", generateInterior);
  $("btnGenerate")?.addEventListener("click", () => {
    generateMap({
      seed: $("seed")?.value,
      branchId: $("branchId")?.value,
      width: $("width")?.value,
      height: $("height")?.value,
      rivers: $("rivers")?.value,
      settlements: $("settlements")?.value,
    });
  });

  $("btnSaveLocal")?.addEventListener("click", saveLocalMap);
  $("btnLoadLocal")?.addEventListener("click", loadLocalMapIntoUi);
  $("btnExportPng")?.addEventListener("click", exportPng);
  $("btnCopyJson")?.addEventListener("click", copyJson);

  $("jsonFile")?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (file) await importJsonFile(file);
    event.target.value = "";
  });

  $("pngFile")?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (file) await importPngFile(file);
    event.target.value = "";
  });

  $("btnJumpChunk")?.addEventListener("click", jumpToChunk);
  $("btnApplyTile")?.addEventListener("click", applyTileFromForm);
  $("btnClearTile")?.addEventListener("click", () => {
    $("tileType").value = TILE_FLOOR;
    applyTileFromForm();
  });
  $("btnApplyEconomy")?.addEventListener("click", applyEconomyLink);
  $("economyLink")?.addEventListener("change", applyEconomyLink);

  $("btnWorldTick")?.addEventListener("click", runWorldTickAction);
  $("btnSimulateEconomy")?.addEventListener("click", runMapEconomySimulation);

  $("btnRoll")?.addEventListener("click", runRoll);
  $("btnProbRoll")?.addEventListener("click", runProbabilisticRoll);
  $("btnDetection")?.addEventListener("click", runDetection);
  $("btnStealth")?.addEventListener("click", runStealth);
  $("btnDisgust")?.addEventListener("click", runDisgust);
  $("btnStabilize")?.addEventListener("click", runStabilize);

  $("btnClearLogs")?.addEventListener("click", () => {
    ui.logs = [];
    renderLogs();
    addLog("INFO", "LOGS_CLEARED", "Logs limpiados.", {});
  });
}

async function init() {
  populateTileTypes();
  ui.game = createGame(1337, "main");
  ui.roller = createRoller(1337);
  bindEvents();
  renderRulesTargets();
  await loadEconomyTable();

  const loaded = loadLocalMap();
  if (loaded.ok) {
    ui.economyLinks = autoEconomyLinks(loaded.map, ui.economyTable);
    ui.activeChunk = { cx: 0, cy: 0 };
    setMap(loaded.map, { replaceWarnings: true });
    resetGameState(loaded.map.seed, loaded.map.branchId);
    addLog("INFO", "MAP_LOADED", "Mapa cargado desde localStorage.", { key: SAVE_KEY });
    setStatus("Mapa cargado desde localStorage.");
  } else {
    generateMap({
      seed: $("seed")?.value ?? 1337,
      branchId: $("branchId")?.value ?? "main",
      width: $("width")?.value ?? 64,
      height: $("height")?.value ?? 64,
      rivers: $("rivers")?.value ?? 3,
      settlements: $("settlements")?.value ?? 6,
    });
  }
  renderAll();
}

init().catch((error) => {
  setStatus(`Error inicial: ${error.message}`, true);
  addCoreWarning({ code: "INIT_ERROR", message: error.message, tick: 0, seed: 1337, branchId: "main" });
});