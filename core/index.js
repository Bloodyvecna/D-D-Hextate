import { compilePngToChunks, loadCorePngPalette } from './engine/pngChunkCodec.js';

export { compilePngToChunks, loadCorePngPalette };

export function hasLineOfSight(chunk, from, to) {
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
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
    if (x0 === x1 && y0 === y1) break;
    if (chunk.losMask[y0]?.[x0] === 1) return false;
  }
  return true;
}

export function move(state, chunk, dx, dy) {
  const nextState = structuredClone(state);
  const nx = nextState.player.x + dx;
  const ny = nextState.player.y + dy;

  if (
    ny < 0 || ny >= chunk.size ||
    nx < 0 || nx >= chunk.size ||
    chunk.collisionGrid[ny][nx] === 1
  ) {
    nextState.logs.push({
      level: 'WARN',
      code: 'MOVE_BLOCKED',
      from: { x: nextState.player.x, y: nextState.player.y },
      to: { x: nx, y: ny },
      tick: nextState.tick,
      seed: nextState.seed,
      branchId: nextState.branchId
    });
    return nextState;
  }

  const env = chunk.environmentVars[ny][nx];
  const baseNoise = 10;
  const effectiveNoise = baseNoise * env.noiseMultiplier;
  const effectivePerception = Math.max(1, 10 + env.perceptionModifier);

  nextState.player = { x: nx, y: ny };
  nextState.tick += 1;
  nextState.logs.push({
    level: 'INFO',
    code: 'MOVE_OK',
    to: { x: nx, y: ny },
    effectiveNoise,
    effectivePerception,
    tick: nextState.tick,
    seed: nextState.seed,
    branchId: nextState.branchId
  });
  return nextState;
}

export function loadChunkFromPngBuffer(pngBuffer, context = {}, palette = loadCorePngPalette()) {
  const compiled = compilePngToChunks(pngBuffer, { ...context, palette });
  return {
    ...compiled,
    source: 'core-vanilla-png'
  };
}