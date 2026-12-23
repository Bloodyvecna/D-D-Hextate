// Codificador PNG mínimo y seguro para navegador/Node (sin dependencias).
// Usa bloques deflate "stored" para no requerir node:zlib en el navegador.
// El decoder completo sigue siendo core/engine/pngChunkCodec.js (Node) y el add-on
// core/maps/pngAddon.js para fixtures pequeños.

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function concat(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function pngChunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, data.length);
  const crc = new Uint8Array(4);
  new DataView(crc.buffer).setUint32(0, crc32(concat([typeBytes, data])));
  return concat([length, typeBytes, data, crc]);
}

function zlibStored(bytes) {
  const parts = [new Uint8Array([0x78, 0x01])];
  let offset = 0;
  while (offset < bytes.length) {
    const block = bytes.subarray(offset, offset + 65535);
    const final = offset + block.length >= bytes.length ? 1 : 0;
    const len = block.length;
    const nlen = (~len) & 0xffff;
    const header = new Uint8Array(5);
    header[0] = final;
    header[1] = len & 0xff;
    header[2] = (len >>> 8) & 0xff;
    header[3] = nlen & 0xff;
    header[4] = (nlen >>> 8) & 0xff;
    parts.push(header, block);
    offset += block.length;
  }
  const adler = adler32(bytes);
  parts.push(new Uint8Array([
    (adler >>> 24) & 0xff,
    (adler >>> 16) & 0xff,
    (adler >>> 8) & 0xff,
    adler & 0xff,
  ]));
  return concat(parts);
}

function ihdr(width, height) {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  data[8] = 8;
  data[9] = 6;
  data[10] = 0;
  data[11] = 0;
  data[12] = 0;
  return data;
}

export function encodePNG(rgba, width, height) {
  if (!(rgba instanceof Uint8Array) && !Array.isArray(rgba)) {
    throw new TypeError("encodePNG espera un buffer Uint8Array/Array RGBA.");
  }
  if (!(width > 0 && height > 0)) throw new Error("encodePNG requiere dimensiones positivas.");
  if (rgba.length !== width * height * 4) {
    throw new Error(`RGBA incompleto: esperaba ${width * height * 4} bytes, llegaron ${rgba.length}.`);
  }

  const stride = width * 4;
  const scanlines = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    scanlines[y * (stride + 1)] = 0;
    scanlines.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  return new Uint8Array([
    ...SIGNATURE,
    ...pngChunk("IHDR", ihdr(width, height)),
    ...pngChunk("IDAT", zlibStored(scanlines)),
    ...pngChunk("IEND", new Uint8Array(0)),
  ]);
}

export { crc32, adler32, pngChunk };