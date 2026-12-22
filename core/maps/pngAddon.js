import { inflateSync } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const TILE_COLORS = new Map([
  ["0,0,0", "wall"],
  ["0,255,0", "cover"],
  ["0,0,255", "door"],
  ["255,0,0", "spawn"],
]);
const MAX_DIMENSION = 512;

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodeScanlines(compressed, width, height, bytesPerPixel) {
  const rowLength = width * bytesPerPixel;
  const raw = inflateSync(compressed, { maxOutputLength: height * (rowLength + 1) });
  if (raw.length !== height * (rowLength + 1)) {
    throw new Error("PNG contiene datos de imagen incompletos.");
  }

  const pixels = Buffer.alloc(height * rowLength);
  let sourceOffset = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[sourceOffset];
    sourceOffset += 1;
    const rowOffset = y * rowLength;
    for (let x = 0; x < rowLength; x += 1) {
      const value = raw[sourceOffset + x];
      const left = x >= bytesPerPixel ? pixels[rowOffset + x - bytesPerPixel] : 0;
      const above = y > 0 ? pixels[rowOffset + x - rowLength] : 0;
      const upperLeft = y > 0 && x >= bytesPerPixel
        ? pixels[rowOffset + x - rowLength - bytesPerPixel]
        : 0;

      if (filter === 0) pixels[rowOffset + x] = value;
      else if (filter === 1) pixels[rowOffset + x] = (value + left) & 0xff;
      else if (filter === 2) pixels[rowOffset + x] = (value + above) & 0xff;
      else if (filter === 3) pixels[rowOffset + x] = (value + Math.floor((left + above) / 2)) & 0xff;
      else if (filter === 4) pixels[rowOffset + x] = (value + paethPredictor(left, above, upperLeft)) & 0xff;
      else throw new Error(`PNG usa filtro no soportado: ${filter}`);
    }
    sourceOffset += rowLength;
  }
  return pixels;
}

export function parsePngChunkAddon(png, options = {}) {
  const bytes = Buffer.isBuffer(png) ? png : Buffer.from(png);
  if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Add-on inválido: falta la firma PNG.");
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const compressedParts = [];
  let sawHeader = false;
  let sawEnd = false;

  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) throw new Error("Add-on PNG contiene un chunk truncado.");
    const data = bytes.subarray(dataStart, dataEnd);

    if (type === "IHDR") {
      if (length !== 13 || sawHeader) throw new Error("Add-on PNG contiene un IHDR inválido.");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
      sawHeader = true;
    } else if (type === "IDAT") {
      compressedParts.push(data);
    } else if (type === "IEND") {
      sawEnd = true;
      break;
    }
    offset = dataEnd + 4;
  }

  if (!sawHeader || !sawEnd || compressedParts.length === 0) {
    throw new Error("Add-on PNG no contiene IHDR, IDAT e IEND válidos.");
  }
  if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new Error(`Dimensiones PNG fuera de rango (máximo ${MAX_DIMENSION}x${MAX_DIMENSION}).`);
  }
  if (bitDepth !== 8 || ![2, 6].includes(colorType) || interlace !== 0) {
    throw new Error("Add-on PNG requiere RGB/RGBA de 8 bits sin entrelazado.");
  }

  const bytesPerPixel = colorType === 6 ? 4 : 3;
  const pixels = decodeScanlines(Buffer.concat(compressedParts), width, height, bytesPerPixel);
  const tiles = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * bytesPerPixel;
      const type = TILE_COLORS.get(`${pixels[offset]},${pixels[offset + 1]},${pixels[offset + 2]}`);
      if (type) tiles.push({ x, y, type });
    }
  }

  return {
    width,
    height,
    tiles,
    environmentVars: { ...(options.environmentVars || {}) },
  };
}
