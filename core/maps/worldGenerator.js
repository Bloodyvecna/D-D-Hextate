import { createRng } from "../dice/rng.js";
import { cloneState } from "../state/clone.js";

const BIOME_PROFILES = Object.freeze({
  campamento: {
    biome: "campamento",
    roadDensity: 0.22,
    wallDensity: 0.12,
    coverDensity: 0.14,
    doorCount: 2,
    environmentVars: {
      noiseMultiplier: 0.9,
      perceptionMultiplier: 0.95,
      light: 0.65,
      echo: false,
      wetness: 0.05,
    },
  },
  city: {
    biome: "city",
    roadDensity: 0.34,
    wallDensity: 0.24,
    coverDensity: 0.16,
    doorCount: 3,
    environmentVars: {
      noiseMultiplier: 1.25,
      perceptionMultiplier: 1.15,
      light: 0.7,
      echo: true,
      wetness: 0.1,
    },
  },
  wilderness: {
    biome: "wilderness",
    roadDensity: 0.1,
    wallDensity: 0.08,
    coverDensity: 0.22,
    doorCount: 0,
    environmentVars: {
      noiseMultiplier: 0.85,
      perceptionMultiplier: 0.9,
      light: 0.55,
      echo: false,
      wetness: 0.25,
    },
  },
  ruins: {
    biome: "ruins",
    roadDensity: 0.18,
    wallDensity: 0.28,
    coverDensity: 0.2,
    doorCount: 2,
    environmentVars: {
      noiseMultiplier: 1.35,
      perceptionMultiplier: 1.05,
      light: 0.4,
      echo: true,
      wetness: 0.35,
    },
  },
});

function clampInt(value, min, max, fallback = min) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

function buildChunkGrid(width, height, biomeId, rng, options = {}) {
  const profile = BIOME_PROFILES[biomeId] || BIOME_PROFILES.city;
  const matrix = Array.from({ length: height }, () => Array(width).fill("floor"));
  const tiles = [];

  const spawn = options.spawn || {
    x: clampInt(Math.floor(width / 2), 1, width - 2),
    y: clampInt(Math.floor(height / 2), 1, height - 2),
  };

  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);

  // Trazado base de caminos/calles para conectar sectores sin aislar el spawn
  for (let x = 0; x < width; x += 1) {
    if (rng.chance(profile.roadDensity + 0.35)) matrix[midY][x] = "floor";
  }
  for (let y = 0; y < height; y += 1) {
    if (rng.chance(profile.roadDensity + 0.35)) matrix[y][midX] = "floor";
  }

  // Bloques estructurales (muros/rocas) preservando borde de tránsito y spawn
  const blockAttempts = Math.max(4, Math.floor((width * height) * profile.wallDensity * 0.28));
  for (let i = 0; i < blockAttempts; i += 1) {
    const bw = rng.rollRange(1, 3);
    const bh = rng.rollRange(1, 3);
    const bx = rng.rollRange(1, Math.max(1, width - bw - 1));
    const by = rng.rollRange(1, Math.max(1, height - bh - 1));

    for (let y = by; y < by + bh; y += 1) {
      for (let x = bx; x < bx + bw; x += 1) {
        if (x === midX || y === midY) continue;
        if (Math.abs(x - spawn.x) <= 1 && Math.abs(y - spawn.y) <= 1) continue;
        matrix[y][x] = "wall";
      }
    }
  }

  // Cobertura táctica
  const coverCount = Math.max(1, Math.floor(width * height * profile.coverDensity * 0.14));
  for (let i = 0; i < coverCount; i += 1) {
    const cx = rng.rollRange(1, width - 2);
    const cy = rng.rollRange(1, height - 2);
    if (xIsSpawn(cx, cy, spawn)) continue;
    if (matrix[cy][cx] === "floor") matrix[cy][cx] = "cover";
  }

  // Puertas sobre muros interiores o perímetro
  let placedDoors = 0;
  let guard = 0;
  while (placedDoors < profile.doorCount && guard < 120) {
    guard += 1;
    const dx = rng.rollRange(1, width - 2);
    const dy = rng.rollRange(1, height - 2);
    if (xIsSpawn(dx, dy, spawn)) continue;
    if (matrix[dy][dx] === "wall") {
      matrix[dy][dx] = "door";
      placedDoors += 1;
    }
  }

  matrix[spawn.y][spawn.x] = "spawn";

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const type = matrix[y][x];
      if (type !== "floor") tiles.push({ x, y, type });
    }
  }

  return {
    width,
    height,
    biome: profile.biome,
    spawn,
    matrix,
    tiles,
    environmentVars: { ...profile.environmentVars },
  };
}

function xIsSpawn(x, y, spawn) {
  return x === spawn.x && y === spawn.y;
}

