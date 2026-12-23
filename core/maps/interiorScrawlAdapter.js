// Generador procedural de mundos interiores (Dungeon Scrawl) para D-D Hextate.
// ESM puro (sin node:* / require): usable desde core/ y web/.
// Produce mapas interiores deterministas por semilla, anclados al overworld de
// Azgaar, con capas procedurales, portales y contrato de obstáculos por casilla.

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

const DEFAULT_CHUNK_SIZE = 16;
const MIN_DIM = 16;
const MAX_DIM = 256;
const ARCHETYPES = ["everyday_interior", "cave", "dungeon", "ruin", "hideout"];

const TEXTURES = ["stone", "plank", "earth", "tile", "soot", "damp"];
const HEIGHT_CLASSES = ["low", "waist", "full"];

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}
function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}
function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
function roundMul16(value, fallback = 64) {
  const n = clampInt(value, MIN_DIM, MAX_DIM, fallback);
  return Math.max(MIN_DIM, Math.ceil(n / DEFAULT_CHUNK_SIZE) * DEFAULT_CHUNK_SIZE);
}
function isGrid(value) {
  return Array.isArray(value) && value.length > 0 && Array.isArray(value[0]);
}

function makeWarning(code, message, seed, branchId, meta = {}) {
  return {
    eventId: `interior_${branchId}_${seed}_${meta.seq ?? 0}_${code}`,
    code,
    level: meta.level ?? "WARN",
    tick: meta.tick ?? 0,
    seed,
    branchId,
    message,
    meta,
  };
}

function emptyObstacle(x, y, type = null) {
  return {
    x,
    y,
    walkable: true,
    blocksLos: false,
    blocksMovement: false,
    cover: 0,
    obstacleType: type,
    destructible: false,
    hp: null,
    maxHp: null,
    lootOrDebrisOnBreak: null,
    vaultableOrClimbable: false,
    heightClass: "low",
    state: "intact",
    environmentOverrides: { light: null, noiseMultiplier: null, perceptionModifier: null, echo: null, wetness: null },
  };
}

function tileToObstacle(type, x, y, rng) {
  const base = emptyObstacle(x, y, null);
  switch (type) {
    case TILE_WALL:
      return { ...base, walkable: false, blocksLos: true, blocksMovement: true, cover: 1, obstacleType: "wall", destructible: false, heightClass: "full", state: "intact" };
    case TILE_DOOR:
      return { ...base, walkable: true, blocksLos: true, blocksMovement: false, cover: 0.25, obstacleType: "door", destructible: true, hp: 6, maxHp: 6, lootOrDebrisOnBreak: "debris", vaultableOrClimbable: true, heightClass: "full", state: "closed" };
    case TILE_COVER:
      return { ...base, walkable: true, blocksLos: false, blocksMovement: false, cover: 0.35, obstacleType: "barricade", destructible: true, hp: 4, maxHp: 4, lootOrDebrisOnBreak: "debris", vaultableOrClimbable: true, heightClass: "waist", state: "intact" };
    case TILE_CHEST:
      return { ...base, walkable: true, blocksLos: false, blocksMovement: false, cover: 0.2, obstacleType: "chest", destructible: true, hp: 3, maxHp: 3, lootOrDebrisOnBreak: "loot", vaultableOrClimbable: false, heightClass: "waist", state: "closed" };
    case TILE_WATER:
      return { ...base, walkable: true, blocksLos: false, blocksMovement: false, cover: 0, obstacleType: "water", destructible: false, heightClass: "low", state: "intact", environmentOverrides: { light: 0.75, noiseMultiplier: 1.75, perceptionModifier: 0, echo: false, wetness: 0.9 } };
    case TILE_SHADOW:
      return { ...base, walkable: true, blocksLos: false, blocksMovement: false, cover: 0.2, obstacleType: null, heightClass: "low", state: "intact", environmentOverrides: { light: 0.15, noiseMultiplier: 0.9, perceptionModifier: -3, echo: false, wetness: 0 } };
    case TILE_ECHO:
      return { ...base, walkable: true, blocksLos: false, blocksMovement: false, cover: 0.1, obstacleType: null, heightClass: "low", state: "intact", environmentOverrides: { light: 0.45, noiseMultiplier: 1.6, perceptionModifier: -1, echo: true, wetness: 0.1 } };
    case TILE_LIGHT:
      return { ...base, walkable: true, blocksLos: false, blocksMovement: false, cover: 0, obstacleType: null, heightClass: "low", state: "intact", environmentOverrides: { light: 1.0, noiseMultiplier: 1.0, perceptionModifier: 4, echo: false, wetness: 0 } };
    case TILE_STAIRS:
      return { ...base, walkable: true, blocksLos: false, blocksMovement: false, cover: 0, obstacleType: "stairs", destructible: false, heightClass: "low", state: "intact" };
    case TILE_SPAWN:
      return { ...base, walkable: true, blocksLos: false, blocksMovement: false, cover: 0, obstacleType: null, heightClass: "low", state: "intact" };
    default:
      return base;
  }
}

