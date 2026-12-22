import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { applyChunkPngAddon, moveChunkPlayer } from "./core/maps/dndChunk.js";
import { parsePngChunkAddon } from "./core/maps/pngAddon.js";
import { evaluateZoneDetection, hasLineOfSight } from "./core/rules/detection.js";
import { computePerceptionScore } from "./core/rules/enemy_ai.js";
import { createInitialState } from "./core/state/schema.js";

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
    ],
  }, null, 2));
}
