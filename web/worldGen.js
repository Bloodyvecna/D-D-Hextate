import { loadCorePngPalette, compilePngToChunks } from './core-browser.js';
import {
  tileDef, tileColor, typeGridToRgba, buildGrids, extractFeatures,
  TILE_FLOOR, TILE_WALL, TILE_DOOR, TILE_COVER, TILE_SPAWN,
} from './tile-system.js';

export const BIOMES = [
  { id: 'llano_seco', label: 'Llano Seco', baseNoise: 1.0, lightBias: 0.85, wetness: 0.05 },
  { id: 'ruinas_carcer', label: 'Ruinas Industriales', baseNoise: 1.25, lightBias: 0.55, wetness: 0.25 },
  { id: 'pantano_niebla', label: 'Pantano de Niebla', baseNoise: 1.45, lightBias: 0.35, wetness: 0.85 },
  { id: 'mazmorra', label: 'Mazmorra', baseNoise: 1.1, lightBias: 0.4, wetness: 0.1 },
];

export const LOCATIONS = [
  { id: 'campamento', label: 'Campamento Perimetral', cx: 3, cy: 5, threat: 'Baja' },
  { id: 'callejon_eco', label: 'Callejón del Eco', cx: 8, cy: 8, threat: 'Media' },
  { id: 'almacen_sur', label: 'Almacén Sur', cx: 12, cy: 11, threat: 'Alta' },
];

const TILE_LABELS = {
  [TILE_FLOOR]: 'Suelo',
  [TILE_WALL]: 'Muro',
  [TILE_DOOR]: 'Puerta',
  [TILE_COVER]: 'Cobertura',
  [TILE_SPAWN]: 'Spawn',
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateWorldDraft({ seed, biomeId = 'llano_seco', branchId = 'world-draft', palette = loadCorePngPalette() }) {
  const size = palette.chunkSize || 16;
  const rng = mulberry32(Number(seed) || 1337);
  const biome = BIOMES.find((b) => b.id === biomeId) || BIOMES[0];

  // Grid de tipos de casilla (sistema de casillas unificado)
  const typeGrid = Array.from({ length: size }, () => Array(size).fill(TILE_FLOOR));

  // Bordes de muro
  for (let i = 0; i < size; i += 1) {
    typeGrid[0][i] = TILE_WALL;
    typeGrid[size - 1][i] = TILE_WALL;
    typeGrid[i][0] = TILE_WALL;
    typeGrid[i][size - 1] = TILE_WALL;
  }

  // Puertas de acceso perimetrales
  typeGrid[0][Math.floor(size / 2)] = TILE_DOOR;
  typeGrid[size - 1][Math.floor(size / 2)] = TILE_DOOR;

  // Muros interiores procedurals por semilla
  const wallCount = 8 + Math.floor(rng() * 10);
  for (let k = 0; k < wallCount; k += 1) {
    const x = 2 + Math.floor(rng() * (size - 4));
    const y = 2 + Math.floor(rng() * (size - 4));
    typeGrid[y][x] = TILE_WALL;
  }

  // Cobertura y elementos procedurals
  for (let k = 0; k < 14; k += 1) {
    const x = 1 + Math.floor(rng() * (size - 2));
    const y = 1 + Math.floor(rng() * (size - 2));
    if (typeGrid[y][x] !== TILE_FLOOR) continue;
    const roll = rng();
    if (roll < 0.25) typeGrid[y][x] = 'cover'; // barricada -> cobertura
    else if (roll < 0.5) typeGrid[y][x] = 'debris'; // escombros -> cobertura
    else if (roll < 0.72 && biome.wetness > 0.2) typeGrid[y][x] = 'water';
    else if (roll < 0.88) typeGrid[y][x] = 'shadow';
    else typeGrid[y][x] = 'echo';
  }

  // Foco de luz y puntos de locación
  const spotX = 2 + Math.floor(rng() * (size - 4));
  const spotY = 2 + Math.floor(rng() * (size - 4));
  typeGrid[spotY][spotX] = 'light';

  const locations = LOCATIONS.map((loc, idx) => {
    const lx = Math.min(size - 2, Math.max(1, (loc.cx + Math.floor((rng() - 0.5) * 4))));
    const ly = Math.min(size - 2, Math.max(1, (loc.cy + Math.floor((rng() - 0.5) * 4))));
    if (idx === 0) typeGrid[ly][lx] = TILE_SPAWN;
    return {
      ...loc,
      x: lx,
      y: ly,
      factionControl: rng() > 0.5 ? 'Carroñeros' : 'Milicia',
    };
  });

  // Construir RGBA y grids del sistema de casillas
  const rgba = typeGridToRgba(typeGrid, size, size);
  const { collisionGrid, losMask, coverGrid, environmentVars } = buildGrids(typeGrid, size, size);
  const { obstacles, doors, covers, spawns } = extractFeatures(typeGrid, size, size);

  // Chunk compatible con el formato esperado por el core y el juego
  const chunk = {
    id: 'chunk_0_0',
    coords: { cx: 0, cy: 0 },
    size,
    tiles: typeGrid.map((row) => row.map((t) => tileDef(t).id)),
    collisionGrid,
    losMask,
    coverGrid,
    environmentVars,
    obstacles,
    spawns,
  };

  let walkableCount = 0;
  let coverCount = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (collisionGrid[y][x] === 0) walkableCount += 1;
      if (coverGrid[y][x] > 0) coverCount += 1;
    }
  }

  return {
    seed: Number(seed) || 1337,
    rerollCount: 0,
    biome,
    branchId,
    grid: typeGrid, // ahora es grid de tipos de casilla
    chunk,
    locations,
    warnings: [],
    stats: {
      walkablePct: Math.round((walkableCount / (size * size)) * 100),
      coverTiles: coverCount,
      obstacles: chunk.obstacles.length,
    },
  };
}

export function rerollWorldDraft(currentDraft, palette = loadCorePngPalette()) {
  const nextSeed = ((Number(currentDraft.seed) * 1664525 + 1013904223) >>> 0) % 999999 + 1;
  const nextDraft = generateWorldDraft({
    seed: nextSeed,
    biomeId: currentDraft.biome.id,
    branchId: `world-reroll-${nextSeed}`,
    palette,
  });
  nextDraft.rerollCount = (currentDraft.rerollCount || 0) + 1;
  return nextDraft;
}
