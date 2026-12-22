import { compilePngToChunks, loadCorePngPalette } from './core-browser.js';

export const BIOMES = [
  { id: 'llano_seco', label: 'Llano Seco', baseNoise: 1.0, lightBias: 0.85, wetness: 0.05 },
  { id: 'ruinas_carcer', label: 'Ruinas Industriales', baseNoise: 1.25, lightBias: 0.55, wetness: 0.25 },
  { id: 'pantano_niebla', label: 'Pantano de Niebla', baseNoise: 1.45, lightBias: 0.35, wetness: 0.85 }
];

export const LOCATIONS = [
  { id: 'campamento', label: 'Campamento Perimetral', cx: 3, cy: 5, threat: 'Baja' },
  { id: 'callejon_eco', label: 'Callejón del Eco', cx: 8, cy: 8, threat: 'Media' },
  { id: 'almacen_sur', label: 'Almacén Sur', cx: 12, cy: 11, threat: 'Alta' }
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

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ];
}

export function generateWorldDraft({ seed, biomeId = 'llano_seco', branchId = 'world-draft', palette = loadCorePngPalette() }) {
  const size = palette.chunkSize || 16;
  const rng = mulberry32(Number(seed) || 1337);
  const biome = BIOMES.find((b) => b.id === biomeId) || BIOMES[0];
  const grid = Array.from({ length: size }, () => Array(size).fill('#C8C8C8'));

  for (let i = 0; i < size; i++) {
    grid[0][i] = '#1A1A1A';
    grid[size - 1][i] = '#1A1A1A';
    grid[i][0] = '#1A1A1A';
    grid[i][size - 1] = '#1A1A1A';
  }

  // Puertas de acceso perimetrales
  grid[0][Math.floor(size / 2)] = '#D97706';
  grid[size - 1][Math.floor(size / 2)] = '#D97706';

  // Muros interiores y cobertura procedural por semilla
  const wallCount = 8 + Math.floor(rng() * 10);
  for (let k = 0; k < wallCount; k++) {
    const x = 2 + Math.floor(rng() * (size - 4));
    const y = 2 + Math.floor(rng() * (size - 4));
    grid[y][x] = '#1A1A1A';
  }

  for (let k = 0; k < 14; k++) {
    const x = 1 + Math.floor(rng() * (size - 2));
    const y = 1 + Math.floor(rng() * (size - 2));
    if (grid[y][x] !== '#C8C8C8') continue;
    const roll = rng();
    if (roll < 0.25) grid[y][x] = '#8B5A2B';
    else if (roll < 0.5) grid[y][x] = '#6E6E6E';
    else if (roll < 0.72 && biome.wetness > 0.2) grid[y][x] = '#2563EB';
    else if (roll < 0.88) grid[y][x] = '#312E81';
    else grid[y][x] = '#A855F7';
  }

  // Foco de luz y puntos de locación
  const spotX = 2 + Math.floor(rng() * (size - 4));
  const spotY = 2 + Math.floor(rng() * (size - 4));
  grid[spotY][spotX] = '#FACC15';

  const locations = LOCATIONS.map((loc, idx) => {
    const lx = Math.min(size - 2, Math.max(1, (loc.cx + Math.floor((rng() - 0.5) * 4))));
    const ly = Math.min(size - 2, Math.max(1, (loc.cy + Math.floor((rng() - 0.5) * 4))));
    if (idx === 0) grid[ly][lx] = '#22C55E';
    return {
      ...loc,
      x: lx,
      y: ly,
      factionControl: rng() > 0.5 ? 'Carroñeros' : 'Milicia'
    };
  });

  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = hexToRgb(grid[y][x]);
      const i = (y * size + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }

  const compiled = compilePngToChunks({ width: size, height: size, rgba }, {
    palette,
    tick: 0,
    seed: Number(seed) || 1337,
    branchId
  });

  const chunk = compiled.chunks[0];
  let walkableCount = 0;
  let coverCount = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (chunk.collisionGrid[y][x] === 0) walkableCount += 1;
      if (chunk.coverGrid[y][x] > 0) coverCount += 1;
    }
  }

  return {
    seed: Number(seed) || 1337,
    rerollCount: 0,
    biome,
    branchId,
    grid,
    chunk,
    locations,
    warnings: compiled.coreWarnings,
    stats: {
      walkablePct: Math.round((walkableCount / (size * size)) * 100),
      coverTiles: coverCount,
      obstacles: chunk.obstacles.length
    }
  };
}

export function rerollWorldDraft(currentDraft, palette = loadCorePngPalette()) {
  const nextSeed = ((Number(currentDraft.seed) * 1664525 + 1013904223) >>> 0) % 999999 + 1;
  const nextDraft = generateWorldDraft({
    seed: nextSeed,
    biomeId: currentDraft.biome.id,
    branchId: `world-reroll-${nextSeed}`,
    palette
  });
  nextDraft.rerollCount = (currentDraft.rerollCount || 0) + 1;
  return nextDraft;
}