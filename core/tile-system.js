// Sistema de casillas (tiles) unificado para el navegador.
// Define tipos de casilla, colores, colisión, línea de visión y cobertura
// de forma coherente entre el generador de mapas y el juego principal.

// Paleta estilo Dungeon Scrawl
const DUNGEON_COLORS = {
  wall:     [30, 30, 34, 255],
  wallEdge: [50, 50, 56, 255],
  floor:    [90, 92, 102, 255],
  floor2:   [76, 78, 88, 255],
  door:     [217, 119, 6, 255],
  doorClosed: [180, 90, 0, 255],
  spawn:    [34, 197, 94, 255],
  stairs:   [236, 72, 153, 255],
  chest:    [251, 191, 36, 255],
  cover:    [110, 110, 120, 255],
  water:    [59, 130, 246, 255],
  shadow:   [49, 46, 129, 255],
  echo:     [168, 85, 247, 255],
  light:    [250, 204, 21, 255],
};

// Definiciones de tipos de casilla
export const TILE_TYPES = {
  floor: {
    id: "floor_stone",
    color: DUNGEON_COLORS.floor,
    color2: DUNGEON_COLORS.floor2,
    walkable: true,
    blocksLos: false,
    cover: 0,
    obstacle: null,
    spawn: null,
    environment: { light: 0.5, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 },
  },
  floor2: {
    id: "floor_stone_variant",
    color: DUNGEON_COLORS.floor2,
    color2: DUNGEON_COLORS.floor,
    walkable: true,
    blocksLos: false,
    cover: 0,
    obstacle: null,
    spawn: null,
    environment: { light: 0.5, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 },
  },
  wall: {
    id: "wall_masonry",
    color: DUNGEON_COLORS.wall,
    color2: DUNGEON_COLORS.wallEdge,
    walkable: false,
    blocksLos: true,
    cover: 1.0,
    obstacle: "wall",
    spawn: null,
    environment: { light: 0.1, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 },
  },
  door: {
    id: "door_entry",
    color: DUNGEON_COLORS.door,
    color2: DUNGEON_COLORS.doorClosed,
    walkable: true,
    blocksLos: true,
    cover: 0.25,
    obstacle: "door",
    spawn: null,
    environment: { light: 0.6, noiseMultiplier: 1.1, perceptionModifier: 0, echo: false, wetness: 0.0 },
  },
  cover: {
    id: "debris_rubble",
    color: DUNGEON_COLORS.cover,
    color2: DUNGEON_COLORS.cover,
    walkable: true,
    blocksLos: false,
    cover: 0.35,
    obstacle: "debris",
    spawn: null,
    environment: { light: 0.5, noiseMultiplier: 1.3, perceptionModifier: 0, echo: false, wetness: 0.05 },
  },
  spawn: {
    id: "spawn_player",
    color: DUNGEON_COLORS.spawn,
    color2: DUNGEON_COLORS.spawn,
    walkable: true,
    blocksLos: false,
    cover: 0,
    obstacle: null,
    spawn: "player",
    environment: { light: 0.8, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 },
  },
  stairs: {
    id: "stairs_down",
    color: DUNGEON_COLORS.stairs,
    color2: DUNGEON_COLORS.stairs,
    walkable: true,
    blocksLos: false,
    cover: 0,
    obstacle: null,
    spawn: null,
    environment: { light: 0.9, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 },
  },
  chest: {
    id: "chest",
    color: DUNGEON_COLORS.chest,
    color2: DUNGEON_COLORS.chest,
    walkable: true,
    blocksLos: false,
    cover: 0.2,
    obstacle: "chest",
    spawn: null,
    environment: { light: 0.6, noiseMultiplier: 1.0, perceptionModifier: 0, echo: false, wetness: 0.0 },
  },
  water: {
    id: "puddle_wet",
    color: DUNGEON_COLORS.water,
    color2: DUNGEON_COLORS.water,
    walkable: true,
    blocksLos: false,
    cover: 0,
    obstacle: null,
    spawn: null,
    environment: { light: 0.75, noiseMultiplier: 1.75, perceptionModifier: 0, echo: false, wetness: 0.9 },
  },
  shadow: {
    id: "shadow_zone",
    color: DUNGEON_COLORS.shadow,
    color2: DUNGEON_COLORS.shadow,
    walkable: true,
    blocksLos: false,
    cover: 0.2,
    obstacle: null,
    spawn: null,
    environment: { light: 0.15, noiseMultiplier: 0.9, perceptionModifier: -3, echo: false, wetness: 0.0 },
  },
  echo: {
    id: "alley_echo",
    color: DUNGEON_COLORS.echo,
    color2: DUNGEON_COLORS.echo,
    walkable: true,
    blocksLos: false,
    cover: 0.1,
    obstacle: null,
    spawn: null,
    environment: { light: 0.45, noiseMultiplier: 1.6, perceptionModifier: -1, echo: true, wetness: 0.1 },
  },
  light: {
    id: "spotlight_zone",
    color: DUNGEON_COLORS.light,
    color2: DUNGEON_COLORS.light,
    walkable: true,
    blocksLos: false,
    cover: 0,
    obstacle: null,
    spawn: null,
    environment: { light: 1.0, noiseMultiplier: 1.0, perceptionModifier: 4, echo: false, wetness: 0.0 },
  },
};

