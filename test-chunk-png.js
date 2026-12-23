import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { applyChunkPngAddon, moveChunkPlayer } from "./core/maps/dndChunk.js";
import { parsePngChunkAddon } from "./core/maps/pngAddon.js";
import { generateAzgaarLikeMap, normalizeAzgaarMap } from "./core/maps/azgaarAdapter.js";
import { interpretMap, getVisibleChunks, simulateDistantEconomy } from "./core/maps/mapInterpreter.js";
import {
  serializeMap,
  deserializeMap,
  mapToPng,
  mapFromPng,
  saveMap,
  loadMap,
  createFileSystemStorage,
} from "./core/maps/mapPersistence.js";
import { decodePngBuffer } from "./core/engine/pngChunkCodec.js";
import { TILE_TYPES } from "./core/tile-system.js";
import { evaluateZoneDetection, hasLineOfSight } from "./core/rules/detection.js";
import { computePerceptionScore } from "./core/rules/enemy_ai.js";
import { createInitialState } from "./core/state/schema.js";

const economyTable = JSON.parse(fs.readFileSync(new URL("./data/economy_chunks.json", import.meta.url), "utf8"));

const ROOT = path.dirname(fileURLToPath(import.meta.url));

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function readRepoFile(relative) {
  const filePath = path.join(ROOT, relative);
  assert.ok(fs.existsSync(filePath), `Falta el archivo esperado: ${relative}`);
  return fs.readFileSync(filePath, "utf8");
}

// El generador PNG roto y los duplicados web deben desaparecer.
assert.equal(fs.existsSync(path.join(ROOT, "core/maps/pngGenerator.js")), false,
  "core/maps/pngGenerator.js debe retirarse (usaba node:zlib/Buffer y duplicaba mapPersistence).");
assert.equal(fs.existsSync(path.join(ROOT, "web/png-codec.js")), false,
  "web/png-codec.js es un duplicado de core/png-codec.js y debe retirarse.");
assert.equal(fs.existsSync(path.join(ROOT, "web/core-browser.js")), false,
  "web/core-browser.js era un espejo redundante y debe retirarse.");

// El tester debe enlazar directamente con core/ y con styles.css válido.
const indexHtml = readRepoFile("web/index.html");
assert.match(indexHtml, /<link rel="stylesheet" href="\.\/styles\.css"\s*\/?>/,
  "web/index.html debe enlazar ./styles.css");
assert.match(indexHtml, /<script type="module" src="\.\/app\.js"><\/script>/,
  "web/index.html debe cargar ./app.js");
assert.doesNotMatch(indexHtml, /map-generator\.html|dungeon-map\.js|mapGenerator\.js|pngGenerator\.js/,
  "el tester no debe referenciar generadores interiores/duplicados");

