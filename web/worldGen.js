import { loadCorePngPalette, compilePngToChunks } from './core-browser.js';
import { chunkFromTypeGrid, drawChunkToCanvas, serializeChunk } from './chunk-engine.js';
import { generateAzgaarWorld } from './azgaar-world.js';

export const BIOMES = [
  { id: 'llano_seco', label: 'Llano Seco', baseNoise: 1.0, lightBias: 0.85, wetness: 0.05 },
  { id: 'ruinas_carcer', label: 'Ruinas Industriales', baseNoise: 1.25, lightBias: 0.55, wetness: 0.25 },
  { id: 'pantano_niebla', label: 'Pantano de Niebla', baseNoise: 1.45, lightBias: 0.35, wetness: 0.85 },
  { id: 'mazmorra', label: 'Mazmorra', baseNoise: 1.1, lightBias: 0.4, wetness: 0.1 },
  { id: 'azgaar', label: 'Mundo (Azgaar)', baseNoise: 1.0, lightBias: 0.5, wetness: 0.5 },
];

export const LOCATIONS = [
  { id: 'campamento', label: 'Campamento Perimetral', cx: 3, cy: 5, threat: 'Baja' },
  { id: 'callejon_eco', label: 'Callejón del Eco', cx: 8, cy: 8, threat: 'Media' },
  { id: 'almacen_sur', label: 'Almacén Sur', cx: 12, cy: 11, threat: 'Alta' },
];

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

function generateClassicDraft({ seed, biomeId, branchId, palette, size = 16 }) {
  const rng = mulberry32(Number(seed) || 1337);
  const biome = BIOMES.find((b) => b.id === biomeId) || BIOMES[0];

  // Grid de tipos de casilla (sistema de casillas unificado)
  const typeGrid = Array.from({ length: size }, () => Array(size).fill('floor'));

  // Bordes de muro
  for (let i = 0; i < size; i += 1) {
    typeGrid[0][i] = 'wall';
    typeGrid[size - 1][i] = 'wall';
    typeGrid[i][0] = 'wall';
    typeGrid[i][size - 1] = 'wall';
  }

  // Puertas de acceso perimetrales
  typeGrid[0][Math.floor(size / 2)] = 'door';
  typeGrid[size - 1][Math.floor(size / 2)] = 'door';

  // Muros interiores procedurals por semilla
  const wallCount = 8 + Math.floor(rng() * 10);
  for (let k = 0; k < wallCount; k += 1) {
    const x = 2 + Math.floor(rng() * (size - 4));
    const y = 2 + Math.floor(rng() * (size - 4));
    typeGrid[y][x] = 'wall';
  }

  // Cobertura y elementos procedurals
  for (let k = 0; k < 14; k += 1) {
    const x = 1 + Math.floor(rng() * (size - 2));
    const y = 1 + Math.floor(rng() * (size - 2));
    if (typeGrid[y][x] !== 'floor') continue;
    const roll = rng();
    if (roll < 0.25) typeGrid[y][x] = 'cover';
    else if (roll < 0.5) typeGrid[y][x] = 'cover';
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
    if (idx === 0) typeGrid[ly][lx] = 'spawn';
    return {
      ...loc,
      x: lx,
      y: ly,
      factionControl: rng() > 0.5 ? 'Carroñeros' : 'Milicia',
    };
  });

  const chunk = chunkFromTypeGrid(`chunk_0_0`, 0, 0, typeGrid);

  let walkableCount = 0;
  let coverCount = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (chunk.collisionGrid[y][x] === 0) walkableCount += 1;
      if (chunk.coverGrid[y][x] > 0) coverCount += 1;
    }
  }

  return {
    seed: Number(seed) || 1337,
    rerollCount: 0,
    biome,
    branchId,
    grid: typeGrid,
    chunk,
    locations,
    warnings: [],
    stats: {
      walkablePct: Math.round((walkableCount / (size * size)) * 100),
      coverTiles: coverCount,
      obstacles: chunk.obstacles.length,
    },
    type: 'classic'
  };
}

export function generateWorldDraft({ seed, biomeId = 'llano_seco', branchId = 'world-draft', palette = loadCorePngPalette(), size = 16 }) {
  if (biomeId === 'azgaar') {
    const azgaar = generateAzgaarWorld({ seed, branchId, width: size, height: size });
    return {
      seed: azgaar.seed,
      rerollCount: 0,
      biome: { id: 'azgaar', label: 'Mundo (Azgaar)', baseNoise: 1.0, lightBias: 0.5, wetness: 0.5 },
      branchId: azgaar.branchId,
      grid: azgaar.grid,
      chunk: chunkFromTypeGrid(`chunk_0_0`, 0, 0, azgaar.grid),
      locations: azgaar.locations,
      warnings: azgaar.warnings,
      stats: azgaar.stats,
      type: 'azgaar',
      provinces: azgaar.provinces,
      burgs: azgaar.burgs,
    };
  }
  return generateClassicDraft({ seed, biomeId, branchId, palette, size });
}

export function rerollWorldDraft(currentDraft, palette = loadCorePngPalette()) {
  const nextSeed = ((Number(currentDraft.seed) * 1664525 + 1013904223) >>> 0) % 999999 + 1;
  const nextDraft = generateWorldDraft({
    seed: nextSeed,
    biomeId: currentDraft.biome?.id || 'llano_seco',
    branchId: `world-reroll-${nextSeed}`,
    palette,
    size: currentDraft.chunk?.size || 16,
  });
  nextDraft.rerollCount = (currentDraft.rerollCount || 0) + 1;
  return nextDraft;
}

export { serializeChunk };
