// Punto de entrada unificado del core para navegador / ejecutable.
// Expone el motor de tiles/chunks, el generador de mundo estilo Azgaar
// y los codecs de palette/PNG, todo sin dependencias de Node (fs/zlib/Buffer).

// Tile system
export {
  TILE_TYPES, DEFAULT_TILE_TYPE,
  TILE_FLOOR, TILE_WALL, TILE_DOOR, TILE_COVER, TILE_SPAWN,
  TILE_STAIRS, TILE_CHEST, TILE_WATER, TILE_SHADOW, TILE_ECHO, TILE_LIGHT,
  tileDef, tileColor, rgbaToTileType,
  buildGrids, typeGridToRgba, extractFeatures,
  moveTile, hasLineOfSightTile,
} from "./tile-system.js";

// Chunk engine
export {
  createEmptyChunk, chunkFromTypeGrid, chunkFromRgba,
  getTile, setTile, isWalkable, blocksLos,
  movePlayer as chunkMovePlayer,
  hasLineOfSight as chunkHasLineOfSight,
  serializeChunk, deserializeChunk,
  drawChunkToCanvas, chunkToPngBlob,
} from "./chunk-engine.js";

// Azgaar-style world generator
export {
  generateAzgaarWorld, BIOME_DEFS, pickBiome, makeRng, noise2d,
} from "./azgaar-world.js";

// Browser-safe core (hasLineOfSight, move, palette, png codec)
export {
  hasLineOfSight, move, loadCorePngPalette, compilePngToChunks,
} from "./core-browser.js";