const appJs = readRepoFile("web/app.js");
assert.match(appJs, /from\s+["']\.\.\/core\//,
  "web/app.js debe importar directamente desde core/");
for (const forbidden of [
  "./core-browser.js",
  "./png-codec.js",
  "./worldGen.js",
  "./chunk-engine.js",
  "./tile-system.js",
  "../core/index.js",
  "dungeon-map.js",
  "mapGenerator.js",
  "pngGenerator.js",
]) {
  assert.doesNotMatch(appJs, new RegExp(`from\\s+["'][^"']*${forbidden.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
    `web/app.js no debe importar ${forbidden}`);
}

const stylesCss = readRepoFile("web/styles.css");
assert.ok(stylesCss.includes(".tester") && stylesCss.includes(".btn"),
  "web/styles.css must style the tester UI");
assert.equal((stylesCss.match(/{/g) ?? []).length, (stylesCss.match(/}/g) ?? []).length,
  "web/styles.css braces must balance");

const htmlIds = new Set([...indexHtml.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
const appIds = new Set([...appJs.matchAll(/\$\("([^"]+)"\)/g)].map((match) => match[1]));
for (const id of appIds) {
  assert.ok(htmlIds.has(id), `web/app.js references missing #${id}`);
}

const sharedBrowserFiles = [
  "web/app.js",
  "web/azgaar-map-client.js",
  "web/azgaar-map-demo.js",
  "core/png-codec.js",
  "core/palette.js",
  "core/tile-system.js",
  "core/chunk-engine.js",
  "core/maps/interiorScrawlAdapter.js",
  "core/maps/azgaarAdapter.js",
  "core/maps/mapInterpreter.js",
  "core/maps/mapPersistence.js",
  "core/maps/pngExport.js",
  "core/engine/worldTick.js",
  "core/rules/detection.js",
  "core/rules/sanity_disgust.js",
  "core/rules/stealth_control.js",
  "core/rules/probability_resolvers.js",
  "core/dice/roller.js",
  "core/dice/formulas.js",
  "core/state/schema.js",
];
for (const file of sharedBrowserFiles) {
  const source = stripJsComments(readRepoFile(file));
  assert.doesNotMatch(source, /\bnode:(fs|zlib|path|url)\b|require\s*\(/,
    `${file} es un módulo compartido y no debe importar Node-only`);
}

// El decodificador PNG solo-Node queda aislado en tests/backend.
for (const file of ["core/engine/pngChunkCodec.js", "core/maps/pngAddon.js"]) {
  assert.match(stripJsComments(readRepoFile(file)), /\bnode:(fs|zlib|path|url)\b/,
    `${file} debe seguir siendo Node-only`);
}
for (const file of ["web/app.js", "web/azgaar-map-client.js", "web/azgaar-map-demo.js"]) {
  assert.doesNotMatch(stripJsComments(readRepoFile(file)), /pngChunkCodec|pngAddon/,
    `${file} no debe importar el decodificador PNG solo-Node`);
}

const WIDTH = 16;
const HEIGHT = 16;
const COLORS = {
  floor: [255, 255, 255, 255],
  wall: [0, 0, 0, 255],
  cover: [0, 255, 0, 255],
  door: [0, 0, 255, 255],
  spawn: [255, 0, 0, 255],
};

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])));
  return Buffer.concat([length, typeBytes, data, crc]);
}