function genEverydayInterior(rng, width, height) {
  const grid = Array.from({ length: height }, () => Array(width).fill(TILE_FLOOR));
  // outer walls
  for (let x = 0; x < width; x += 1) { grid[0][x] = TILE_WALL; grid[height - 1][x] = TILE_WALL; }
  for (let y = 0; y < height; y += 1) { grid[y][0] = TILE_WALL; grid[y][width - 1] = TILE_WALL; }
  // rooms via recursive subdivision light
  const rooms = [];
  const split = (x0, y0, w, h, depth) => {
    if (depth <= 0 || w < 6 || h < 6) {
      rooms.push({ x: x0 + 1, y: y0 + 1, w: w - 2, h: h - 2 });
      return;
    }
    if (rng.chance(0.5) && w > h) {
      const cut = clampInt(w * (0.35 + rng.nextFloat() * 0.3), 3, w - 3, Math.floor(w / 2));
      // vertical wall
      for (let y = y0; y < y0 + h; y += 1) grid[y][x0 + cut] = TILE_WALL;
      // door
      const doorY = y0 + 1 + Math.floor(rng.nextFloat() * (h - 2));
      grid[doorY][x0 + cut] = TILE_DOOR;
      split(x0, y0, cut, h, depth - 1);
      split(x0 + cut, y0, w - cut, h, depth - 1);
    } else {
      const cut = clampInt(h * (0.35 + rng.nextFloat() * 0.3), 3, h - 3, Math.floor(h / 2));
      for (let x = x0; x < x0 + w; x += 1) grid[y0 + cut][x] = TILE_WALL;
      const doorX = x0 + 1 + Math.floor(rng.nextFloat() * (w - 2));
      grid[y0 + cut][doorX] = TILE_DOOR;
      split(x0, y0, w, cut, depth - 1);
      split(x0, y0 + cut, w, h - cut, depth - 1);
    }
  };
  split(0, 0, width, height, 3);
  // scatter props
  const props = [];
  let propId = 0;
  for (const room of rooms) {
    // furniture
    if (rng.chance(0.6)) {
      const fx = room.x + Math.floor(rng.nextFloat() * Math.max(1, room.w - 1));
      const fy = room.y + Math.floor(rng.nextFloat() * Math.max(1, room.h - 1));
      if (grid[fy][fx] === TILE_FLOOR) {
        grid[fy][fx] = TILE_COVER;
        props.push({ id: `prop_furniture_${propId++}`, type: "furniture", x: fx, y: fy, obstacleType: "furniture", vaultableOrClimbable: false, heightClass: "waist" });
      }
    }
    if (rng.chance(0.35)) {
      const cx = room.x + Math.floor(rng.nextFloat() * Math.max(1, room.w - 1));
      const cy = room.y + Math.floor(rng.nextFloat() * Math.max(1, room.h - 1));
      if (grid[cy][cx] === TILE_FLOOR) {
        grid[cy][cx] = TILE_CHEST;
        props.push({ id: `prop_chest_${propId++}`, type: "chest", x: cx, y: cy });
      }
    }
    if (rng.chance(0.25)) {
      const wx = room.x + Math.floor(rng.nextFloat() * Math.max(1, room.w - 1));
      const wy = room.y + Math.floor(rng.nextFloat() * Math.max(1, room.h - 1));
      if (grid[wy][wx] === TILE_FLOOR) {
        grid[wy][wx] = TILE_COVER; // window as cover-ish? mark as window prop
        props.push({ id: `prop_window_${propId++}`, type: "window", x: wx, y: wy });
      }
    }
  }
  // barricades
  if (rng.chance(0.4)) {
    for (let i = 0; i < Math.max(1, Math.floor(width * height / 200)); i += 1) {
      const bx = 1 + Math.floor(rng.nextFloat() * (width - 2));
      const by = 1 + Math.floor(rng.nextFloat() * (height - 2));
      if (grid[by][bx] === TILE_FLOOR) {
        grid[by][bx] = TILE_COVER;
        props.push({ id: `prop_barricade_${propId++}`, type: "barricade", x: bx, y: by });
      }
    }
  }
  return { grid, rooms, props };
}

