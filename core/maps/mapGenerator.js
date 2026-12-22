import { createRng } from "../dice/rng.js";
import { generateWorldMap } from "./worldGenerator.js";

const DEFAULT_PALETTE_RGB = Object.freeze({
  floor: [255, 255, 255, 255],
  wall: [0, 0, 0, 255],
  cover: [0, 255, 0, 255],
  door: [0, 0, 255, 255],
  spawn: [255, 0, 0, 255],
  wet: [37, 99, 235, 255],
  shadow: [49, 46, 129, 255],
  echo: [168, 85, 247, 255],
  light: [250, 204, 21, 255],
});

const PRESET_CONFIGS = Object.freeze({
  city_16: { width: 16, height: 16, biome: "city", rooms: 5, corridors: 3, obstacleDensity: 0.16, coverDensity: 0.12, doorCount: 3, puddleCount: 3, shadowCount: 3 },
  campamento_16: { width: 16, height: 16, biome: "campamento", rooms: 3, corridors: 2, obstacleDensity: 0.1, coverDensity: 0.14, doorCount: 2, puddleCount: 2, shadowCount: 3 },
  wilderness_16: { width: 16, height: 16, biome: "wilderness", rooms: 2, corridors: 1, obstacleDensity: 0.08, coverDensity: 0.22, doorCount: 0, puddleCount: 6, shadowCount: 5 },
  ruins_32: { width: 32, height: 32, biome: "ruins", rooms: 9, corridors: 6, obstacleDensity: 0.22, coverDensity: 0.18, doorCount: 6, puddleCount: 10, shadowCount: 10 },
});

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