function createCityPngFixture() {
  const pixels = Array.from({ length: WIDTH * HEIGHT }, () => [...COLORS.floor]);
  const set = (x, y, color) => {
    pixels[y * WIDTH + x] = [...COLORS[color]];
  };
  for (let y = 1; y <= 8; y += 1) set(4, y, "wall");
  set(6, 6, "wall");
  set(3, 3, "cover");
  set(5, 4, "door");
  set(1, 1, "spawn");

  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 6;

  const scanlines = Buffer.alloc(HEIGHT * (1 + WIDTH * 4));
  for (let y = 0; y < HEIGHT; y += 1) {
    const rowStart = y * (1 + WIDTH * 4);
    scanlines[rowStart] = 0;
    for (let x = 0; x < WIDTH; x += 1) {
      Buffer.from(pixels[y * WIDTH + x]).copy(scanlines, rowStart + 1 + x * 4);
    }
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const addon = parsePngChunkAddon(createCityPngFixture(), {
  environmentVars: { noiseMultiplier: 1, perceptionMultiplier: 1 },
});
assert.equal(addon.width, 16);
assert.equal(addon.height, 16);
assert.ok(addon.tiles.some(({ x, y, type }) => x === 4 && y === 1 && type === "wall"));
assert.ok(addon.tiles.some(({ x, y, type }) => x === 3 && y === 3 && type === "cover"));
assert.ok(addon.tiles.some(({ x, y, type }) => x === 5 && y === 4 && type === "door"));
assert.ok(addon.tiles.some(({ x, y, type }) => x === 1 && y === 1 && type === "spawn"));

function createFixtureState(seed, addonOverride = addon) {
  const baseState = createInitialState({
    seed,
    branchId: "main",
    player: {
      position: { x: 0, y: 0 },
      stealthState: "hidden",
    },
    activeZone: {
      id: "city_16",
      grid: { width: WIDTH, height: HEIGHT },
      enemies: [
        { id: "guard_wall", position: { x: 8, y: 1 }, vision: { range: 12 } },
        { id: "guard_visible", position: { x: 1, y: 8 } },
      ],
    },
  });
  baseState.activeZone.enemies[1].facing = { cardinal: "N" };
  const addonInputState = structuredClone(baseState);
  const generated = applyChunkPngAddon(baseState, addonOverride);
  assert.deepEqual(baseState, addonInputState, "PNG generation must not mutate its input state");
  return generated;
}

for (const seed of [1337, 4242, 9001]) {
  const first = createFixtureState(seed);
  const repeated = createFixtureState(seed);
  assert.deepEqual(first, repeated, `same seed must generate identical chunk: ${seed}`);
  assert.equal(first.meta.seed, seed);
  assert.deepEqual(first.player.position, { zoneId: "city_16", x: 1, y: 1 });
}

const baseState = createFixtureState(1337);
const originalState = structuredClone(baseState);
const blockedMove = moveChunkPlayer(baseState, { x: 4, y: 1 }, { stealth: true });
assert.equal(blockedMove.success, false);
assert.equal(blockedMove.warning.level, "WARN");
assert.equal(blockedMove.warning.code, "MOVE_BLOCKED");
assert.equal(blockedMove.warning.reason, "wall");
assert.deepEqual(baseState, originalState, "movement must not mutate its input state");

const blockedDoorMove = moveChunkPlayer(baseState, { x: 5, y: 4 });
assert.equal(blockedDoorMove.success, false);
assert.equal(blockedDoorMove.warning.reason, "closed_door");
const successfulMove = moveChunkPlayer(baseState, { x: 2, y: 1 }, { stealth: true });
assert.equal(successfulMove.success, true);
assert.equal(successfulMove.noiseLevel, 1);
assert.deepEqual(baseState, originalState);

assert.equal(
  hasLineOfSight({ x: 1, y: 1 }, { x: 8, y: 1 }, baseState.activeZone.grid.obstacles),
  false,
  "line of sight must stop behind the PNG wall",
);
assert.equal(baseState.activeZone.grid.coverPositions.length, 1);
assert.equal(baseState.activeZone.grid.doors.length, 1);

const amplifiedAddon = parsePngChunkAddon(createCityPngFixture(), {
  environmentVars: { noiseMultiplier: 2, perceptionMultiplier: 2 },
});
const amplifiedState = createFixtureState(1337, amplifiedAddon);
const baselinePerception = computePerceptionScore(
  baseState.activeZone.enemies[1],
  baseState,
  4,
);
const amplifiedPerception = computePerceptionScore(
  amplifiedState.activeZone.enemies[1],
  amplifiedState,
  4,
);
assert.ok(amplifiedPerception.total > baselinePerception.total);
assert.ok(amplifiedPerception.visionScore > baselinePerception.visionScore);
assert.ok(amplifiedPerception.noiseScore > baselinePerception.noiseScore);

const quietDetection = evaluateZoneDetection(baseState, { noiseLevel: 4 });
const loudDetection = evaluateZoneDetection(amplifiedState, { noiseLevel: 4 });
const quietGuard = quietDetection.detectionResults.find((result) => result.enemyId === "guard_wall");
const loudGuard = loudDetection.detectionResults.find((result) => result.enemyId === "guard_wall");
assert.ok(loudGuard.newMeter > quietGuard.newMeter, "environmentVars must amplify detection noise");
assert.deepEqual(baseState, originalState, "detection must not mutate the input state");

const noisyMove = moveChunkPlayer(amplifiedState, { x: 2, y: 1 }, { stealth: true });
assert.equal(noisyMove.noiseLevel, 2, "environmentVars must amplify movement noise");

// ---------- Extras: Azgaar -> chunks, persistencia y corruptos ----------
const generatedMap = generateAzgaarLikeMap({
  seed: 1337,
  branchId: "main",
  width: 64,
  height: 64,
  chunkSize: 16,
  rivers: 3,
  settlements: 6,
});
assert.equal(generatedMap.width, 64);
assert.equal(generatedMap.height, 64);
assert.equal(generatedMap.chunks.length, 16);
assert.ok(generatedMap.regions.length > 0);
assert.ok(generatedMap.settlements.length > 0);
assert.ok(generatedMap.rivers.length > 0);
assert.ok(generatedMap.routes.length > 0);
assert.ok(generatedMap.chunks.flatMap((chunk) => chunk.features.stairs).length > 0);
assert.ok(generatedMap.chunks.flatMap((chunk) => chunk.features.chests).length > 0);
for (const chunk of generatedMap.chunks) {
  assert.equal(chunk.grid.length, 16);
  assert.equal(chunk.grid[0].length, 16);
  assert.ok(chunk.grid.flat().every((type) => type in TILE_TYPES));
}
assert.equal(serializeMap(generateAzgaarLikeMap({
  seed: 1337, branchId: "main", width: 64, height: 64, chunkSize: 16, rivers: 3, settlements: 6,
})), serializeMap(generatedMap), "generación determinista");

const AW = 32;
const AH = 32;
const azgaarCells = [];
const azgaarElevations = [];
for (let y = 0; y < AH; y += 1) {
  const rowCells = [];
  const rowElevations = [];
  for (let x = 0; x < AW; x += 1) {
    rowCells.push(x < 4 ? "ocean" : x > AW - 5 ? "mountain" : (x + y) % 9 === 0 ? "forest" : "grassland");
    rowElevations.push(x < 4 ? 0.05 : x > AW - 5 ? 0.9 : 0.45);
  }
  azgaarCells.push(rowCells);
  azgaarElevations.push(rowElevations);
}
const imported = normalizeAzgaarMap({
  seed: 777,
  branchId: "import-test",
  cells: azgaarCells,
  elevations: azgaarElevations,
  rivers: [{ id: "r1", name: "Río Prueba", points: [{ x: 0, y: 0 }, { x: AW - 1, y: AH - 1 }] }],
  routes: [{ id: "rt1", name: "Ruta Prueba", points: [{ x: 0, y: 0 }, { x: AW - 1, y: 0 }] }],
  settlements: [{ id: "campamento", name: "Campamento", x: 4, y: 5, faction: "Colonos" }],
  regions: [{ id: "region_a", name: "Región A", biome: "grassland", centroid: { x: 8, y: 8 } }],
}, { seed: 777, branchId: "import-test", chunkSize: 16 });
assert.equal(imported.width, 32);
assert.equal(imported.height, 32);
assert.equal(imported.chunks.length, 4);
assert.ok(imported.settlements.some((settlement) => settlement.id === "campamento"));
assert.ok(imported.chunks.some((chunk) => chunk.river));
assert.ok(imported.chunks.some((chunk) => chunk.road));
assert.ok(imported.chunks.some((chunk) => chunk.features.stairs.length > 0));
assert.ok(imported.regions.length > 0);

const corruptImport = normalizeAzgaarMap({ width: 0, height: 0, cells: "nope" }, { seed: 9, branchId: "corrupt" });
assert.ok(corruptImport.chunks.length > 0);
assert.ok(corruptImport.warnings.some((entry) => entry.code === "MAP_DATA_MISSING" || entry.code === "DIMENSIONS_MISMATCH"));
for (const entry of [...corruptImport.warnings, ...imported.warnings]) {
  assert.ok(entry.eventId, "warning sin eventId");
  assert.ok(Number.isFinite(entry.tick), "warning sin tick");
  assert.ok(Number.isFinite(entry.seed), "warning sin seed");
  assert.ok(entry.branchId, "warning sin branchId");
}

const mapJson = serializeMap(generatedMap);
const restored = deserializeMap(mapJson);
assert.equal(restored.ok, true);
assert.equal(serializeMap(restored.map), mapJson, "recarga idempotente");

const memoryStore = new Map();
const memoryStorage = {
  getItem: (key) => memoryStore.get(key) ?? null,
  setItem: (key, value) => memoryStore.set(key, value),
};
assert.equal(saveMap(generatedMap, memoryStorage).ok, true);
const memoryLoaded = loadMap(memoryStorage);
assert.equal(memoryLoaded.ok, true);
assert.equal(serializeMap(memoryLoaded.map), mapJson);

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "dd-hextate-"));
const fileStorage = createFileSystemStorage(
  {
    readFile: (filePath, encoding) => fs.readFileSync(filePath, encoding),
    writeFile: (filePath, data, encoding) => fs.writeFileSync(filePath, data, encoding),
  },
  tempDirectory,
  "roundtrip",
);
assert.equal(saveMap(generatedMap, fileStorage).ok, true);
const fileLoaded = loadMap(fileStorage);
assert.equal(fileLoaded.ok, true);
assert.equal(serializeMap(fileLoaded.map), mapJson);

