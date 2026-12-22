import { generateRandomMap } from "../core/maps/mapGenerator.js";
import { encodeRgbaToPngBuffer } from "../core/maps/pngGenerator.js";

const seedInput = document.getElementById("seedInput");
const branchInput = document.getElementById("branchInput");
const presetSelect = document.getElementById("presetSelect");
const btnGenerate = document.getElementById("btnGenerate");
const btnDownloadPng = document.getElementById("btnDownloadPng");
const mapCanvas = document.getElementById("mapCanvas");
const pngPreview = document.getElementById("pngPreview");
const metaOutput = document.getElementById("metaOutput");

let lastBlob = null;
let lastFilename = "chunk_1337.png";

function renderCurrent() {
  const seed = Number(seedInput.value) || 1337;
  const branchId = String(branchInput.value || "main").trim() || "main";
  const preset = presetSelect.value || "city_16";

  const map = generateRandomMap({ seed, branchId, preset });
  mapCanvas.width = map.width;
  mapCanvas.height = map.height;

  const ctx = mapCanvas.getContext("2d");
  const imgData = ctx.createImageData(map.width, map.height);
  imgData.data.set(map.rgba);
  ctx.putImageData(imgData, 0, 0);

  const pngBytes = encodeRgbaToPngBuffer(map.width, map.height, map.rgba);
  lastBlob = new Blob([pngBytes], { type: "image/png" });
  lastFilename = `${preset}_${branchId}_${seed}.png`;

  const url = URL.createObjectURL(lastBlob);
  pngPreview.onload = () => URL.revokeObjectURL(url);
  pngPreview.src = url;

  metaOutput.textContent = JSON.stringify({
    seed: map.seed,
    branchId: map.branchId,
    biome: map.biome,
    dimensions: `${map.width}x${map.height}`,
    spawn: map.spawn,
    tilesCount: map.tiles.length,
    environmentVars: map.environmentVars,
  }, null, 2);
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