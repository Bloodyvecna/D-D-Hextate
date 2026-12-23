// Demostración navegador del adaptador Azgaar → chunks 16×16 de D-D Hextate.
// Servidor incluido: node scripts/serve-web.mjs 8123
// Abrir http://localhost:8123/web/azgaar-map-demo.html

import { createAzgaarMapClient, loadEconomyTable } from "./azgaar-map-client.js";
import {
  interpretMap,
  getVisibleChunks,
  simulateDistantEconomy,
} from "../core/maps/mapInterpreter.js";

const $ = (id) => document.getElementById(id);
const els = {
  seed: $("seed"),
  branchId: $("branchId"),
  width: $("width"),
  height: $("height"),
  rivers: $("rivers"),
  settlements: $("settlements"),
  canvas: $("mapCanvas"),
  status: $("status"),
  meta: $("meta"),
  warnings: $("warnings"),
  jsonFile: $("jsonFile"),
  pngFile: $("pngFile"),
};

const economyTable = await loadEconomyTable("../data/economy_chunks.json");
const client = createAzgaarMapClient({ economyTable });
let currentMap = null;

function setStatus(message, isError = false) {
  els.status.textContent = message;
  els.status.classList.toggle("error", Boolean(isError));
}

function showWarnings(warnings) {
  const list = Array.isArray(warnings) ? warnings : [];
  if (list.length === 0) {
    els.warnings.innerHTML = '<p class="ok">Sin advertencias.</p>';
    return;
  }
  els.warnings.innerHTML = list
    .map((entry) => {
      const message = entry?.message ?? String(entry?.code ?? "advertencia");
      return `<p><strong>${entry?.code ?? "WARN"}</strong> · tick ${entry?.tick ?? 0} · seed ${entry?.seed ?? "?"} · rama ${entry?.branchId ?? "?"}<br />${message}</p>`;
    })
    .join("");
}

function drawPng(png, label) {
  return new Promise((resolve, reject) => {
    const blob = new Blob([png], { type: "image/png" });
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      els.canvas.width = image.naturalWidth;
      els.canvas.height = image.naturalHeight;
      const ctx = els.canvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, 0, 0);
      URL.revokeObjectURL(url);
      setStatus(`${label} · ${image.naturalWidth}×${image.naturalHeight} · ${png.length} bytes`);
      resolve();
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo decodificar el PNG generado/importado."));
    };
    image.src = url;
  });
}

function describe(result) {
  const map = result.map;
  const interp = client.interpreted ?? result.interpreted ?? interpretMap(map, { economyTable });
  const linked = interp.linkedChunkIds ?? [];
  const chunks = interp.chunks ?? map.chunks ?? [];
  const stairs = chunks.flatMap((chunk) => chunk.stairs ?? chunk.features?.stairs ?? []).length;
  const chests = chunks.flatMap((chunk) => chunk.chests ?? chunk.features?.chests ?? []).length;
  const doors = chunks.flatMap((chunk) => chunk.doors ?? chunk.features?.doors ?? []).length;
  const spawns = chunks.flatMap((chunk) => chunk.spawns ?? chunk.features?.spawns ?? []).length;
  const visible = getVisibleChunks(interp, {
    x: Math.floor(map.width / 32),
    y: Math.floor(map.height / 32),
    radius: 1,
  });
  const simulation = simulateDistantEconomy(interp, {
    tick: 1,
    cullingRadius: 1,
    activeChunkId: map.chunks[0]?.id,
  });
  const nearCount = Object.keys(simulation?.nearEconomy ?? {}).length;
  const farCount = Object.keys(simulation?.distantSummary ?? {}).length;
  const samplePrice = Object.values(simulation?.nearEconomy ?? {})[0]?.commodities?.rations_salted?.unitPrice;

  currentMap = map;
  els.meta.textContent = JSON.stringify(
    {
      schemaVersion: map.schemaVersion,
      seed: map.seed,
      branchId: map.branchId,
      dimensions: `${map.width}×${map.height}`,
      chunkSize: map.chunkSize,
      chunks: chunks.length,
      cols: map.cols ?? Math.ceil(map.width / map.chunkSize),
      rows: map.rows ?? Math.ceil(map.height / map.chunkSize),
      regions: map.regions?.length ?? 0,
      rivers: map.rivers?.length ?? 0,
      routes: map.routes?.length ?? 0,
      settlements: map.settlements?.length ?? 0,
      linkedEconomyChunks: linked,
      features: { stairs, chests, doors, spawns },
      visibleChunksRadius1: visible.length,
      economySimulation: { nearChunks: nearCount, distantChunks: farCount, sampleRationsPrice: samplePrice ?? null },
      warnings: (result.warnings ?? map.warnings ?? []).map((entry) => entry.code),
    },
    null,
    2
  );
  showWarnings(result.warnings ?? map.warnings);
}