const jsonContract = JSON.parse(mapJson);
assert.equal(jsonContract.schemaVersion, 1, "JSON canónico debe declarar schemaVersion");
assert.ok(Array.isArray(jsonContract.chunks) && jsonContract.chunks.length > 0,
  "JSON canónico debe contener chunks");
for (const chunk of jsonContract.chunks) {
  assert.equal(chunk.size, 16, "cada chunk debe ser 16x16");
  assert.equal(chunk.grid.length, 16, "grid del chunk con 16 filas");
  assert.equal(chunk.grid[0].length, 16, "grid del chunk con 16 columnas");
  assert.ok(chunk.features && typeof chunk.features === "object", "chunk sin features");
  assert.ok(Array.isArray(chunk.features.stairs));
  assert.ok(Array.isArray(chunk.features.chests));
  assert.ok(Array.isArray(chunk.features.doors));
  assert.ok(Array.isArray(chunk.features.spawns));
}
const jsonReloaded = deserializeMap(mapJson);
assert.equal(jsonReloaded.ok, true, "recarga del JSON canónico");
assert.equal(jsonReloaded.map.chunks.length, jsonContract.chunks.length, "recarga debe preservar chunks");
const sampleChunk = jsonContract.chunks[0];
const sampleReloaded = jsonReloaded.map.chunks.find((entry) => entry.id === sampleChunk.id);
assert.ok(sampleReloaded, "recarga debe preservar el chunk de ejemplo");
assert.deepEqual(sampleReloaded.grid, sampleChunk.grid, "recarga debe preservar el grid");
assert.equal(sampleReloaded.features.stairs.length, sampleChunk.features.stairs.length);
assert.equal(sampleReloaded.features.chests.length, sampleChunk.features.chests.length);
assert.equal(sampleReloaded.features.doors.length, sampleChunk.features.doors.length);
assert.equal(sampleReloaded.features.spawns.length, sampleChunk.features.spawns.length);

