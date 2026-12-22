// Motor de tiles y chunks unificado para el navegador.
// Compatible con tile-system.js, worldGen.js y azgaar-world.js.
// Proporciona creación, consulta, movimiento y línea de visión sobre chunks.

import {
  tileDef, tileColor, buildGrids, typeGridToRgba, extractFeatures,
  TILE_TYPES, DEFAULT_TILE_TYPE, rgbaToTileType
} from './tile-system.js';

// ---------- Tipos de chunk ----------
export function createEmptyChunk(id, cx, cy, size = 16) {
  const typeGrid = Array.from({ length: size }, () => Array(size).fill('floor'));
  const { collisionGrid, losMask, coverGrid, environmentVars } = buildGrids(typeGrid, size, size);
  const { obstacles, doors, covers, spawns } = extractFeatures(typeGrid, size, size);

  return {
    id,
    coords: { cx, cy },
    size,
    tiles: typeGrid.map((row) => row.map((t) => tileDef(t).id)),
    collisionGrid,
    losMask,
    coverGrid,
    environmentVars,
    obstacles,
    doors,
    covers,
    spawns,
    typeGrid
  };
}

// Crear chunk desde un grid de tipos de casilla
export function chunkFromTypeGrid(id, cx, cy, typeGrid) {
  const size = typeGrid.length;
  const width = typeGrid[0]?.length ?? size;
  const { collisionGrid, losMask, coverGrid, environmentVars } = buildGrids(typeGrid, size, width);
  const { obstacles, doors, covers, spawns } = extractFeatures(typeGrid, size, width);
  const tiles = typeGrid.map((row) => row.map((t) => tileDef(t).id));

  return {
    id,
    coords: { cx, cy },
    size,
    width,
    height: size,
    tiles,
    collisionGrid,
    losMask,
    coverGrid,
    environmentVars,
    obstacles,
    doors,
    covers,
    spawns,
    typeGrid
  };
}

// Crear chunk desde un objeto { width, height, rgba } (ej. PNG importado)
export function chunkFromRgba(id, cx, cy, { width, height, rgba }) {
  const typeGrid = Array.from({ length: height }, () => Array(width).fill('floor'));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      typeGrid[y][x] = rgbaToTileType(rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3]);
    }
  }
  return chunkFromTypeGrid(id, cx, cy, typeGrid);
}

// ---------- Consulta de casillas ----------
export function getTile(chunk, x, y) {
  if (!chunk.typeGrid) return null;
  if (y < 0 || y >= chunk.typeGrid.length || x < 0 || x >= (chunk.typeGrid[0]?.length ?? 0)) return null;
  return chunk.typeGrid[y][x];
}

export function setTile(chunk, x, y, type) {
  if (!chunk.typeGrid) return false;
  if (y < 0 || y >= chunk.typeGrid.length || x < 0 || x >= (chunk.typeGrid[0]?.length ?? 0)) return false;
  chunk.typeGrid[y][x] = type;
  const def = tileDef(type);
  chunk.tiles[y][x] = def.id;
  chunk.collisionGrid[y][x] = def.walkable ? 0 : 1;
  chunk.losMask[y][x] = def.blocksLos ? 1 : 0;
  chunk.coverGrid[y][x] = def.cover ?? 0;
  chunk.environmentVars[y][x] = { ...def.environment };
  return true;
}

export function isWalkable(chunk, x, y) {
  const t = getTile(chunk, x, y);
  if (!t) return false;
  return tileDef(t).walkable === true;
}

export function blocksLos(chunk, x, y) {
  const t = getTile(chunk, x, y);
  if (!t) return true;
  return tileDef(t).blocksLos === true;
}