function genCave(rng, width, height) {
  // cellular automata
  let grid = Array.from({ length: height }, () => Array.from({ length: width }, () => (rng.nextFloat() < 0.45 ? TILE_WALL : TILE_FLOOR)));
  for (let iter = 0; iter < 4; iter += 1) {
    const next = Array.from({ length: height }, () => Array(width).fill(TILE_FLOOR));
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let walls = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const ny = y + dy, nx = x + dx;
            if (ny < 0 || nx < 0 || ny >= height || nx >= width) { walls += 1; continue; }
            if (grid[ny][nx] === TILE_WALL) walls += 1;
          }
        }
        next[y][x] = walls >= 5 ? TILE_WALL : TILE_FLOOR;
      }
    }
    grid = next;
  }
  // ensure borders are walls
  for (let x = 0; x < width; x += 1) { grid[0][x] = TILE_WALL; grid[height - 1][x] = TILE_WALL; }
  for (let y = 0; y < height; y += 1) { grid[y][0] = TILE_WALL; grid[y][width - 1] = TILE_WALL; }
  // water pools
  const props = [];
  let pid = 0;
  for (let i = 0; i < Math.max(1, Math.floor(width * height / 120)); i += 1) {
    const wx = 1 + Math.floor(rng.nextFloat() * (width - 2));
    const wy = 1 + Math.floor(rng.nextFloat() * (height - 2));
    if (grid[wy][wx] === TILE_FLOOR) { grid[wy][wx] = TILE_WATER; props.push({ id: `prop_pool_${pid++}`, type: "water", x: wx, y: wy }); }
  }
  // chests
  for (let i = 0; i < Math.max(1, Math.floor(width * height / 250)); i += 1) {
    const cx = 1 + Math.floor(rng.nextFloat() * (width - 2));
    const cy = 1 + Math.floor(rng.nextFloat() * (height - 2));
    if (grid[cy][cx] === TILE_FLOOR) { grid[cy][cx] = TILE_CHEST; props.push({ id: `prop_chest_${pid++}`, type: "chest", x: cx, y: cy }); }
  }
  return { grid, rooms: [], props };
}

function genDungeon(rng, width, height) {
  // rooms + corridors
  const grid = Array.from({ length: height }, () => Array(width).fill(TILE_WALL));
  const rooms = [];
  const roomCount = clampInt(4 + Math.floor(rng.nextFloat() * 4), 3, 8, 4);
  for (let i = 0; i < roomCount; i += 1) {
    const rw = clampInt(4 + Math.floor(rng.nextFloat() * 6), 4, 8, 5);
    const rh = clampInt(4 + Math.floor(rng.nextFloat() * 6), 4, 8, 5);
    const rx = 1 + Math.floor(rng.nextFloat() * (width - rw - 2));
    const ry = 1 + Math.floor(rng.nextFloat() * (height - rh - 2));
    for (let y = ry; y < ry + rh; y += 1)
      for (let x = rx; x < rx + rw; x += 1) grid[y][x] = TILE_FLOOR;
    rooms.push({ x: rx, y: ry, w: rw, h: rh });
  }
  // connect rooms with L corridors
  for (let i = 1; i < rooms.length; i += 1) {
    const a = rooms[i - 1], b = rooms[i];
    const ax = Math.floor(a.x + a.w / 2), ay = Math.floor(a.y + a.h / 2);
    const bx = Math.floor(b.x + b.w / 2), by = Math.floor(b.y + b.h / 2);
    let x = ax;
    while (x !== bx) { grid[ay][x] = TILE_FLOOR; x += x < bx ? 1 : -1; }
    let y = ay;
    while (y !== by) { grid[y][bx] = TILE_FLOOR; y += y < by ? 1 : -1; }
  }
  const props = [];
  let pid = 0;
  // doors at room entrances
  for (const r of rooms) {
    const dx = r.x, dy = r.y + Math.floor(r.h / 2);
    if (grid[dy]?.[dx - 1] === TILE_FLOOR || grid[dy]?.[dx + r.w] === TILE_FLOOR) {
      // place door on a wall adjacent
    }
  }
  // scatter chests/cover
  for (const r of rooms) {
    if (rng.chance(0.5)) {
      const cx = r.x + 1 + Math.floor(rng.nextFloat() * (r.w - 2));
      const cy = r.y + 1 + Math.floor(rng.nextFloat() * (r.h - 2));
      if (grid[cy][cx] === TILE_FLOOR) { grid[cy][cx] = TILE_CHEST; props.push({ id: `prop_chest_${pid++}`, type: "chest", x: cx, y: cy }); }
    }
    if (rng.chance(0.4)) {
      const bx = r.x + 1 + Math.floor(rng.nextFloat() * (r.w - 2));
      const by = r.y + 1 + Math.floor(rng.nextFloat() * (r.h - 2));
      if (grid[by][bx] === TILE_FLOOR) { grid[by][bx] = TILE_COVER; props.push({ id: `prop_barricade_${pid++}`, type: "barricade", x: bx, y: by }); }
    }
  }
  // doors
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (grid[y][x] === TILE_FLOOR) {
        const neighbors = [grid[y-1][x], grid[y+1][x], grid[y][x-1], grid[y][x+1]];
        const wallCount = neighbors.filter((t) => t === TILE_WALL).length;
        if (wallCount >= 3 && rng.chance(0.15)) { grid[y][x] = TILE_DOOR; props.push({ id: `prop_door_${pid++}`, type: "door", x, y }); }
      }
    }
  }
  return { grid, rooms, props };
}