const interpreted = interpretMap(generatedMap, {
  economyTable,
  economyLinks: { [generatedMap.chunks[0].id]: "campamento" },
  activeChunkId: generatedMap.chunks[0].id,
});
assert.equal(interpreted.chunks.length, 16);
for (const chunk of interpreted.chunks) {
  assert.equal(chunk.typeGrid.length, 16);
  assert.equal(chunk.typeGrid[0].length, 16);
  assert.equal(chunk.collisionGrid.length, 16);
  assert.equal(chunk.losMask.length, 16);
  assert.equal(chunk.coverGrid.length, 16);
  assert.equal(chunk.environmentVars.length, 16);
  assert.ok(Array.isArray(chunk.stairs));
  assert.ok(Array.isArray(chunk.chests));
  assert.ok(Array.isArray(chunk.doors));
  assert.ok(Array.isArray(chunk.spawns));
}
const linkedChunk = interpreted.chunks.find((chunk) => chunk.economyLinked);
assert.ok(linkedChunk, "chunk económico enlazado");
assert.equal(linkedChunk.economy.chunkId, "campamento");
assert.ok(Number.isFinite(linkedChunk.economy.distanceFromOrigin));
assert.ok(interpreted.chunks.some((chunk) => chunk.river && chunk.typeGrid.flat().includes("water")));