async function regenerate(options = {}) {
  const seed = Number(els.seed.value) || 1337;
  const branchId = els.branchId.value.trim() || "main";
  const width = Math.max(16, Number(els.width.value) || 64);
  const height = Math.max(16, Number(els.height.value) || 64);
  const rivers = Math.max(0, Number(els.rivers.value) || 0);
  const settlements = Math.max(0, Number(els.settlements.value) || 0);

  setStatus("Generando mapa…");
  const result = client.generate({ seed, branchId, width, height, rivers, settlements, chunkSize: 16, ...options });
  const saveError = result?.saved?.ok ? null : result?.saved?.error;
  client.setEconomyLinks({ [result.map.chunks[0]?.id]: "campamento" });
  const { png } = await client.toPNG();
  await drawPng(png, "Mapa generado");
  describe(result);
  if (saveError) setStatus(`Mapa listo, pero no se pudo guardar: ${saveError}`, true);
}

async function importJson(file) {
  setStatus("LEYENDO JSON…");
  try {
    const text = await file.text();
    const raw = JSON.parse(text);
    const result = client.importAny(raw, { chunkSize: 16 });
    if (!result?.map) {
      setStatus(`No se pudo importar: ${result?.error ?? "mapa inválido"}`, true);
      return;
    }
    client.setEconomyLinks({ [result.map.chunks[0]?.id]: "campamento" });
    const { png } = await client.toPNG();
    await drawPng(png, "Mapa importado desde JSON");
    describe(result);
  } catch (error) {
    setStatus(`Error al importar JSON: ${error.message}`, true);
  }
}

async function decodePngBytes(bytes) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width, height, rgba: data };
}

async function importPng(file) {
  setStatus("LEYENDO PNG…");
  try {
    const buffer = await file.arrayBuffer();
    const result = await client.fromPNG(
      new Uint8Array(buffer),
      decodePngBytes,
      { seed: Number(els.seed.value) || 1337, branchId: els.branchId.value.trim() || "main" }
    );
    if (!result?.ok) {
      setStatus(`No se pudo importar el PNG: ${result?.error ?? "mapa inválido"}`, true);
      return;
    }
    client.setEconomyLinks({ [result.map.chunks[0]?.id]: "campamento" });
    const { png } = await client.toPNG();
    await drawPng(png, "Mapa importado desde PNG");
    describe(result);
  } catch (error) {
    setStatus(`Error al importar PNG: ${error.message}`, true);
  }
}

async function exportPng() {
  if (!currentMap) {
    setStatus("Genera o importa un mapa antes de exportar.", true);
    return;
  }
  setStatus("Preparando PNG…");
  try {
    const { png } = await client.toPNG();
    const blob = new Blob([png], { type: "image/png" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `dd-hextate-${currentMap.branchId ?? "main"}-${currentMap.seed ?? 1337}.png`;
    anchor.click();
    URL.revokeObjectURL(url);
    setStatus(`PNG exportado · ${png.length} bytes`);
  } catch (error) {
    setStatus(`Error al exportar PNG: ${error.message}`, true);
  }
}

$("btnGenerate").addEventListener("click", () => regenerate());
$("btnSave").addEventListener("click", () => {
  if (!currentMap) {
    setStatus("No hay mapa para guardar.", true);
    return;
  }
  const result = client.save();
  setStatus(result.ok ? "Guardado en localStorage." : `No se pudo guardar: ${result.error}`, !result.ok);
});
$("btnLoad").addEventListener("click", async () => {
  const result = client.load();
  if (!result.ok) {
    setStatus(`No hay guardado cargable: ${result.warnings?.[0]?.message ?? "error"}`, true);
    return;
  }
  client.setEconomyLinks({ [result.map.chunks[0]?.id]: "campamento" });
  describe(result);
  try {
    const { png } = await client.toPNG();
    await drawPng(png, "Guardado cargado");
  } catch (error) {
    setStatus(`Error al mostrar el mapa cargado: ${error.message}`, true);
  }
});
$("btnExport").addEventListener("click", exportPng);
els.jsonFile.addEventListener("change", () => {
  const file = els.jsonFile.files?.[0];
  if (file) importJson(file);
  els.jsonFile.value = "";
});
els.pngFile.addEventListener("change", () => {
  const file = els.pngFile.files?.[0];
  if (file) importPng(file);
  els.pngFile.value = "";
});

regenerate().catch((error) => setStatus(`Error inicial: ${error.message}`, true));