function genRuin(rng, width, height) {
  const base = genDungeon(rng, width, height);
  const grid = base.grid;
  // add rubble/cover
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (grid[y][x] === TILE_FLOOR && rng.chance(0.08)) { grid[y][x] = TILE_COVER; base.props.push({ id: `prop_debris_${base.props.length}`, type: "debris", x, y }); }
    }
  }
  // holes/shadow
  for (let i = 0; i < Math.max(1, Math.floor(width * height / 180)); i += 1) {
    const sx = 1 + Math.floor(rng.nextFloat() * (width - 2));
    const sy = 1 + Math.floor(rng.nextFloat() * (height - 2));
    if (grid[sy][sx] === TILE_FLOOR) { grid[sy][sx] = TILE_SHADOW; }
  }
  return base;
}

function genHideout(rng, width, height) {
  const base = genEverydayInterior(rng, width, height);
  const grid = base.grid;
  // add secret door-ish: replace some walls with doors
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (grid[y][x] === TILE_WALL && rng.chance(0.03)) { grid[y][x] = TILE_DOOR; base.props.push({ id: `prop_secret_${base.props.length}`, type: "door", x, y }); }
    }
  }
  // echo + light accents
  for (let i = 0; i < Math.max(1, Math.floor(width * height / 220)); i += 1) {
    const ex = 1 + Math.floor(rng.nextFloat() * (width - 2));
    const ey = 1 + Math.floor(rng.nextFloat() * (height - 2));
    if (grid[ey][ex] === TILE_FLOOR) grid[ey][ex] = TILE_ECHO;
  }
  for (let i = 0; i < Math.max(1, Math.floor(width * height / 300)); i += 1) {
    const lx = 1 + Math.floor(rng.nextFloat() * (width - 2));
    const ly = 1 + Math.floor(rng.nextFloat() * (height - 2));
    if (grid[ly][lx] === TILE_FLOOR) grid[ly][lx] = TILE_LIGHT;
  }
  return base;
}