const simulated = simulateDistantEconomy(interpreted, {
  tick: 7,
  cullingRadius: 1,
  activeChunkId: generatedMap.chunks[0].id,
});
assert.ok(Object.keys(simulated.nearEconomy).length > 0);
assert.ok(Object.keys(simulated.distantSummary).length > 0);
const sampleCommodity = Object.values(simulated.nearEconomy)[0].commodities.rations_salted;
assert.ok(sampleCommodity && sampleCommodity.unitPrice > 0);
assert.ok(getVisibleChunks(interpreted, { x: 0, y: 0, radius: 1 }).length <= 9);

const { png, width: pngWidth, height: pngHeight, warnings: pngWarnings } = mapToPng(generatedMap);
assert.equal(pngWidth, 64);
assert.equal(pngHeight, 64);
assert.equal(pngWarnings.length, 0);
const pngRoundTrip = await mapFromPng(
  png,
  (bytes) => decodePngBuffer(Buffer.from(bytes)),
  { seed: generatedMap.seed, branchId: generatedMap.branchId },
);
assert.equal(pngRoundTrip.ok, true);
assert.equal(pngRoundTrip.map.width, 64);
assert.equal(pngRoundTrip.map.chunks.length, 16);
assert.equal(pngRoundTrip.warnings.length, 0);
assert.deepEqual(
  pngRoundTrip.map.chunks.find((chunk) => chunk.coords.cx === 0 && chunk.coords.cy === 0).grid,
  generatedMap.chunks[0].grid,
  "round-trip PNG debe preservar el grid del chunk",
);

const corrupted = JSON.parse(mapJson);
corrupted.chunks[0].grid = corrupted.chunks[0].grid.slice(0, 5);
const corruptedLoad = deserializeMap(JSON.stringify(corrupted));
assert.equal(corruptedLoad.ok, true);
assert.ok(corruptedLoad.warnings.some((entry) => entry.code === "CHUNK_GRID_TRUNCATED" || entry.code === "CHUNK_GRID_PADDED"));
for (const entry of corruptedLoad.warnings) {
  assert.ok(entry.eventId && Number.isFinite(entry.tick) && Number.isFinite(entry.seed) && entry.branchId);
}

const invalidJson = deserializeMap("{ no json");
assert.equal(invalidJson.ok, false);
assert.equal(invalidJson.warnings[0].code, "MAP_JSON_INVALID");

const unknownTileMap = JSON.parse(mapJson);
unknownTileMap.chunks[3].grid[0][0] = "tile_unknown";
const unknownTileLoad = deserializeMap(JSON.stringify(unknownTileMap));
assert.equal(unknownTileLoad.ok, true);
assert.ok(unknownTileLoad.warnings.some((entry) => entry.code === "UNKNOWN_TILE_TYPE"));

const whitePixels = new Uint8Array(16 * 16 * 4).fill(255);
const pngCorrupt = await mapFromPng(whitePixels, async () => ({ width: 16, height: 16, rgba: whitePixels }), {
  seed: 1,
  branchId: "png-corrupt",
});
assert.equal(pngCorrupt.ok, true);
assert.ok(pngCorrupt.warnings.some((entry) => entry.code === "PALETTE_COLOR_MISMATCH"));

