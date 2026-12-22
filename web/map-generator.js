import { generateDungeonMap, dungeonMapToRgba } from './dungeon-map.js';
import { tileColor, TILE_WALL, TILE_FLOOR, TILE_DOOR } from './tile-system.js';

const seedInput = document.getElementById("seedInput");
const branchInput = document.getElementById("branchInput");
const widthInput = document.getElementById("widthInput");
const heightInput = document.getElementById("heightInput");
const minRoomsInput = document.getElementById("minRoomsInput");
const maxRoomsInput = document.getElementById("maxRoomsInput");
const btnGenerate = document.getElementById("btnGenerate");
const btnDownloadPng = document.getElementById("btnDownloadPng");
const mapCanvas = document.getElementById("mapCanvas");
const pngPreview = document.getElementById("pngPreview");
const metaOutput = document.getElementById("metaOutput");

let lastBlob = null;
let lastFilename = "dungeon_1337.png";

function renderMap(map) {
  mapCanvas.width = map.width;
  mapCanvas.height = map.height;

  const ctx = mapCanvas.getContext("2d");
  const imgData = ctx.createImageData(map.width, map.height);
  imgData.data.set(map.rgba);
  ctx.putImageData(imgData, 0, 0);

  // Escalar el canvas para verlo mejor (pixelated)
  mapCanvas.style.width = "100%";
  mapCanvas.style.height = "auto";
  mapCanvas.style.imageRendering = "pixelated";
}

async function renderCurrent() {
  const seed = Number(seedInput.value) || 1337;
  const branchId = String(branchInput.value || "main").trim() || "main";
  const width = Number(widthInput.value) || 48;
  const height = Number(heightInput.value) || 48;
  const minRooms = Number(minRooms.value) || 4;
  const maxRooms = Number(maxRooms.value) || 10;

  const map = generateDungeonMap({ seed, branchId, width, height, minRooms, maxRooms });
  renderMap(map);

  // PNG nativo del navegador (sin node:zlib / Buffer).
  const blob = await new Promise((resolve) => mapCanvas.toBlob(resolve, "image/png"));
  lastBlob = blob;
  lastFilename = `dungeon_${branchId}_${seed}_${width}x${height}.png`;

  const url = URL.createObjectURL(blob);
  pngPreview.onload = () => URL.revokeObjectURL(url);
  pngPreview.src = url;

  const walkable = map.tiles.filter((t) => t.type !== TILE_WALL).length;
  const walls = map.tiles.filter((t) => t.type === TILE_WALL).length;
  const doors = map.doors.length;

  metaOutput.textContent = JSON.stringify(
    {
      seed: map.seed,
      branchId: map.branchId,
      dimensions: `${map.width}x${map.height}`,
      rooms: map.rooms.length,
      doors,
      walls,
      floorTiles: walkable,
      spawn: map.spawn,
      features: {
        stairs: map.features.stairs.length,
        chests: map.features.chests.length,
        covers: map.features.covers.length,
      },
    },
    null,
    2
  );
}

btnGenerate.addEventListener("click", renderCurrent);
btnDownloadPng.addEventListener("click", () => {
  if (!lastBlob) return;
  const url = URL.createObjectURL(lastBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = lastFilename;
  a.click();
  URL.revokeObjectURL(url);
});

renderCurrent();