function generateLayers(grid, rng, archetype) {
  const height = grid.length, width = grid[0].length;
  const textureLayer = Array.from({ length: height }, () => Array(width).fill("stone"));
  const lightingLayer = Array.from({ length: height }, () => Array(width).fill(0.5));
  const noiseLayer = Array.from({ length: height }, () => Array(width).fill(1.0));
  const coverLayer = Array.from({ length: height }, () => Array(width).fill(0));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const t = grid[y][x];
      textureLayer[y][x] = rng.pick(TEXTURES, "stone");
      if (t === TILE_WALL) { lightingLayer[y][x] = 0.1; noiseLayer[y][x] = 1.0; coverLayer[y][x] = 1.0; }
      else if (t === TILE_WATER) { lightingLayer[y][x] = 0.75; noiseLayer[y][x] = 1.75; coverLayer[y][x] = 0; }
      else if (t === TILE_SHADOW) { lightingLayer[y][x] = 0.15; noiseLayer[y][x] = 0.9; coverLayer[y][x] = 0.2; }
      else if (t === TILE_ECHO) { lightingLayer[y][x] = 0.45; noiseLayer[y][x] = 1.6; coverLayer[y][x] = 0.1; }
      else if (t === TILE_LIGHT) { lightingLayer[y][x] = 1.0; noiseLayer[y][x] = 1.0; coverLayer[y][x] = 0; }
      else if (t === TILE_DOOR) { lightingLayer[y][x] = 0.6; noiseLayer[y][x] = 1.1; coverLayer[y][x] = 0.25; }
      else if (t === TILE_COVER) { lightingLayer[y][x] = 0.5; noiseLayer[y][x] = 1.3; coverLayer[y][x] = 0.35; }
      else if (t === TILE_CHEST) { lightingLayer[y][x] = 0.6; noiseLayer[y][x] = 1.0; coverLayer[y][x] = 0.2; }
      else if (t === TILE_STAIRS) { lightingLayer[y][x] = 0.9; noiseLayer[y][x] = 1.0; coverLayer[y][x] = 0; }
      else { lightingLayer[y][x] = 0.5 + rng.nextFloat() * 0.1; noiseLayer[y][x] = 1.0; coverLayer[y][x] = 0; }
    }
  }
  return { textureLayer, lightingLayer, noiseLayer, coverLayer };
}

function buildObstacleLayer(grid) {
  const h = grid.length, w = grid[0].length;
  const layer = Array.from({ length: h }, () => Array(w).fill(null));
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1)
      layer[y][x] = tileToObstacle(grid[y][x], x, y);
  return layer;
}

function buildChunks(map, chunkSize) {
  const cols = Math.ceil(map.width / chunkSize);
  const rows = Math.ceil(map.height / chunkSize);
  const chunks = [];
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      const grid = Array.from({ length: chunkSize }, (_, ly) => {
        const row = [];
        for (let lx = 0; lx < chunkSize; lx += 1) {
          const gx = cx * chunkSize + lx;
          const gy = cy * chunkSize + ly;
          row.push((gx < map.width && gy < map.height) ? map.grid[gy][gx] : TILE_WALL);
        }
        return row;
      });
      const obstacleGrid = Array.from({ length: chunkSize }, (_, ly) => {
        const row = [];
        for (let lx = 0; lx < chunkSize; lx += 1) {
          const gx = cx * chunkSize + lx;
          const gy = cy * chunkSize + ly;
          row.push((gx < map.width && gy < map.height) ? map.obstacleLayer[gy][gx] : null);
        }
        return row;
      });
      const features = scanFeatures(grid);
      // portals in this chunk
      const portals = (map.portals || []).filter((p) => Math.floor(p.x / chunkSize) === cx && Math.floor(p.y / chunkSize) === cy)
        .map((p) => ({ ...p, localX: p.x - cx * chunkSize, localY: p.y - cy * chunkSize }));
      const props = (map.interactiveProps || []).filter((p) => Math.floor(p.x / chunkSize) === cx && Math.floor(p.y / chunkSize) === cy);
      chunks.push({
        id: `interior_${cx}_${cy}`,
        coords: { cx, cy },
        size: chunkSize,
        biome: "interior",
        regionId: map.regionId ?? null,
        elevation: 0,
        water: false,
        river: false,
        road: false,
        settlementId: null,
        faction: map.faction ?? null,
        grid,
        tiles: grid.map((row) => row.map((t) => (TILE_TYPES[t]?.id ?? t))),
        features: { ...features, portals, props },
        obstacleProps: obstacleGrid,
        textureLayer: sliceLayer(map.textureLayer, cx, cy, chunkSize, map.width, map.height),
        lightingLayer: sliceLayer(map.lightingLayer, cx, cy, chunkSize, map.width, map.height),
        noiseLayer: sliceLayer(map.noiseLayer, cx, cy, chunkSize, map.width, map.height),
        coverLayer: sliceLayer(map.coverLayer, cx, cy, chunkSize, map.width, map.height),
      });
    }
  }
  return chunks;
}

function sliceLayer(layer, cx, cy, size, width, height) {
  return Array.from({ length: size }, (_, ly) => {
    const row = [];
    for (let lx = 0; lx < size; lx += 1) {
      const gx = cx * size + lx;
      const gy = cy * size + ly;
      row.push((gx < width && gy < height) ? layer[gy][gx] : null);
    }
    return row;
  });
}