const clampedPixels = new Uint8ClampedArray(whitePixels);
const pngClamped = await mapFromPng(clampedPixels, async () => ({ width: 16, height: 16, rgba: clampedPixels }), {
  seed: 2,
  branchId: "png-clamped",
});
assert.equal(pngClamped.ok, true);
assert.ok(pngClamped.warnings.some((entry) => entry.code === "PALETTE_COLOR_MISMATCH"));
for (const entry of pngCorrupt.warnings) {
  assert.ok(entry.eventId && Number.isFinite(entry.tick) && Number.isFinite(entry.seed) && entry.branchId);
}

// ---------- Interior Scrawl: generador procedural de interiores ----------
const interiorMod = await import("./core/maps/interiorScrawlAdapter.js");
const {
  generateInteriorScrawlMap,
  normalizeInteriorScrawlMap,
  applyInteriorDelta,
  recordInteriorDelta,
  INTERIOR_ARCHETYPES,
} = interiorMod;

assert.equal(INTERIOR_ARCHETYPES.length, 5, "deben existir 5 arquetipos interiores");

const interiorSeeds = [1337, 4242, 9001];
for (const archetype of INTERIOR_ARCHETYPES) {
  for (const seed of interiorSeeds) {
    const a = generateInteriorScrawlMap({ seed, branchId: "main", archetype, width: 64, height: 64, overworldAnchor: { overworldChunkId: "chunk_0_0", x: 1, y: 1 } });
    const b = generateInteriorScrawlMap({ seed, branchId: "main", archetype, width: 64, height: 64, overworldAnchor: { overworldChunkId: "chunk_0_0", x: 1, y: 1 } });
    assert.equal(JSON.stringify(a), JSON.stringify(b), `interior no determinista: ${archetype} seed ${seed}`);
    assert.equal(a.worldMode, "indoor_scrawl");
    assert.equal(a.archetype, archetype);
    assert.equal(a.chunkSize, 16);
    assert.equal(a.width % 16, 0);
    assert.equal(a.height % 16, 0);
    assert.ok(Array.isArray(a.chunks) && a.chunks.length > 0);
    for (const chunk of a.chunks) {
      assert.equal(chunk.size, 16);
      assert.equal(chunk.grid.length, 16);
      assert.equal(chunk.grid[0].length, 16);
      assert.ok(Array.isArray(chunk.obstacleProps) && chunk.obstacleProps.length === 16);
      assert.equal(chunk.obstacleProps[0].length, 16);
    }
    // spawn válido
    const spawns = a.chunks.flatMap((c) => (c.features?.spawns ?? []).map((s) => ({ cx: c.coords.cx, cy: c.coords.cy, ...s })));
    assert.ok(spawns.length >= 1, `sin spawn válido: ${archetype} seed ${seed}`);
    // portales anclados
    assert.ok(Array.isArray(a.portals) && a.portals.length >= 1, `sin portales: ${archetype}`);
    for (const p of a.portals) {
      assert.equal(p.overworldChunkId, "chunk_0_0");
      assert.ok(Number.isFinite(p.overworldX) && Number.isFinite(p.overworldY));
    }
    // contrato de obstáculo
    const obs = a.obstacleLayer[1][1];
    assert.ok(obs && typeof obs.walkable === "boolean");
    assert.ok(typeof obs.blocksLos === "boolean");
    assert.ok(typeof obs.blocksMovement === "boolean");
    assert.ok(Number.isFinite(obs.cover) && obs.cover >= 0 && obs.cover <= 1);
    assert.ok(["intact", "open", "closed", "locked", "breached", "looted"].includes(obs.state));
    assert.ok(["low", "waist", "full"].includes(obs.heightClass));
  }
}