// ---------- Movimiento ----------
export function movePlayer(state, chunk, dx, dy) {
  const next = {
    ...state,
    player: { ...state.player },
    logs: [...(state.logs || [])]
  };
  const nx = next.player.x + dx;
  const ny = next.player.y + dy;
  const size = chunk.size;

  if (
    ny < 0 || ny >= size ||
    nx < 0 || nx >= size ||
    !isWalkable(chunk, nx, ny)
  ) {
    next.logs.push({
      level: 'WARN',
      code: 'MOVE_BLOCKED',
      from: { x: next.player.x, y: next.player.y },
      to: { x: nx, y: ny },
      tick: next.tick || 0,
      seed: next.seed || 0,
      branchId: next.branchId || 'main'
    });
    return next;
  }

  const env = chunk.environmentVars[ny][nx] || { noiseMultiplier: 1, perceptionModifier: 0 };
  const baseNoise = 10;
  const effectiveNoise = baseNoise * (env.noiseMultiplier || 1);
  const effectivePerception = Math.max(1, 10 + (env.perceptionModifier || 0));

  next.player = { x: nx, y: ny };
  next.tick = (next.tick || 0) + 1;
  next.logs.push({
    level: 'INFO',
    code: 'MOVE_OK',
    to: { x: nx, y: ny },
    effectiveNoise,
    effectivePerception,
    tick: next.tick,
    seed: next.seed || 0,
    branchId: next.branchId || 'main'
  });
  return next;
}

// ---------- Línea de visión (Bresenham) ----------
export function hasLineOfSight(chunk, from, to) {
  const losMask = chunk.losMask;
  if (!losMask) return true;
  const size = chunk.size;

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
    if (x0 < 0 || x0 >= size || y0 < 0 || y0 >= size) return false;
    if (losMask[y0] && losMask[y0][x0] === 1) return false;
  }
  return true;
}

// ---------- Serialización (guardado/carga) ----------
export function serializeChunk(chunk) {
  return {
    id: chunk.id,
    coords: chunk.coords,
    size: chunk.size,
    width: chunk.width,
    height: chunk.height,
    tiles: chunk.tiles,
    collisionGrid: chunk.collisionGrid,
    losMask: chunk.losMask,
    coverGrid: chunk.coverGrid,
    environmentVars: chunk.environmentVars,
    obstacles: chunk.obstacles,
    doors: chunk.doors,
    covers: chunk.covers,
    spawns: chunk.spawns,
    typeGrid: chunk.typeGrid
  };
}

export function deserializeChunk(data) {
  const chunk = {
    id: data.id,
    coords: data.coords || { cx: 0, cy: 0 },
    size: data.size || 16,
    width: data.width || data.size || 16,
    height: data.height || data.size || 16,
    tiles: data.tiles,
    collisionGrid: data.collisionGrid,
    losMask: data.losMask,
    coverGrid: data.coverGrid,
    environmentVars: data.environmentVars,
    obstacles: data.obstacles || [],
    doors: data.doors || [],
    covers: data.covers || [],
    spawns: data.spawns || [],
    typeGrid: data.typeGrid
  };
  return chunk;
}

// ---------- Renderizado a canvas ----------
export function drawChunkToCanvas(canvas, chunk, options = {}) {
  const ctx = canvas.getContext('2d');
  const size = chunk.size;
  const cell = canvas.width / size;
  const { playerPos = null, selectedLoc = null, highlightColor = '#fbbf24' } = options;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const type = chunk.typeGrid ? chunk.typeGrid[y][x] : chunk.tiles[y][x];
      const [r, g, b, a] = tileColor(type, x, y);
      ctx.fillStyle = `rgba(${r},${g},${b},${a / 255})`;
      ctx.fillRect(x * cell, y * cell, cell, cell);
      ctx.strokeStyle = 'rgba(0,0,0,0.2)';
      ctx.strokeRect(x * cell, y * cell, cell, cell);
    }
  }

  // Dibujar ubicaciones / spawns
  const locs = options.locations || [];
  for (const loc of locs) {
    const active = selectedLoc && selectedLoc.id === loc.id;
    ctx.strokeStyle = active ? highlightColor : '#ffffff';
    ctx.lineWidth = active ? 3 : 1.5;
    ctx.strokeRect(loc.x * cell + 2, loc.y * cell + 2, cell - 4, cell - 4);
  }

  // Dibujar jugador
  if (playerPos) {
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc((playerPos.x + 0.5) * cell, (playerPos.y + 0.5) * cell, cell * 0.34, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------- Exportar chunk a PNG (canvas.toBlob, sin Node) ----------
export async function chunkToPngBlob(chunk, mimeType = 'image/png') {
  const canvas = document.createElement('canvas');
  canvas.width = chunk.size;
  canvas.height = chunk.size;
  drawChunkToCanvas(canvas, chunk);
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType));
}

export { TILE_TYPES, DEFAULT_TILE_TYPE, tileDef, tileColor };