export function generateWorldMap(options = {}) {
  const seed = (Number(options.seed ?? 1337) >>> 0) || 1337;
  const branchId = String(options.branchId || "main");
  const chunkSize = clampInt(options.chunkSize, 8, 64, 16);
  const cols = clampInt(options.cols, 1, 8, 2);
  const rows = clampInt(options.rows, 1, 8, 2);
  const originZoneId = String(options.originZoneId || "campamento");
  const biomes = Array.isArray(options.biomes) && options.biomes.length > 0
    ? options.biomes
    : ["campamento", "city", "wilderness", "ruins"];

  const worldRng = createRng(seed, `world:${branchId}`);
  const chunks = [];
  const distantRegions = {};

  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      const isOrigin = cx === 0 && cy === 0;
      const chunkId = isOrigin ? originZoneId : `sector_${cx}_${cy}`;
      const biome = isOrigin
        ? "campamento"
        : biomes[(cx + cy) % biomes.length] || worldRng.pick(biomes, "city");
      const chunkRng = worldRng.fork(`chunk:${cx}:${cy}`, cx * 31 + cy * 17);
      const grid = buildChunkGrid(chunkSize, chunkSize, biome, chunkRng, {
        spawn: isOrigin ? { x: 1, y: 1 } : null,
      });

      const adjacentZoneIds = [];
      if (cx > 0) adjacentZoneIds.push(cx - 1 === 0 && cy === 0 ? originZoneId : `sector_${cx - 1}_${cy}`);
      if (cx + 1 < cols) adjacentZoneIds.push(`sector_${cx + 1}_${cy}`);
      if (cy > 0) adjacentZoneIds.push(cx === 0 && cy - 1 === 0 ? originZoneId : `sector_${cx}_${cy - 1}`);
      if (cy + 1 < rows) adjacentZoneIds.push(`sector_${cx}_${cy + 1}`);

      const distance = cx + cy;
      const chunk = {
        id: chunkId,
        coords: { cx, cy },
        distance,
        biome,
        adjacentZoneIds,
        grid: {
          width: chunkSize,
          height: chunkSize,
          obstacles: grid.tiles
            .filter((t) => t.type === "wall")
            .map((t) => ({ x: t.x, y: t.y, blocksVision: true, tileType: "wall" })),
          doors: grid.tiles
            .filter((t) => t.type === "door")
            .map((t) => ({ id: `gen_door_${t.x}_${t.y}`, type: "door", x: t.x, y: t.y, blocksVision: true, open: false })),
          coverPositions: grid.tiles
            .filter((t) => t.type === "cover")
            .map((t) => ({ x: t.x, y: t.y })),
          interactiveProps: grid.tiles
            .filter((t) => t.type === "door" || t.type === "cover")
            .map((t) => ({
              id: `gen_${t.type}_${t.x}_${t.y}`,
              type: t.type,
              x: t.x,
              y: t.y,
              blocksVision: t.type === "door",
            })),
        },
        tiles: grid.tiles,
        matrix: grid.matrix,
        spawn: grid.spawn,
        environmentVars: grid.environmentVars,
      };
      chunks.push(chunk);

      if (!isOrigin) {
        distantRegions[chunkId] = {
          tension: Number(Math.min(0.95, 0.15 + distance * 0.18 + chunkRng.nextFloat() * 0.15).toFixed(2)),
          eventChance: Number(Math.min(0.9, 0.25 + distance * 0.12).toFixed(2)),
          cooldownDuration: 4,
          dischargeStep: 2.5,
          minTension: 1,
        };
      }
    }
  }

  return {
    schemaVersion: 1,
    seed,
    branchId,
    chunkSize,
    cols,
    rows,
    width: cols * chunkSize,
    height: rows * chunkSize,
    originChunk: chunks[0],
    chunks,
    distantRegions,
  };
}

export function applyGeneratedWorldToState(state, worldMap, options = {}) {
  const nextState = cloneState(state);
  const map = worldMap || generateWorldMap({
    seed: nextState.meta?.seed ?? 1337,
    branchId: nextState.meta?.branchId ?? "main",
    ...options,
  });

  const targetChunkId = options.activeChunkId || nextState.activeZone?.id || map.originChunk.id;
  const chunk = map.chunks.find((c) => c.id === targetChunkId) || map.originChunk;

  nextState.meta.seed = map.seed;
  nextState.meta.branchId = map.branchId;
  nextState.activeZone = {
    ...nextState.activeZone,
    id: chunk.id,
    name: `Sector ${chunk.id} (${chunk.biome})`,
    adjacentZoneIds: [...chunk.adjacentZoneIds],
    grid: cloneState(chunk.grid),
    environmentVars: {
      ...chunk.environmentVars,
      ...(nextState.activeZone?.environmentVars || {}),
    },
  };
  nextState.distantRegions = {
    ...cloneState(map.distantRegions),
    ...(nextState.distantRegions || {}),
  };
  nextState.player.position = {
    ...nextState.player.position,
    zoneId: chunk.id,
    x: chunk.spawn.x,
    y: chunk.spawn.y,
  };
  nextState.worldMapMeta = {
    schemaVersion: map.schemaVersion,
    seed: map.seed,
    branchId: map.branchId,
    chunkSize: map.chunkSize,
    cols: map.cols,
    rows: map.rows,
    chunkIds: map.chunks.map((c) => c.id),
  };

  return nextState;
}