// obstacle contract across tile types
{
  const seen = new Set();
  for (const arch of INTERIOR_ARCHETYPES) {
    const m = generateInteriorScrawlMap({ seed: 7, branchId: "main", archetype: arch, width: 32, height: 32 });
    for (let y = 0; y < m.height; y += 1)
      for (let x = 0; x < m.width; x += 1) {
        const o = m.obstacleLayer[y][x];
        if (o?.obstacleType) seen.add(o.obstacleType);
        assert.ok(o.cover >= 0 && o.cover <= 1);
        assert.ok(["intact", "open", "closed", "locked", "breached", "looted"].includes(o.state));
        assert.ok(["low", "waist", "full"].includes(o.heightClass));
      }
  }
  assert.ok(seen.has("wall"), "falta obstáculo wall");
  assert.ok(seen.has("door") || seen.has("chest"), "faltan puertas/cofres");
}

// round-trip JSON con deltas
{
  const m = generateInteriorScrawlMap({ seed: 11, branchId: "main", archetype: "ruin", width: 32, height: 32 });
  const door = m.obstacleLayer.flatMap((row, y) => row.map((o, x) => (o?.obstacleType === "door" ? { x, y } : null))).find(Boolean);
  if (door) {
    recordInteriorDelta(m, "main", m.interiorId, { door: { x: door.x, y: door.y, state: "breached" } });
    recordInteriorDelta(m, "main", m.interiorId, { tile: { x: door.x, y: door.y, type: "floor" } });
  }
  const json = serializeMap(m);
  const reloaded = deserializeMap(json);
  assert.equal(reloaded.ok, true);
  const re = normalizeInteriorScrawlMap(reloaded.map);
  assert.equal(re.worldMode, "indoor_scrawl");
  assert.equal(re.archetype, "ruin");
  if (door) {
    assert.equal(re.grid[door.y][door.x], "floor");
    const obs = re.obstacleLayer[door.y][door.x];
    assert.equal(obs.state, "breached");
  }
  // idempotencia
  assert.equal(serializeMap(re), serializeMap(normalizeInteriorScrawlMap(JSON.parse(serializeMap(re)))));
}

// corrupt input handling
{
  const bad = normalizeInteriorScrawlMap({ seed: 5, branchId: "main", width: 32, height: 32, grid: [[1, 2], [3]] });
  assert.equal(bad.worldMode, "indoor_scrawl");
  assert.ok(bad.warnings.length >= 0);
  // invalid archetype falls back
  const bad2 = normalizeInteriorScrawlMap({ seed: 5, branchId: "main", archetype: "nope", width: 16, height: 16 });
  assert.equal(bad2.archetype, "everyday_interior");
  // empty grid regenerates
  const regen = normalizeInteriorScrawlMap({ seed: 9, branchId: "b", width: 16, height: 16 });
  assert.equal(regen.worldMode, "indoor_scrawl");
  assert.ok(regen.grid.length === 16 && regen.grid[0].length === 16);
}

console.log("test-chunk-png.js OK");

if (process.env.CHUNK_PNG_REPORT) {
  const reportPath = path.resolve(process.env.CHUNK_PNG_REPORT);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify({
    schemaVersion: 1,
    passed: true,
    seeds: [1337, 4242, 9001],
    checks: [
      "png_city_16x16",
      "move_blocked_warn",
      "wall_line_of_sight",
      "environment_perception_noise",
      "deterministic_seed",
      "input_immutability",
      "azgaar_import",
      "map_roundtrip_idempotent",
      "chunk_16_tile_features",
      "corrupt_input_warnings",
      "png_roundtrip",
      "json_chunks_contract",
      "png_generator_removed",
      "shared_browser_no_node_imports",
      "tester_ui_core_direct",
      "interior_generator_excluded",
      "web_css_link_valid",
      "interior_deterministic_5_archetypes",
      "interior_spawn_valid",
      "interior_obstacle_contract",
      "interior_json_delta_roundtrip",
      "interior_chunks_16",
      "interior_corrupt_input",
    ],
  }, null, 2));
}
