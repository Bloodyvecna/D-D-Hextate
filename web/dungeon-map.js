// Generador de mazmorras estilo Dungeon Scrawl para el navegador.
// Produce mapas con habitaciones rectangulares, pasillos, muros gruesos,
// puertas, escaleras y un sistema de casillas coherente (grid/tiles/collision/LOS).

const DUNGEON_COLORS = {
  wall:     [30, 30, 34, 255],   // gris muy oscuro
  wallEdge: [50, 50, 56, 255],   // borde de muro (destaque)
  floor:    [90, 92, 102, 255],  // piedra gris
  floor2:   [76, 78, 88, 255],   // piedra variante
  door:     [217, 119, 6, 255],  // naranja (acento dungeon scrawl)
  doorClosed: [180, 90, 0, 255],
  spawn:    [34, 197, 94, 255],  // verde
  stairs:   [236, 72, 153, 255], // rosa/magenta
  chest:    [251, 191, 36, 255], // ámbar
  cover:    [110, 110, 120, 255],// escombros/cobertura
};

const TILE_FLOOR = "floor";
const TILE_WALL = "wall";
const TILE_DOOR = "door";
const TILE_COVER = "cover";
const TILE_SPAWN = "spawn";
const TILE_STAIRS = "stairs";
const TILE_CHEST = "chest";

function clampInt(value, min, max, fallback = min) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

