import { cloneState } from "../state/clone.js";

const MAX_ENVIRONMENT_MULTIPLIER = 4;

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, number));
}

function normalizeEnvironmentVars(environmentVars = {}) {
  const values = environmentVars && typeof environmentVars === "object" ? environmentVars : {};
  return {
    ...values,
    noiseMultiplier: clamp(values.noiseMultiplier ?? 1, 0, MAX_ENVIRONMENT_MULTIPLIER),
    perceptionMultiplier: clamp(values.perceptionMultiplier ?? 1, 0, MAX_ENVIRONMENT_MULTIPLIER),
  };
}

function validateTile(tile, width, height) {
  return tile &&
    Number.isInteger(tile.x) &&
    Number.isInteger(tile.y) &&
    tile.x >= 0 &&
    tile.y >= 0 &&
    tile.x < width &&
    tile.y < height &&
    ["wall", "cover", "door", "spawn"].includes(tile.type);
}

export function applyChunkPngAddon(state, addon) {
  if (!addon) return cloneState(state);
  const nextState = cloneState(state);
  const grid = nextState.activeZone?.grid;
  if (!grid) throw new Error("PNG add-on requiere un activeZone.grid.");

  const width = Number(addon.width);
  const height = Number(addon.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width !== grid.width || height !== grid.height) {
    throw new Error(`PNG add-on debe coincidir con el grid ${grid.width}x${grid.height}.`);
  }
  if (!Array.isArray(addon.tiles) || addon.tiles.some((tile) => !validateTile(tile, width, height))) {
    throw new Error("PNG add-on contiene tiles inválidos o fuera del chunk.");
  }

  const walls = addon.tiles
    .filter((tile) => tile.type === "wall")
    .map(({ x, y }) => ({ x, y, blocksVision: true, tileType: "wall" }));
  const doors = addon.tiles
    .filter((tile) => tile.type === "door")
    .map(({ x, y }) => ({ id: `png_door_${x}_${y}`, type: "door", x, y, blocksVision: true }));
  const covers = addon.tiles
    .filter((tile) => tile.type === "cover")
    .map(({ x, y }) => ({ id: `png_cover_${x}_${y}`, type: "cover", x, y }));
  const spawn = addon.tiles.find((tile) => tile.type === "spawn");

  grid.obstacles = [...(grid.obstacles || []).filter((obstacle) => obstacle.tileType !== "wall"), ...walls];
  grid.doors = doors;
  grid.coverPositions = covers.map(({ x, y }) => ({ x, y }));
  grid.interactiveProps = [
    ...(grid.interactiveProps || []).filter((prop) => !String(prop.id || "").startsWith("png_")),
    ...doors,
    ...covers,
  ];
  nextState.activeZone.environmentVars = normalizeEnvironmentVars(addon.environmentVars);
  if (spawn) {
    nextState.player.position.x = spawn.x;
    nextState.player.position.y = spawn.y;
  }

  return nextState;
}

export function moveChunkPlayer(state, destination, options = {}) {
  const nextState = cloneState(state);
  const grid = nextState.activeZone?.grid;
  const x = Number(destination?.x);
  const y = Number(destination?.y);
  const inside = grid && Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && y >= 0 && x < grid.width && y < grid.height;
  const wall = inside && (grid.obstacles || []).some((obstacle) =>
    obstacle.x === x && obstacle.y === y && (obstacle.tileType === "wall" || !obstacle.tileType)
  );
  const closedDoor = inside && (grid.doors || []).some((door) =>
    door.x === x && door.y === y && door.open !== true
  );

  if (!inside || wall || closedDoor) {
    const reason = wall ? "wall" : closedDoor ? "closed_door" : "out_of_bounds";
    return {
      nextState,
      success: false,
      noiseLevel: 0,
      warning: {
        level: "WARN",
        code: "MOVE_BLOCKED",
        reason,
        position: { x, y },
      },
    };
  }

  nextState.player.position.x = x;
  nextState.player.position.y = y;
  nextState.player.stealthState = options.stealth ? "hidden" : "exposed";
  const baseNoise = (options.stealth ? 1 : 3) + (Number(options.noisePenalty) || 0);
  const noiseMultiplier = normalizeEnvironmentVars(nextState.activeZone.environmentVars).noiseMultiplier;
  return {
    nextState,
    success: true,
    noiseLevel: Math.max(0, baseNoise * noiseMultiplier),
    warning: null,
  };
}
