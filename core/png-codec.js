// Codec de chunks PNG seguro para navegador (sin node:fs / node:zlib / Buffer).
// Solo admite objetos { width, height, rgba }; no decodifica buffers de Node.
import { palette } from "./palette.js";

const rgbToHex = (r, g, b) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("")}`;

export function loadCorePngPalette() {
  return palette;
}

function buildCoreWarning({ code, level = "WARN", message, tick, seed, branchId, seq, meta = {} }) {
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
  const pal = options.palette || palette;
  const chunkSize =
    Number.isInteger(pal.chunkSize) && pal.chunkSize > 0 ? pal.chunkSize : 16;
  const tick = Number.isFinite(options.tick) ? options.tick : 0;
  const seed = Number.isFinite(options.seed) ? options.seed : 0;
  const branchId = options.branchId || "main";

  // Navegador: solo objetos { width, height, rgba }. No existe Buffer de Node.
  if (
    !input ||
    typeof input.width !== "number" ||
    typeof input.height !== "number" ||
    !input.rgba
  ) {
    throw new TypeError(
      "compilePngToChunks espera { width, height, rgba } en el navegador."
    );
  }

  const { width, height, rgba } = input;
  if (width % chunkSize !== 0 || height % chunkSize !== 0 || width <= 0 || height <= 0) {
    throw new Error(
      `Las dimensiones del PNG (${width}x${height}) deben ser multiplos enteros positivos de ${chunkSize}.`
    );
  }

  const colorMap = new Map(
    Object.entries(pal.colors || {}).map(([hex, def]) => [hex.toUpperCase(), def])
  );
  const fallbackDef = pal.defaultTile;

  const chunksX = width / chunkSize;
  const chunksY = height / chunkSize;
  const chunks = [];
  const coreWarnings = [];
  let warnSeq = 0;

  for (let cy = 0; cy < chunksY; cy += 1) {
    for (let cx = 0; cx < chunksX; cx += 1) {
      const chunkId = `chunk_${cx}_${cy}`;
      const tiles = [];
      const collisionGrid = [];
      const losMask = [];
      const coverGrid = [];
      const obstacles = [];
      const spawns = [];
      const environmentVars = [];

      for (let ly = 0; ly < chunkSize; ly += 1) {
        const gy = cy * chunkSize + ly;
        const rowTiles = [];
        const rowCollision = [];
        const rowLos = [];
        const rowCover = [];
        const rowEnv = [];

        for (let lx = 0; lx < chunkSize; lx += 1) {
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
            coreWarnings.push(
              buildCoreWarning({
                code: "UNKNOWN_PALETTE_COLOR",
                tick,
                seed,
                branchId,
                seq: warnSeq,
                message: `Color desconocido ${hex} en (${gx},${gy}) de ${chunkId}; mapeado a ${fallbackDef.id}.`,
                meta: { chunkId, x: lx, y: ly, gx, gy, color: hex }
              })
            );
          }

          const isEdge = lx === 0 || ly === 0 || lx === chunkSize - 1 || ly === chunkSize - 1;
          if (isEdge && def.walkable) {
            warnSeq += 1;
            coreWarnings.push(
              buildCoreWarning({
                code: "OPEN_CHUNK_BORDER",
                tick,
                seed,
                branchId,
                seq: warnSeq,
                message: `Borde caminable abierto en ${chunkId} (${lx},${ly}) tile ${def.id}.`,
                meta: { chunkId, x: lx, y: ly, gx, gy, tileId: def.id }
              })
            );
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
    schemaVersion: pal.schemaVersion || "1.0.0",
    chunkSize,
    width,
    height,
    chunks,
    coreWarnings
  };
}