function scanFeatures(typeGrid) {
  const stairs = [], chests = [], doors = [], covers = [], spawns = [];
  for (let y = 0; y < typeGrid.length; y += 1)
    for (let x = 0; x < (typeGrid[y]?.length ?? 0); x += 1) {
      const t = typeGrid[y][x];
      if (t === TILE_STAIRS) stairs.push({ x, y });
      if (t === TILE_CHEST) chests.push({ x, y });
      if (t === TILE_DOOR) doors.push({ x, y });
      if (t === TILE_COVER) covers.push({ x, y });
      if (t === TILE_SPAWN) spawns.push({ x, y });
    }
  return { stairs, chests, doors, covers, spawns };
}

function buildPortals(rng, grid, overworldAnchor, interiorId) {
  const height = grid.length, width = grid[0].length;
  const portals = [];
  // entry portal (stairs up) near top-left walkable
  const entry = findWalkable(grid, 1, 1, 3, 3) ?? { x: 1, y: 1 };
  grid[entry.y][entry.x] = TILE_STAIRS;
  portals.push({
    id: `portal_entry_${interiorId}`,
    kind: "entry",
    x: entry.x,
    y: entry.y,
    overworldChunkId: overworldAnchor?.overworldChunkId ?? null,
    overworldX: finiteNumber(overworldAnchor?.x, 0),
    overworldY: finiteNumber(overworldAnchor?.y, 0),
    returnSpawn: { x: entry.x, y: entry.y },
    targetInteriorId: interiorId,
  });
  // exit portal near bottom-right
  const exit = findWalkable(grid, width - 4, height - 4, width - 2, height - 2) ?? { x: width - 2, y: height - 2 };
  if (exit.x !== entry.x || exit.y !== entry.y) {
    grid[exit.y][exit.x] = TILE_STAIRS;
    portals.push({
      id: `portal_exit_${interiorId}`,
      kind: "exit",
      x: exit.x,
      y: exit.y,
      overworldChunkId: overworldAnchor?.overworldChunkId ?? null,
      overworldX: finiteNumber(overworldAnchor?.x, 0),
      overworldY: finiteNumber(overworldAnchor?.y, 0),
      returnSpawn: { x: exit.x, y: exit.y },
      targetInteriorId: interiorId,
    });
  }
  return portals;
}

function findWalkable(grid, x0, y0, x1, y1) {
  for (let y = Math.max(1, y0); y < Math.min(grid.length - 1, y1); y += 1) {
    for (let x = Math.max(1, x0); x < Math.min(grid[0].length - 1, x1); x += 1) {
      if (grid[y][x] === TILE_FLOOR) return { x, y };
    }
  }
  return null;
}

function normalizeAnchor(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    overworldChunkId: raw.overworldChunkId ?? raw.chunkId ?? null,
    x: finiteNumber(raw.x, 0),
    y: finiteNumber(raw.y, 0),
    targetInteriorId: raw.targetInteriorId ?? null,
    returnSpawn: raw.returnSpawn && typeof raw.returnSpawn === "object" ? { x: finiteNumber(raw.returnSpawn.x, 0), y: finiteNumber(raw.returnSpawn.y, 0) } : null,
  };
}