// Tipo por defecto para colores desconocidos
export const DEFAULT_TILE_TYPE = "floor";

// Mapea un color RGBA a un tipo de casilla (para importar PNGs existentes)
export function rgbaToTileType(r, g, b, a) {
  // Umbral: si es muy oscuro, es muro
  const luminance = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
  if (a < 128) return "floor";
  if (luminance < 0.15) return "wall";

  // Colores específicos del estilo dungeon scrawl
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("")}`;

  // Puerta (naranja)
  if (Math.abs(r - 217) < 30 && Math.abs(g - 119) < 30 && Math.abs(b - 6) < 30) return "door";
  // Spawn (verde)
  if (Math.abs(r - 34) < 30 && Math.abs(g - 197) < 30 && Math.abs(b - 94) < 30) return "spawn";
  // Escaleras (magenta)
  if (Math.abs(r - 236) < 30 && Math.abs(g - 72) < 30 && Math.abs(b - 153) < 30) return "stairs";
  // Cofre (ámbar)
  if (Math.abs(r - 251) < 30 && Math.abs(g - 191) < 30 && Math.abs(b - 36) < 30) return "chest";
  // Cobertura (gris medio)
  if (Math.abs(r - 110) < 30 && Math.abs(g - 110) < 30 && Math.abs(b - 120) < 30) return "cover";
  // Agua (azul)
  if (Math.abs(r - 59) < 30 && Math.abs(g - 130) < 30 && Math.abs(b - 246) < 30) return "water";
  // Sombra (azul oscuro)
  if (Math.abs(r - 49) < 30 && Math.abs(g - 46) < 30 && Math.abs(b - 129) < 30) return "shadow";
  // Eco (morado)
  if (Math.abs(r - 168) < 30 && Math.abs(g - 85) < 30 && Math.abs(b - 247) < 30) return "echo";
  // Luz (amarillo brillante)
  if (Math.abs(r - 250) < 30 && Math.abs(g - 204) < 30 && Math.abs(b - 21) < 30) return "light";

  return "floor";
}

// Obtiene el color RGBA para un tipo de casilla (usa color2 alternado por coordenadas para textura)
export function tileColor(type, x, y) {
  const def = TILE_TYPES[type] || TILE_TYPES[DEFAULT_TILE_TYPE];
  const color = (x + y) % 2 === 0 ? def.color : def.color2;
  return [...color];
}

// Obtiene la definición de un tipo de casilla
export function tileDef(type) {
  return TILE_TYPES[type] || TILE_TYPES[DEFAULT_TILE_TYPE];
}

// Construye grids de colisión, LOS y cobertura a partir de un grid de tipos
export function buildGrids(typeGrid, width, height) {
  const collisionGrid = [];
  const losMask = [];
  const coverGrid = [];
  const environmentVars = [];

  for (let y = 0; y < height; y += 1) {
    const rowCol = [];
    const rowLos = [];
    const rowCover = [];
    const rowEnv = [];
    for (let x = 0; x < width; x += 1) {
      const type = typeGrid[y][x];
      const def = tileDef(type);
      rowCol.push(def.walkable ? 0 : 1);
      rowLos.push(def.blocksLos ? 1 : 0);
      rowCover.push(def.cover ?? 0);
      rowEnv.push({ ...def.environment });
    }
    collisionGrid.push(rowCol);
    losMask.push(rowLos);
    coverGrid.push(rowCover);
    environmentVars.push(rowEnv);
  }

  return { collisionGrid, losMask, coverGrid, environmentVars };
}

// Construye un array RGBA a partir de un grid de tipos (con textura alternada)
export function typeGridToRgba(typeGrid, width, height) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = tileColor(typeGrid[y][x], x, y);
      const idx = (y * width + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    }
  }
  return rgba;
}

// Extrae listas de tiles especiales (obstacles, doors, covers, spawns)
export function extractFeatures(typeGrid, width, height) {
  const obstacles = [];
  const doors = [];
  const covers = [];
  const spawns = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const type = typeGrid[y][x];
      const def = tileDef(type);
      if (def.obstacle) {
        obstacles.push({ x, y, type, blocksLos: def.blocksLos, cover: def.cover ?? 0 });
      }
      if (type === "door") {
        doors.push({ id: `door_${x}_${y}`, type: "door", x, y, blocksVision: true, open: false });
      }
      if (type === "cover") {
        covers.push({ x, y });
      }
      if (def.spawn) {
        spawns.push({ kind: def.spawn, x, y });
      }
    }
  }

  return { obstacles, doors, covers, spawns };
}

// Movimiento entre casillas (compatible con core/index.js move)
export function moveTile(state, chunk, dx, dy) {
  const nextState = { ...state, player: { ...state.player }, logs: [...(state.logs || [])] };
  const nx = nextState.player.x + dx;
  const ny = nextState.player.y + dy;

  const size = chunk.size || chunk.width || (chunk.collisionGrid ? chunk.collisionGrid.length : 0);
  const collisionGrid = chunk.collisionGrid;
  const losMask = chunk.losMask;

  if (
    ny < 0 || ny >= size ||
    nx < 0 || nx >= size ||
    (collisionGrid && collisionGrid[ny] && collisionGrid[ny][nx] === 1)
  ) {
    nextState.logs.push({
      level: "WARN",
      code: "MOVE_BLOCKED",
      from: { x: nextState.player.x, y: nextState.player.y },
      to: { x: nx, y: ny },
      tick: nextState.tick || 0,
      seed: nextState.seed || 0,
      branchId: nextState.branchId || "main",
    });
    return nextState;
  }

  const env = chunk.environmentVars ? chunk.environmentVars[ny][nx] : { noiseMultiplier: 1, perceptionModifier: 0 };
  const baseNoise = 10;
  const effectiveNoise = baseNoise * (env.noiseMultiplier || 1);
  const effectivePerception = Math.max(1, 10 + (env.perceptionModifier || 0));

  nextState.player = { x: nx, y: ny };
  nextState.tick = (nextState.tick || 0) + 1;
  nextState.logs.push({
    level: "INFO",
    code: "MOVE_OK",
    to: { x: nx, y: ny },
    effectiveNoise,
    effectivePerception,
    tick: nextState.tick,
    seed: nextState.seed || 0,
    branchId: nextState.branchId || "main",
  });
  return nextState;
}

// Línea de visión simple (Bresenham) usando losMask del chunk
export function hasLineOfSightTile(chunk, from, to) {
  const losMask = chunk.losMask;
  if (!losMask) return true;
  let x0 = from.x;
  let y0 = from.y;
  const x1 = to.x;
  const y1 = to.y;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (!(x0 === x1 && y0 === y1)) {
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
    if (x0 === x1 && y0 === y1) break;
    if (losMask[y0] && losMask[y0][x0] === 1) return false;
  }
  return true;
}

// Constantes de tipo de casilla nombradas (para importación directa)
export const TILE_FLOOR = "floor";
export const TILE_WALL = "wall";
export const TILE_DOOR = "door";
export const TILE_COVER = "cover";
export const TILE_SPAWN = "spawn";
export const TILE_STAIRS = "stairs";
export const TILE_CHEST = "chest";
export const TILE_WATER = "water";
export const TILE_SHADOW = "shadow";
export const TILE_ECHO = "echo";
export const TILE_LIGHT = "light";