function makeRng(seed, namespace) {
  let state = (Number(seed) >>> 0) || 777;
  const ns = String(namespace || "dungeon");
  for (let i = 0; i < ns.length; i += 1) {
    state ^= ns.charCodeAt(i);
    state = Math.imul(state, 16777619) >>> 0;
  }
  state = state || 777;

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  return {
    nextFloat: () => next(),
    chance: (p = 0.5) => next() <= Math.max(0, Math.min(1, Number(p) || 0)),
    rollRange: (min = 1, max = 6) => {
      const lo = Math.ceil(Number(min));
      const hi = Math.floor(Number(max));
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return 1;
      if (hi <= lo) return lo;
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    pick: (items, fallback = null) => {
      if (!Array.isArray(items) || items.length === 0) return fallback;
      return items[Math.floor(next() * items.length)] ?? fallback;
    },
  };
}

function rectIntersects(a, b, padding = 1) {
  return !(
    a.x + a.w + padding <= b.x ||
    b.x + b.w + padding <= a.x ||
    a.y + a.h + padding <= b.y ||
    b.y + b.h + padding <= a.y
  );
}

function drawRect(grid, width, height, rx, ry, rw, rh, kind) {
  for (let y = ry; y < ry + rh; y += 1) {
    for (let x = rx; x < rx + rw; x += 1) {
      if (x >= 0 && x < width && y >= 0 && y < height) {
        grid[y][x] = kind;
      }
    }
  }
}

function drawRectBorder(grid, width, height, rx, ry, rw, rh, kind) {
  for (let x = rx; x < rx + rw; x += 1) {
    if (x >= 0 && x < width && ry >= 0 && ry < height) grid[ry][x] = kind;
    if (x >= 0 && x < width && ry + rh - 1 >= 0 && ry + rh - 1 < height) grid[ry + rh - 1][x] = kind;
  }
  for (let y = ry; y < ry + rh; y += 1) {
    if (y >= 0 && y < height && rx >= 0 && rx < width) grid[y][rx] = kind;
    if (y >= 0 && y < height && rx + rw - 1 >= 0 && rx + rw - 1 < width) grid[y][rx + rw - 1] = kind;
  }
}

function carveCorridor(grid, width, height, x0, y0, x1, y1, rng) {
  // Corredor en L: primero horizontal, luego vertical (o al revés por azar)
  const horizontalFirst = rng.chance(0.5);
  let cx = x0;
  let cy = y0;

  if (horizontalFirst) {
    const step = x1 > x0 ? 1 : -1;
    for (let x = x0; x !== x1 + step; x += step) {
      if (x >= 0 && x < width && cy >= 0 && cy < height) {
        if (grid[cy][x] !== TILE_WALL) grid[cy][x] = TILE_FLOOR;
      }
      cx = x;
    }
    const stepY = y1 > y0 ? 1 : -1;
    for (let y = cy; y !== y1 + stepY; y += stepY) {
      if (x1 >= 0 && x1 < width && y >= 0 && y < height) {
        if (grid[y][x1] !== TILE_WALL) grid[y][x1] = TILE_FLOOR;
      }
    }
  } else {
    const stepY = y1 > y0 ? 1 : -1;
    for (let y = y0; y !== y1 + stepY; y += stepY) {
      if (x0 >= 0 && x0 < width && y >= 0 && y < height) {
        if (grid[y][x0] !== TILE_WALL) grid[y][x0] = TILE_FLOOR;
      }
      cy = y;
    }
    const step = x1 > x0 ? 1 : -1;
    for (let x = cx; x !== x1 + step; x += step) {
      if (x >= 0 && x < width && cy >= 0 && cy < height) {
        if (grid[cy][x] !== TILE_WALL) grid[cy][x] = TILE_FLOOR;
      }
    }
  }
}

function placeDoors(grid, width, height, rooms, rng, doorDensity = 0.6) {
  const doors = [];
  for (const room of rooms) {
    // Posibles puertas en cada borde de la habitación
    const candidates = [];
    // Borde superior
    for (let x = room.x + 1; x < room.x + room.w - 1; x += 1) {
      candidates.push({ x, y: room.y, side: "north" });
    }
    // Borde inferior
    for (let x = room.x + 1; x < room.x + room.w - 1; x += 1) {
      candidates.push({ x, y: room.y + room.h - 1, side: "south" });
    }
    // Borde izquierdo
    for (let y = room.y + 1; y < room.y + room.h - 1; y += 1) {
      candidates.push({ x: room.x, y, side: "west" });
    }
    // Borde derecho
    for (let y = room.y + 1; y < room.y + room.h - 1; y += 1) {
      candidates.push({ x: room.x + room.w - 1, y, side: "east" });
    }

    const doorCount = Math.max(1, Math.floor(candidates.length * doorDensity));
    for (let i = 0; i < doorCount; i += 1) {
      const idx = Math.floor(rng.nextFloat() * candidates.length);
      const c = candidates[idx];
      if (c && grid[c.y][c.x] === TILE_WALL) {
        grid[c.y][c.x] = TILE_DOOR;
        doors.push({ x: c.x, y: c.y, open: false });
      }
      candidates.splice(idx, 1);
    }
  }
  return doors;
}

function placeFeatures(grid, width, height, rooms, rng) {
  const features = { stairs: [], chests: [], covers: [] };
  const usableRooms = rooms.slice(1); // no poner escaleras en la primera (spawn)

  // Escaleras en una habitación aleatoria (no la primera)
  if (usableRooms.length > 0) {
    const stairRoom = rng.pick(usableRooms);
    const sx = stairRoom.x + Math.floor(rng.nextFloat() * (stairRoom.w - 2)) + 1;
    const sy = stairRoom.y + Math.floor(rng.nextFloat() * (stairRoom.h - 2)) + 1;
    if (grid[sy][sx] === TILE_FLOOR) {
      grid[sy][sx] = TILE_STAIRS;
      features.stairs.push({ x: sx, y: sy });
    }
  }

  // Cofres en un par de habitaciones
  const chestRooms = [];
  for (let i = 0; i < rooms.length; i += 1) {
    if (rng.chance(0.35)) chestRooms.push(rooms[i]);
  }
  for (const room of chestRooms) {
    const cx = room.x + Math.floor(rng.nextFloat() * (room.w - 2)) + 1;
    const cy = room.y + Math.floor(rng.nextFloat() * (room.h - 2)) + 1;
    if (grid[cy][cx] === TILE_FLOOR) {
      grid[cy][cx] = TILE_CHEST;
      features.chests.push({ x: cx, y: cy });
    }
  }

  // Cobertura táctica (escombros) dispersa por el suelo
  const coverCount = Math.floor((width * height) * 0.03);
  for (let i = 0; i < coverCount; i += 1) {
    const x = rng.rollRange(1, width - 2);
    const y = rng.rollRange(1, height - 2);
    if (grid[y][x] === TILE_FLOOR) {
      grid[y][x] = TILE_COVER;
      features.covers.push({ x, y });
    }
  }

  return features;
}

export function generateDungeonMap(options = {}) {
  const seed = (Number(options.seed ?? 1337) >>> 0) || 1337;
  const branchId = String(options.branchId || "main");
  const rng = makeRng(seed, `dungeon:${branchId}`);

  const width = clampInt(options.width ?? 48, 24, 128, 48);
  const height = clampInt(options.height ?? 48, 24, 128, 48);
  const minRooms = clampInt(options.minRooms ?? 4, 2, 20, 4);
  const maxRooms = clampInt(options.maxRooms ?? 10, 3, 30, 10);
  const minRoomSize = clampInt(options.minRoomSize ?? 4, 3, 10, 4);
  const maxRoomSize = clampInt(options.maxRoomSize ?? 9, 4, 16, 9);

  // 1. Grid inicial todo muro
  const grid = Array.from({ length: height }, () => Array(width).fill(TILE_WALL));

  // 2. Generar habitaciones
  const rooms = [];
  const roomCount = rng.rollRange(minRooms, maxRooms);
  for (let i = 0; i < roomCount; i += 1) {
    const rw = rng.rollRange(minRoomSize, maxRoomSize);
    const rh = rng.rollRange(minRoomSize, maxRoomSize);
    const rx = rng.rollRange(1, width - rw - 2);
    const ry = rng.rollRange(1, height - rh - 2);
    const newRoom = { x: rx, y: ry, w: rw, h: rh };

    const collides = rooms.some((r) => rectIntersects(r, newRoom, 1));
    if (collides) continue;

    // Tallar interior de la habitación
    drawRect(grid, width, height, rx + 1, ry + 1, rw - 2, rh - 2, TILE_FLOOR);
    // Borde de muro grueso
    drawRectBorder(grid, width, height, rx, ry, rw, rh, TILE_WALL);
    rooms.push(newRoom);
  }

  if (rooms.length === 0) {
    // Fallback: una habitación central
    const cx = Math.floor(width / 2);
    const cy = Math.floor(height / 2);
    drawRect(grid, width, height, cx - 3, cy - 3, 7, 7, TILE_FLOOR);
    drawRectBorder(grid, width, height, cx - 3, cy - 3, 7, 7, TILE_WALL);
    rooms.push({ x: cx - 3, y: cy - 3, w: 7, h: 7 });
  }

  // 3. Conectar habitaciones con pasillos (árbol de expansión mínimo simple)
  for (let i = 1; i < rooms.length; i += 1) {
    const prev = rooms[i - 1];
    const curr = rooms[i];
    const x0 = Math.floor(prev.x + prev.w / 2);
    const y0 = Math.floor(prev.y + prev.h / 2);
    const x1 = Math.floor(curr.x + curr.w / 2);
    const y1 = Math.floor(curr.y + curr.h / 2);
    carveCorridor(grid, width, height, x0, y0, x1, y1, rng);
  }

  // Pasillos adicionales para bucles (más como una mazmorra real)
  const extraCorridors = Math.floor(rooms.length * 0.4);
  for (let i = 0; i < extraCorridors; i += 1) {
    const a = rooms[Math.floor(rng.nextFloat() * rooms.length)];
    const b = rooms[Math.floor(rng.nextFloat() * rooms.length)];
    if (a === b) continue;
    const x0 = Math.floor(a.x + a.w / 2);
    const y0 = Math.floor(a.y + a.h / 2);
    const x1 = Math.floor(b.x + b.w / 2);
    const y1 = Math.floor(b.y + b.h / 2);
    carveCorridor(grid, width, height, x0, y0, x1, y1, rng);
  }

  // 4. Puertas en bordes de habitaciones
  const doors = placeDoors(grid, width, height, rooms, rng, 0.5);

  // 5. Características (escaleras, cofres, cobertura)
  const features = placeFeatures(grid, width, height, rooms, rng);

  // 6. Spawn en la primera habitación
  const spawnRoom = rooms[0];
  const spawnX = Math.floor(spawnRoom.x + spawnRoom.w / 2);
  const spawnY = Math.floor(spawnRoom.y + spawnRoom.h / 2);
  grid[spawnY][spawnX] = TILE_SPAWN;

  // 7. Construir tiles y RGBA con estilo Dungeon Scrawl
  const tiles = [];
  const rgba = new Uint8Array(width * height * 4);
  const environmentVars = [];

  for (let y = 0; y < height; y += 1) {
    const rowEnv = [];
    for (let x = 0; x < width; x += 1) {
      const kind = grid[y][x];
      const idx = (y * width + x) * 4;
      let color = DUNGEON_COLORS.floor;
      let walkable = true;
      let blocksLos = false;
      let cover = 0;
      let obstacle = null;
      let spawn = null;
      let env = { light: 0.5, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 };

      if (kind === TILE_WALL) {
        color = (x + y) % 2 === 0 ? DUNGEON_COLORS.wall : DUNGEON_COLORS.wallEdge;
        walkable = false;
        blocksLos = true;
        obstacle = "wall";
        env = { light: 0.1, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 };
      } else if (kind === TILE_DOOR) {
        color = DUNGEON_COLORS.door;
        walkable = true;
        blocksLos = true; // puerta cerrada bloquea LOS
        obstacle = "door";
        env = { light: 0.6, noiseMultiplier: 1.1, perceptionModifier: 0, echo: false, wetness: 0.0 };
      } else if (kind === TILE_FLOOR) {
        color = (x + y) % 3 === 0 ? DUNGEON_COLORS.floor2 : DUNGEON_COLORS.floor;
        walkable = true;
        blocksLos = false;
        env = { light: 0.5, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 };
      } else if (kind === TILE_COVER) {
        color = DUNGEON_COLORS.cover;
        walkable = true;
        blocksLos = false;
        cover = 0.4;
        obstacle = "debris";
        env = { light: 0.5, noiseMultiplier: 1.3, perceptionModifier: 0, echo: false, wetness: 0.0 };
      } else if (kind === TILE_SPAWN) {
        color = DUNGEON_COLORS.spawn;
        walkable = true;
        blocksLos = false;
        spawn = "player";
        env = { light: 0.8, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 };
      } else if (kind === TILE_STAIRS) {
        color = DUNGEON_COLORS.stairs;
        walkable = true;
        blocksLos = false;
        env = { light: 0.9, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 };
      } else if (kind === TILE_CHEST) {
        color = DUNGEON_COLORS.chest;
        walkable = true;
        blocksLos = false;
        cover = 0.2;
        obstacle = "chest";
        env = { light: 0.6, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 };
      }

      if (kind !== TILE_FLOOR && kind !== TILE_WALL && kind !== TILE_DOOR) {
        tiles.push({ x, y, type: kind });
      }

      rgba[idx] = color[0];
      rgba[idx + 1] = color[1];
      rgba[idx + 2] = color[2];
      rgba[idx + 3] = color[3];

      rowEnv.push(env);
    }
    environmentVars.push(rowEnv);
  }

  // 8. Construir obstacles, doors, coverPositions para el core
  const obstacles = tiles.filter((t) => t.type === "wall" || t.type === "door" || t.type === "chest").map((t) => ({
    x: t.x, y: t.y, blocksVision: t.type === "wall" || t.type === "door", tileType: t.type,
  }));
  const doorsList = tiles.filter((t) => t.type === "door").map((t) => ({
    id: `door_${t.x}_${t.y}`, type: "door", x: t.x, y: t.y, blocksVision: true, open: false,
  }));
  const coverPositions = tiles.filter((t) => t.type === "cover").map((t) => ({ x: t.x, y: t.y }));

  return {
    schemaVersion: 1,
    seed,
    branchId,
    width,
    height,
    grid,
    tiles,
    rgba,
    rooms,
    doors: doorsList,
    obstacles,
    coverPositions,
    spawn: { x: spawnX, y: spawnY },
    features,
    environmentVars,
    collisionGrid: grid.map((row) => row.map((cell) => (cell === TILE_WALL || cell === TILE_DOOR ? 1 : 0))),
    losMask: grid.map((row) => row.map((cell) => (cell === TILE_WALL || cell === TILE_DOOR ? 1 : 0))),
  };
}

// Convierte un mapa de mazmorra a un objeto compatible con compilePngToChunks ({ width, height, rgba })
export function dungeonMapToRgba(map) {
  return { width: map.width, height: map.height, rgba: map.rgba };
}

export { TILE_FLOOR, TILE_WALL, TILE_DOOR, TILE_COVER, TILE_SPAWN, TILE_STAIRS, TILE_CHEST };