export function generateInteriorScrawlMap(options = {}) {
  const seed = Number.isFinite(Number(options.seed)) ? (Number(options.seed) >>> 0) : 777;
  const branchId = String(options.branchId ?? "main").trim() || "main";
  const archetype = ARCHETYPES.includes(options.archetype) ? options.archetype : "everyday_interior";
  const width = roundMul16(options.width, 64);
  const height = roundMul16(options.height, 64);
  const chunkSize = DEFAULT_CHUNK_SIZE;
  const rng = createRng(seed, `interior:${archetype}:${branchId}`);
  const interiorId = options.interiorId ?? `interior_${branchId}_${seed}_${archetype}`;

  const warnings = [];
  const anchor = normalizeAnchor(options.overworldAnchor ?? options.anchor ?? null);
  if (!anchor) warnings.push(makeWarning("INTERIOR_NO_ANCHOR", "Interior sin anclaje al overworld; se usó spawn por defecto.", seed, branchId, { interiorId }));

  let result;
  switch (archetype) {
    case "cave": result = genCave(rng, width, height); break;
    case "dungeon": result = genDungeon(rng, width, height); break;
    case "ruin": result = genRuin(rng, width, height); break;
    case "hideout": result = genHideout(rng, width, height); break;
    default: result = genEverydayInterior(rng, width, height); break;
  }
  const grid = result.grid;
  // ensure at least one spawn
  let spawn = findWalkable(grid, 1, 1, width - 2, height - 2);
  if (!spawn) spawn = { x: 1, y: 1 };
  if (grid[spawn.y][spawn.x] === TILE_FLOOR) grid[spawn.y][spawn.x] = TILE_SPAWN;

  const layers = generateLayers(grid, rng, archetype);
  const obstacleLayer = buildObstacleLayer(grid);
  const portals = buildPortals(rng, grid, anchor, interiorId);
  const interactiveProps = result.props.map((p, i) => ({
    id: p.id ?? `prop_${i}`,
    type: p.type ?? "prop",
    x: finiteNumber(p.x, 0),
    y: finiteNumber(p.y, 0),
    obstacleType: p.obstacleType ?? null,
    vaultableOrClimbable: p.vaultableOrClimbable ?? false,
    heightClass: HEIGHT_CLASSES.includes(p.heightClass) ? p.heightClass : "waist",
    state: "intact",
  }));

  const map = {
    schemaVersion: 1,
    seed,
    branchId,
    worldMode: "indoor_scrawl",
    archetype,
    interiorId,
    width,
    height,
    chunkSize,
    cols: Math.ceil(width / chunkSize),
    rows: Math.ceil(height / chunkSize),
    grid,
    textureLayer: layers.textureLayer,
    lightingLayer: layers.lightingLayer,
    noiseLayer: layers.noiseLayer,
    coverLayer: layers.coverLayer,
    obstacleLayer,
    interactiveProps,
    portals,
    overworldAnchor: anchor,
    deltas: {},
    warnings,
    regions: [],
    rivers: [],
    routes: [],
    settlements: [],
  };
  map.chunks = buildChunks(map, chunkSize);
  return map;
}

export function normalizeInteriorScrawlMap(raw, options = {}) {
  const warnings = [];
  const seed = Number.isFinite(Number(raw?.seed ?? options.seed)) ? (Number(raw?.seed ?? options.seed) >>> 0) : 777;
  const branchId = String(raw?.branchId ?? options.branchId ?? "main").trim() || "main";
  const archetype = ARCHETYPES.includes(raw?.archetype ?? options.archetype) ? (raw?.archetype ?? options.archetype) : "everyday_interior";
  const width = roundMul16(raw?.width ?? options.width, 64);
  const height = roundMul16(raw?.height ?? options.height, 64);
  const chunkSize = DEFAULT_CHUNK_SIZE;
  const interiorId = String(raw?.interiorId ?? options.interiorId ?? `interior_${branchId}_${seed}_${archetype}`);

  // if grid present, sanitize; otherwise regenerate deterministically
  if (!isGrid(raw?.grid)) {
    warnings.push(makeWarning("INTERIOR_MISSING_GRID", "Mapa interior sin grid; se regeneró determinísticamente.", seed, branchId, { interiorId }));
    return generateInteriorScrawlMap({ seed, branchId, archetype, width, height, interiorId, overworldAnchor: raw?.overworldAnchor ?? options.overworldAnchor });
  }
  const grid = Array.from({ length: height }, (_, y) => {
    const src = raw.grid[y] ?? [];
    return Array.from({ length: width }, (_, x) => {
      const v = src[x];
      const key = (typeof v === "string" && (TILE_TYPES[v] || Object.values(TILE_TYPES).some((d) => d.id === v))) ? v : TILE_FLOOR;
      // normalize tile id -> key
      if (TILE_TYPES[v]) return v;
      const match = Object.entries(TILE_TYPES).find(([, d]) => d.id === v);
      return match ? match[0] : TILE_FLOOR;
    });
  });
  const map = {
    schemaVersion: Number.isFinite(Number(raw?.schemaVersion)) ? Number(raw.schemaVersion) : 1,
    seed,
    branchId,
    worldMode: "indoor_scrawl",
    archetype,
    interiorId,
    width,
    height,
    chunkSize,
    cols: Math.ceil(width / chunkSize),
    rows: Math.ceil(height / chunkSize),
    grid,
    textureLayer: isGrid(raw?.textureLayer) ? raw.textureLayer : Array.from({ length: height }, () => Array(width).fill("stone")),
    lightingLayer: isGrid(raw?.lightingLayer) ? raw.lightingLayer : Array.from({ length: height }, () => Array(width).fill(0.5)),
    noiseLayer: isGrid(raw?.noiseLayer) ? raw.noiseLayer : Array.from({ length: height }, () => Array(width).fill(1.0)),
    coverLayer: isGrid(raw?.coverLayer) ? raw.coverLayer : Array.from({ length: height }, () => Array(width).fill(0)),
    obstacleLayer: isGrid(raw?.obstacleLayer) ? raw.obstacleLayer : buildObstacleLayer(grid),
    interactiveProps: Array.isArray(raw?.interactiveProps) ? raw.interactiveProps : [],
    portals: Array.isArray(raw?.portals) ? raw.portals : [],
    overworldAnchor: normalizeAnchor(raw?.overworldAnchor ?? options.overworldAnchor),
    deltas: (raw?.deltas && typeof raw.deltas === "object") ? raw.deltas : {},
    warnings: [...(Array.isArray(raw?.warnings) ? raw.warnings : []), ...warnings],
    regions: [],
    rivers: [],
    routes: [],
    settlements: [],
  };
  map.chunks = buildChunks(map, chunkSize);
  // apply deltas if present
  applyInteriorDelta(map, map.deltas?.[branchId]?.[interiorId] ?? null);
  return map;
}

