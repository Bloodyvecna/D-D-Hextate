// Adaptador de mundo estilo Azgaar's Fantasy Map Generator.
// Genera un mundo con biomas, clima, provincias y ciudades, y lo convierte
// al formato de tiles/chunks del juego (compatible con tile-system.js y pngChunkCodec.js).

import {
  tileDef, typeGridToRgba, buildGrids, extractFeatures,
  TILE_FLOOR, TILE_WALL, TILE_WATER, TILE_SHADOW, TILE_ECHO, TILE_LIGHT
} from './tile-system.js';

// ---------- RNG (mulberry32, igual que el resto del proyecto) ----------
function makeRng(seed) {
  let a = (Number(seed) >>> 0) || 777;
  return {
    next() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    chance(p = 0.5) { return this.next() <= Math.max(0, Math.min(1, Number(p) || 0)); },
    rollRange(min = 1, max = 6) {
      const lo = Math.ceil(Number(min));
      const hi = Math.floor(Number(max));
      if (hi <= lo) return lo;
      return lo + Math.floor(this.next() * (hi - lo + 1));
    },
    pick(items, fallback = null) {
      if (!Array.isArray(items) || items.length === 0) return fallback;
      return items[Math.floor(this.next() * items.length)] ?? fallback;
    },
    int(min, max) { return this.rollRange(min, max); }
  };
}

// ---------- Ruido simple tipo value noise (para heightmap y clima) ----------
function noise2d(rng, x, y, octaves = 4, persistence = 0.5, scale = 0.05) {
  let total = 0;
  let amplitude = 1;
  let frequency = scale;
  let maxValue = 0;
  for (let o = 0; o < octaves; o += 1) {
    const sampleX = x * frequency;
    const sampleY = y * frequency;
    const nx = (Math.sin(sampleX) * 12345 + Math.cos(sampleY) * 67890) % 1;
    const ny = (Math.cos(sampleX) * 54321 + Math.sin(sampleY) * 98765) % 1;
    const v = (Math.sin(nx * 10000) * 0.5 + Math.sin(ny * 10000) * 0.5 + 1) / 2;
    total += v * amplitude;
    maxValue += amplitude;
    amplitude *= persistence;
    frequency *= 2;
  }
  return total / maxValue;
}

// ---------- Biomas tipo RimWorld / Azgaar ----------
const BIOME_DEFS = {
  ocean: { id: 'ocean', color: [10, 40, 90], walkable: true, blocksLos: false, cover: 0, env: { light: 0.6, noiseMultiplier: 1.0, perceptionModifier: 0, wetness: 1.0 } },
  beach: { id: 'beach', color: [210, 200, 120], walkable: true, blocksLos: false, cover: 0, env: { light: 0.9, noiseMultiplier: 1.0, perceptionModifier: 0, wetness: 0.3 } },
  grassland: { id: 'grassland', color: [120, 180, 80], walkable: true, blocksLos: false, cover: 0, env: { light: 0.8, noiseMultiplier: 1.0, perceptionModifier: 0, wetness: 0.4 } },
  forest: { id: 'forest', color: [40, 100, 40], walkable: true, blocksLos: true, cover: 0.6, env: { light: 0.3, noiseMultiplier: 0.8, perceptionModifier: -1, wetness: 0.6 } },
  jungle: { id: 'jungle', color: [30, 120, 60], walkable: true, blocksLos: true, cover: 0.8, env: { light: 0.2, noiseMultiplier: 0.7, perceptionModifier: -2, wetness: 0.9 } },
  desert: { id: 'desert', color: [210, 190, 100], walkable: true, blocksLos: false, cover: 0, env: { light: 1.0, noiseMultiplier: 1.2, perceptionModifier: 1, wetness: 0.0 } },
  tundra: { id: 'tundra', color: [160, 170, 180], walkable: true, blocksLos: false, cover: 0.1, env: { light: 0.7, noiseMultiplier: 1.1, perceptionModifier: 0, wetness: 0.2 } },
  snow: { id: 'snow', color: [220, 230, 240], walkable: true, blocksLos: false, cover: 0, env: { light: 1.0, noiseMultiplier: 1.0, perceptionModifier: 0, wetness: 0.1 } },
  mountain: { id: 'mountain', color: [90, 90, 100], walkable: false, blocksLos: true, cover: 1.0, env: { light: 0.8, noiseMultiplier: 1.0, perceptionModifier: 0, wetness: 0.1 } },
  swamp: { id: 'swamp', color: [60, 100, 80], walkable: true, blocksLos: false, cover: 0.3, env: { light: 0.4, noiseMultiplier: 1.4, perceptionModifier: 1, wetness: 1.0 } },
};

