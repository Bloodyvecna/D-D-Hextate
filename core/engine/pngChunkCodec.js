import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PALETTE_PATH = path.resolve(__dirname, '../data/png_palette.json');
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function loadCorePngPalette(palettePath = DEFAULT_PALETTE_PATH) {
  const raw = fs.readFileSync(palettePath, 'utf8');
  return JSON.parse(raw);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePngBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('decodePngBuffer expects a Node Buffer.');
  }
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature.');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      throw new Error(`Truncated PNG chunk: ${type}`);
    }
    const data = buffer.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data.readUInt8(8);
      colorType = data.readUInt8(9);
      const compression = data.readUInt8(10);
      const filter = data.readUInt8(11);
      const interlace = data.readUInt8(12);
      if (bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0) {
        throw new Error(`Unsupported PNG IHDR parameters (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}).`);
      }
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) {
    throw new Error('PNG missing IHDR or IDAT data.');
  }

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : null;
  if (!channels) {
    throw new Error(`Unsupported PNG colorType=${colorType}; expected RGB (2) or RGBA (6).`);
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const expectedSize = height * (stride + 1);
  if (inflated.length < expectedSize) {
    throw new Error('Inflated PNG pixel buffer is smaller than expected.');
  }

  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    const filterType = inflated[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const row = new Uint8Array(stride);

    for (let i = 0; i < stride; i++) {
      const rawByte = inflated[rowStart + i];
      const a = i >= channels ? row[i - channels] : 0;
      const b = prevRow[i];
      const c = i >= channels ? prevRow[i - channels] : 0;

      if (filterType === 0) row[i] = rawByte;
      else if (filterType === 1) row[i] = (rawByte + a) & 0xff;
      else if (filterType === 2) row[i] = (rawByte + b) & 0xff;
      else if (filterType === 3) row[i] = (rawByte + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) row[i] = (rawByte + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG scanline filter: ${filterType}`);
    }

    for (let x = 0; x < width; x++) {
      const srcIdx = x * channels;
      const dstIdx = (y * width + x) * 4;
      rgba[dstIdx] = row[srcIdx];
      rgba[dstIdx + 1] = row[srcIdx + 1];
      rgba[dstIdx + 2] = row[srcIdx + 2];
      rgba[dstIdx + 3] = channels === 4 ? row[srcIdx + 3] : 255;
    }

    prevRow.set(row);
  }

  return { width, height, rgba };
}

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

function buildCoreWarning({ code, level = 'WARN', message, tick, seed, branchId, seq, meta = {} }) {
  return {
    eventId: `core_png_${branchId}_${seed}_${tick}_${seq}`,
    code,
    level,
    tick,
    seed,
    branchId,
    message,
    ...meta
  };
}

export function compilePngToChunks(input, options = {}) {
  const palette = options.palette || loadCorePngPalette();
  const chunkSize = Number.isInteger(palette.chunkSize) && palette.chunkSize > 0 ? palette.chunkSize : 16;
  const tick = Number.isFinite(options.tick) ? options.tick : 0;
  const seed = Number.isFinite(options.seed) ? options.seed : 0;
  const branchId = options.branchId || 'main';

  const decoded = Buffer.isBuffer(input)
    ? decodePngBuffer(input)
    : input && typeof input.width === 'number' && typeof input.height === 'number' && input.rgba
      ? input
      : null;

  if (!decoded) {
    throw new TypeError('compilePngToChunks expects a PNG Buffer or { width, height, rgba } object.');
  }

  const { width, height, rgba } = decoded;
  if (width % chunkSize !== 0 || height % chunkSize !== 0 || width <= 0 || height <= 0) {
    throw new Error(`PNG dimensions (${width}x${height}) must be positive integer multiples of ${chunkSize}.`);
  }

  const colorMap = new Map(
    Object.entries(palette.colors || {}).map(([hex, def]) => [hex.toUpperCase(), def])
  );
  const fallbackDef = palette.defaultTile;

  const chunksX = width / chunkSize;
  const chunksY = height / chunkSize;
  const chunks = [];
  const coreWarnings = [];
  let warnSeq = 0;

  for (let cy = 0; cy < chunksY; cy++) {
    for (let cx = 0; cx < chunksX; cx++) {
      const chunkId = `chunk_${cx}_${cy}`;
      const tiles = [];
      const collisionGrid = [];
      const losMask = [];
      const coverGrid = [];
      const obstacles = [];
      const spawns = [];
      const environmentVars = [];

      for (let ly = 0; ly < chunkSize; ly++) {
        const gy = cy * chunkSize + ly;
        const rowTiles = [];
        const rowCollision = [];
        const rowLos = [];
        const rowCover = [];
        const rowEnv = [];

        for (let lx = 0; lx < chunkSize; lx++) {
          const gx = cx * chunkSize + lx;
          const idx = (gy * width + gx) * 4;
          const r = rgba[idx];
          const g = rgba[idx + 1];
          const b = rgba[idx + 2];
          const a = rgba[idx + 3];
          const hex = rgbToHex(r, g, b);

          let def = colorMap.get(hex);
          if (!def) {
            def = fallbackDef;
            warnSeq += 1;
            coreWarnings.push(buildCoreWarning({
              code: 'UNKNOWN_PALETTE_COLOR',
              tick,
              seed,
              branchId,
              seq: warnSeq,
              message: `Unknown color ${hex} at (${gx},${gy}) in ${chunkId}; mapped to ${fallbackDef.id}.`,
              meta: { chunkId, x: lx, y: ly, gx, gy, color: hex }
            }));
          }

          const isEdge = lx === 0 || ly === 0 || lx === chunkSize - 1 || ly === chunkSize - 1;
          if (isEdge && def.walkable) {
            warnSeq += 1;
            coreWarnings.push(buildCoreWarning({
              code: 'OPEN_CHUNK_BORDER',
              tick,
              seed,
              branchId,
              seq: warnSeq,
              message: `Open walkable border at ${chunkId} (${lx},${ly}) tile ${def.id}.`,
              meta: { chunkId, x: lx, y: ly, gx, gy, tileId: def.id }
            }));
          }

          const env = {
            light: def.environment?.light ?? 0.6,
            noiseMultiplier: def.environment?.noiseMultiplier ?? 1.0,
            perceptionModifier: def.environment?.perceptionModifier ?? 0,
            echo: Boolean(def.environment?.echo),
            wetness: def.environment?.wetness ?? 0,
            alpha: a / 255
          };

          rowTiles.push(def.id);
          rowCollision.push(def.walkable ? 0 : 1);
          rowLos.push(def.blocksLos ? 1 : 0);
          rowCover.push(def.cover ?? 0);
          rowEnv.push(env);

          if (def.obstacle) {
            obstacles.push({
              type: def.obstacle,
              tileId: def.id,
              x: lx,
              y: ly,
              gx,
              gy,
              blocksLos: Boolean(def.blocksLos),
              cover: def.cover ?? 0
            });
          }

          if (def.spawn) {
            spawns.push({
              kind: def.spawn,
              x: lx,
              y: ly,
              gx,
              gy
            });
          }
        }

        tiles.push(rowTiles);
        collisionGrid.push(rowCollision);
        losMask.push(rowLos);
        coverGrid.push(rowCover);
        environmentVars.push(rowEnv);
      }

      chunks.push({
        id: chunkId,
        coords: { cx, cy },
        size: chunkSize,
        tiles,
        collisionGrid,
        losMask,
        coverGrid,
        obstacles,
        spawns,
        environmentVars
      });
    }
  }

  return {
    schemaVersion: palette.schemaVersion || '1.0.0',
    chunkSize,
    width,
    height,
    chunks,
    coreWarnings
  };
}