export function applyInteriorDelta(map, delta) {
  if (!map || !delta || typeof delta !== "object") return map;
  const grid = map.grid;
  if (Array.isArray(delta.tiles)) {
    for (const t of delta.tiles) {
      if (!t || !Number.isInteger(t.x) || !Number.isInteger(t.y)) continue;
      if (t.x < 0 || t.y < 0 || t.x >= map.width || t.y >= map.height) continue;
      if (typeof t.type === "string" && TILE_TYPES[t.type]) grid[t.y][t.x] = t.type;
    }
  }
  if (Array.isArray(delta.doors)) {
    for (const d of delta.doors) {
      if (!d || !Number.isInteger(d.x) || !Number.isInteger(d.y)) continue;
      const obs = map.obstacleLayer?.[d.y]?.[d.x];
      if (obs && obs.obstacleType === "door" && typeof d.state === "string") obs.state = d.state;
    }
  }
  if (Array.isArray(delta.chests)) {
    for (const c of delta.chests) {
      if (!c || !Number.isInteger(c.x) || !Number.isInteger(c.y)) continue;
      const obs = map.obstacleLayer?.[c.y]?.[c.x];
      if (obs && obs.obstacleType === "chest" && typeof c.state === "string") obs.state = c.state;
    }
  }
  if (Array.isArray(delta.obstacles)) {
    for (const o of delta.obstacles) {
      if (!o || !Number.isInteger(o.x) || !Number.isInteger(o.y)) continue;
      const obs = map.obstacleLayer?.[o.y]?.[o.x];
      if (obs) Object.assign(obs, o.patch ?? o);
    }
  }
  // rebuild chunks to reflect deltas
  if (Array.isArray(map.chunks)) map.chunks = buildChunks(map, map.chunkSize);
  return map;
}

export function recordInteriorDelta(map, branchId, interiorId, patch) {
  if (!map) return null;
  map.deltas = map.deltas && typeof map.deltas === "object" ? map.deltas : {};
  map.deltas[branchId] = map.deltas[branchId] && typeof map.deltas[branchId] === "object" ? map.deltas[branchId] : {};
  const prev = map.deltas[branchId][interiorId] && typeof map.deltas[branchId][interiorId] === "object" ? map.deltas[branchId][interiorId] : { tiles: [], doors: [], chests: [], obstacles: [] };
  const next = { tiles: [...(prev.tiles ?? [])], doors: [...(prev.doors ?? [])], chests: [...(prev.chests ?? [])], obstacles: [...(prev.obstacles ?? [])] };
  if (patch?.tile) next.tiles.push(patch.tile);
  if (patch?.door) next.doors.push(patch.door);
  if (patch?.chest) next.chests.push(patch.chest);
  if (patch?.obstacle) next.obstacles.push(patch.obstacle);
  map.deltas[branchId][interiorId] = next;
  return next;
}

export const INTERIOR_ARCHETYPES = [...ARCHETYPES];
export const INTERIOR_CHUNK_SIZE = DEFAULT_CHUNK_SIZE;