function pickBiome(temp, prec, height, rng) {
  // Azgaar-style biome selection by temperature, precipitation, and height
  if (height < 0.05) return 'ocean';
  if (height < 0.08) return 'beach';
  if (height > 0.75) return 'mountain';

  const cold = temp < 0.25;
  const cool = temp >= 0.25 && temp < 0.5;
  const warm = temp >= 0.5 && temp < 0.75;
  const hot = temp >= 0.75;

  const dry = prec < 0.3;
  const moderate = prec >= 0.3 && prec < 0.6;
  const wet = prec >= 0.6;

  if (cold) {
    if (wet) return 'snow';
    if (moderate) return 'tundra';
    return 'snow';
  }
  if (cool) {
    if (wet) return 'forest';
    if (moderate) return 'grassland';
    return 'tundra';
  }
  if (warm) {
    if (wet) return 'jungle';
    if (moderate) return 'forest';
    if (dry) return 'grassland';
    return 'forest';
  }
  // hot
  if (wet) return 'jungle';
  if (moderate) return 'grassland';
  return 'desert';
}

// ---------- Generación de mundo estilo Azgaar ----------
export function generateAzgaarWorld(options = {}) {
  const seed = (Number(options.seed ?? 1337) >>> 0) || 1337;
  const branchId = String(options.branchId || 'azgaar-' + seed);
  const rng = makeRng(seed);

  const width = Math.max(8, Math.min(128, Number(options.width ?? 48)));
  const height = Math.max(8, Math.min(128, Number(options.height ?? 48)));
  const cellCount = Math.max(4, Math.min(64, Number(options.cells ?? 16)));

  // 1. Puntos semilla en lattice con jitter (estilo Azgaar Lattice.placePoints)
  const spacingX = width / Math.sqrt(cellCount * (width / height));
  const spacingY = height / Math.sqrt(cellCount * (height / width));
  const points = [];
  for (let cy = 0; cy < Math.sqrt(cellCount * (height / width)); cy += 1) {
    for (let cx = 0; cx < Math.sqrt(cellCount * (width / height)); cx += 1) {
      const px = (cx + 0.5) * spacingX + rng.next() * spacingX * 0.6 - spacingX * 0.3;
      const py = (cy + 0.5) * spacingY + rng.next() * spacingY * 0.6 - spacingY * 0.3;
      points.push({ x: Math.max(1, Math.min(width - 2, px)), y: Math.max(1, Math.min(height - 2, py)) });
    }
  }

  // 2. Asignar cada celda de la grid al punto más cercano (Voronoi discreto)
  const cellOwner = new Int32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let best = 0;
      let bestDist = Infinity;
      for (let i = 0; i < points.length; i += 1) {
        const dx = x - points[i].x;
        const dy = y - points[i].y;
        const d = dx * dx + dy * dy;
        if (d < bestDist) { bestDist = d; best = i; }
      }
      cellOwner[y * width + x] = best;
    }
  }

  // 3. Heightmap por punto semilla + interpolación
  const pointHeights = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 1) {
    pointHeights[i] = noise2d(rng, points[i].x * 0.1, points[i].y * 0.1, 3, 0.5, 0.5);
  }

  // Normalizar heights a [0, 1]
  let hMin = Infinity, hMax = -Infinity;
  for (let i = 0; i < points.length; i += 1) {
    if (pointHeights[i] < hMin) hMin = pointHeights[i];
    if (pointHeights[i] > hMax) hMax = pointHeights[i];
  }
  const hRange = hMax - hMin || 1;
  for (let i = 0; i < points.length; i += 1) {
    pointHeights[i] = (pointHeights[i] - hMin) / hRange;
  }

  // 4. Clima por punto: temperatura (latitud), precipitación (viento/corrientes)
  const pointTemp = new Float32Array(points.length);
  const pointPrec = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 1) {
    const lat = points[i].y / height; // 0 = norte (frío), 1 = sur (cálido) en hemisferio sur
    // Temperatura: más cálido hacia el sur (latitud alta en este sistema simplificado)
    pointTemp[i] = 0.3 + lat * 0.6 + noise2d(rng, points[i].x * 0.02, points[i].y * 0.02, 2, 0.5, 0.1) * 0.2;
    pointTemp[i] = Math.max(0, Math.min(1, pointTemp[i]));
    // Precipitación: ruido + proximidad al océano
    pointPrec[i] = noise2d(rng, points[i].x * 0.03, points[i].y * 0.03 + 1000, 3, 0.5, 0.1);
    pointPrec[i] = Math.max(0, Math.min(1, pointPrec[i]));
  }

  // 5. Bioma por punto
  const pointBiome = new Array(points.length);
  for (let i = 0; i < points.length; i += 1) {
    pointBiome[i] = pickBiome(pointTemp[i], pointPrec[i], pointHeights[i], rng);
  }

  // 6. Construir grid de tipos de casilla
  const typeGrid = Array.from({ length: height }, () => Array(width).fill('grassland'));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const owner = cellOwner[y * width + x];
      typeGrid[y][x] = pointBiome[owner];
    }
  }

  // 7. Provincias: agrupar celdas del mismo bioma vecinas (flood fill simplificado por punto)
  const provinces = new Array(points.length);
  for (let i = 0; i < points.length; i += 1) {
    provinces[i] = {
      id: `province_${i}`,
      biome: pointBiome[i],
      center: { x: points[i].x, y: points[i].y },
      temperature: pointTemp[i],
      precipitation: pointPrec[i],
      height: pointHeights[i],
      cells: 0
    };
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const owner = cellOwner[y * width + x];
      provinces[owner].cells += 1;
    }
  }

  // 8. Burgs (ciudades): 1-2 por provincia grande, en celdas de tierra
  const burgs = [];
  for (let i = 0; i < provinces.length; i += 1) {
    const p = provinces[i];
    if (p.cells < 20) continue;
    const burgCount = p.cells > 100 ? 2 : 1;
    for (let b = 0; b < burgCount; b += 1) {
      // Buscar celda de tierra cerca del centro
      let placed = false;
      for (let attempt = 0; attempt < 50 && !placed; attempt += 1) {
        const bx = Math.max(1, Math.min(width - 2, Math.floor(p.center.x + (rng.next() - 0.5) * 8)));
        const by = Math.max(1, Math.min(height - 2, Math.floor(p.center.y + (rng.next() - 0.5) * 8)));
        const btype = typeGrid[by][bx];
        if (btype !== 'ocean' && btype !== 'mountain') {
          typeGrid[by][bx] = 'spawn'; // marcar como ciudad/spawn
          burgs.push({ id: `burg_${burgs.length}`, x: bx, y: by, province: p.id, name: `Burg ${burgs.length + 1}` });
          placed = true;
        }
      }
    }
  }

  // 9. Convertir a formato de chunks del juego
  const size = Math.max(width, height); // usar el mayor como chunk size para simplicidad
  // Ajustar typeGrid a size x size
  const squareGrid = Array.from({ length: size }, () => Array(size).fill('grassland'));
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (y < height && x < width) squareGrid[y][x] = typeGrid[y][x];
    }
  }

  const rgba = typeGridToRgba(squareGrid, size, size);
  const { collisionGrid, losMask, coverGrid, environmentVars } = buildGrids(squareGrid, size, size);
  const { obstacles, doors, covers, spawns } = extractFeatures(squareGrid, size, size);

  const chunk = {
    id: 'chunk_0_0',
    coords: { cx: 0, cy: 0 },
    size,
    tiles: squareGrid.map((row) => row.map((t) => tileDef(t).id)),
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
    schemaVersion: 1,
    seed,
    branchId,
    width: size,
    height: size,
    grid: squareGrid,
    chunk,
    points,
    provinces,
    burgs,
    locations: burgs.map((b, idx) => ({
      id: b.id,
      label: b.name,
      x: b.x,
      y: b.y,
      threat: idx === 0 ? 'Baja' : 'Media',
      factionControl: rng.chance(0.5) ? 'Colonos' : 'Milicia'
    })),
    warnings: [],
    stats: {
      walkablePct: Math.round((walkableCount / (size * size)) * 100),
      coverTiles: coverCount,
      obstacles: chunk.obstacles.length,
      provinces: provinces.length,
      burgs: burgs.length,
    },
    type: 'azgaar'
  };
}

export { BIOME_DEFS, pickBiome, makeRng, noise2d };