export function generateRandomMap(options = {}) {
  const preset = PRESET_CONFIGS[options.preset] || {};
  const seed = (Number(options.seed ?? 1337) >>> 0) || 1337;
  const branchId = String(options.branchId || "main");
  const width = clampInt(options.width ?? preset.width, 8, 128, 16);
  const height = clampInt(options.height ?? preset.height, 8, 128, 16);
  const biome = String(options.biome ?? preset.biome ?? "city");
  const rooms = clampInt(options.rooms ?? preset.rooms, 1, 32, 5);
  const corridors = clampInt(options.corridors ?? preset.corridors, 0, 32, 3);
  const obstacleDensity = Math.max(0, Math.min(0.65, Number(options.obstacleDensity ?? preset.obstacleDensity ?? 0.16)));
  const coverDensity = Math.max(0, Math.min(0.5, Number(options.coverDensity ?? preset.coverDensity ?? 0.12)));
  const doorCount = clampInt(options.doorCount ?? preset.doorCount, 0, 24, 2);
  const puddleCount = clampInt(options.puddleCount ?? preset.puddleCount, 0, 64, 4);
  const shadowCount = clampInt(options.shadowCount ?? preset.shadowCount, 0, 64, 4);

  const rng = createRng(seed, `mapgen:${branchId}:${biome}`);
  const grid = Array.from({ length: height }, () => Array(width).fill("floor"));
  const roomRects = [];

  // 1. Salas rectangulares
  for (let i = 0; i < rooms; i += 1) {
    const rw = rng.rollRange(3, Math.max(3, Math.min(6, width - 2)));
    const rh = rng.rollRange(3, Math.max(3, Math.min(6, height - 2)));
    const rx = rng.rollRange(1, Math.max(1, width - rw - 1));
    const ry = rng.rollRange(1, Math.max(1, height - rh - 1));
    roomRects.push({ rx, ry, rw, rh });

    for (let y = ry; y < ry + rh; y += 1) {
      for (let x = rx; x < rx + rw; x += 1) {
        const isBorder = x === rx || x === rx + rw - 1 || y === ry || y === ry + rh - 1;
        grid[y][x] = isBorder ? "wall" : "floor";
      }
    }
  }

  // 2. Corredores de conexión
  for (let i = 1; i < roomRects.length; i += 1) {
    const prev = roomRects[i - 1];
    const curr = roomRects[i];
    const x0 = Math.floor(prev.rx + prev.rw / 2);
    const y0 = Math.floor(prev.ry + prev.rh / 2);
    const x1 = Math.floor(curr.rx + curr.rw / 2);
    const y1 = Math.floor(curr.ry + curr.rh / 2);

    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x += 1) {
      grid[y0][x] = "floor";
    }
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y += 1) {
      grid[y][x1] = "floor";
    }
  }

  for (let c = 0; c < corridors; c += 1) {
    const horizontal = rng.chance(0.5);
    const pos = rng.rollRange(1, Math.max(1, (horizontal ? height : width) - 2));
    if (horizontal) {
      for (let x = 1; x < width - 1; x += 1) {
        if (grid[pos][x] === "wall" && rng.chance(0.6)) grid[pos][x] = "floor";
      }
    } else {
      for (let y = 1; y < height - 1; y += 1) {
        if (grid[y][pos] === "wall" && rng.chance(0.6)) grid[y][pos] = "floor";
      }
    }
  }

  // 3. Obstáculos adicionales por densidad
  const extraWalls = Math.floor(width * height * obstacleDensity * 0.25);
  for (let i = 0; i < extraWalls; i += 1) {
    const x = rng.rollRange(1, width - 2);
    const y = rng.rollRange(1, height - 2);
    if (grid[y][x] === "floor" && rng.chance(0.55)) grid[y][x] = "wall";
  }

  // 4. Coberturas
  const extraCovers = Math.floor(width * height * coverDensity * 0.25);
  for (let i = 0; i < extraCovers; i += 1) {
    const x = rng.rollRange(1, width - 2);
    const y = rng.rollRange(1, height - 2);
    if (grid[y][x] === "floor") grid[y][x] = "cover";
  }

  // 5. Zonas ambientales (charcos, sombra, eco, luz)
  const paintCluster = (count, kind, radiusMax = 2) => {
    for (let i = 0; i < count; i += 1) {
      const cx = rng.rollRange(1, width - 2);
      const cy = rng.rollRange(1, height - 2);
      const rad = rng.rollRange(1, radiusMax);
      for (let dy = -rad; dy <= rad; dy += 1) {
        for (let dx = -rad; dx <= rad; dx += 1) {
          const x = cx + dx;
          const y = cy + dy;
          if (x <= 0 || y <= 0 || x >= width - 1 || y >= height - 1) continue;
          if (grid[y][x] === "floor" && rng.chance(0.55)) {
            grid[y][x] = kind;
          }
        }
      }
    }
  };

  paintCluster(puddleCount, "wet", 1);
  paintCluster(shadowCount, "shadow", 2);
  paintCluster(Math.max(1, Math.floor(shadowCount / 2)), "echo", 1);
  paintCluster(Math.max(1, Math.floor(puddleCount / 2)), "light", 1);

  // 6. Puertas y spawn
  let doorsPlaced = 0;
  let attempts = 0;
  while (doorsPlaced < doorCount && attempts < 200) {
    attempts += 1;
    const x = rng.rollRange(1, width - 2);
    const y = rng.rollRange(1, height - 2);
    if (grid[y][x] === "wall") {
      grid[y][x] = "door";
      doorsPlaced += 1;
    }
  }

  const spawn = options.spawn || {
    x: roomRects[0] ? clampInt(Math.floor(roomRects[0].rx + roomRects[0].rw / 2), 1, width - 2, 1) : 1,
    y: roomRects[0] ? clampInt(Math.floor(roomRects[0].ry + roomRects[0].rh / 2), 1, height - 2, 1) : 1,
  };
  grid[spawn.y][spawn.x] = "spawn";

  const tiles = [];
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const kind = grid[y][x];
      if (["wall", "cover", "door", "spawn"].includes(kind)) {
        tiles.push({ x, y, type: kind });
      }
      const color = DEFAULT_PALETTE_RGB[kind] || DEFAULT_PALETTE_RGB.floor;
      const idx = (y * width + x) * 4;
      rgba[idx] = color[0];
      rgba[idx + 1] = color[1];
      rgba[idx + 2] = color[2];
      rgba[idx + 3] = color[3];
    }
  }

  const worldSummary = generateWorldMap({
    seed,
    branchId,
    chunkSize: Math.min(width, height, 16),
    cols: 1,
    rows: 1,
    originZoneId: options.zoneId || "sector_gen",
  });

  return {
    schemaVersion: 1,
    seed,
    branchId,
    biome,
    width,
    height,
    spawn,
    grid,
    tiles,
    rgba,
    environmentVars: {
      ...worldSummary.originChunk.environmentVars,
      ...(options.environmentVars || {}),
    },
  };
}