import { deflateSync } from "node:zlib";
import { generateRandomMap } from "./mapGenerator.js";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function encodeRgbaToPngBuffer(width, height, rgba) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    throw new Error("Dimensiones PNG inválidas.");
  }
  const bytes = rgba instanceof Uint8Array || Buffer.isBuffer(rgba) ? rgba : Uint8Array.from(rgba);
  if (bytes.length !== w * h * 4) {
    throw new Error("Tamaño de buffer RGBA incompatible con ancho y alto.");
  }

  const scanlines = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y += 1) {
    const rowStart = y * (1 + w * 4);
    scanlines[rowStart] = 0;
    for (let x = 0; x < w; x += 1) {
      const src = (y * w + x) * 4;
      const dst = rowStart + 1 + x * 4;
      scanlines[dst] = bytes[src];
      scanlines[dst + 1] = bytes[src + 1];
      scanlines[dst + 2] = bytes[src + 2];
      scanlines[dst + 3] = bytes[src + 3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", deflateSync(scanlines)),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function generateMapPngBuffer(options = {}) {
  const map = generateRandomMap(options);
  const buffer = encodeRgbaToPngBuffer(map.width, map.height, map.rgba);
  return {
    buffer,
    width: map.width,
    height: map.height,
    seed: map.seed,
    branchId: map.branchId,
    biome: map.biome,
    spawn: map.spawn,
    tiles: map.tiles,
    environmentVars: map.environmentVars,
  };
}