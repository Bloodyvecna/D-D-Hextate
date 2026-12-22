// Juego de terminal para probar el core sin navegador.
// Ejecutar: node terminal-game.js
import {
  generateAzgaarWorld,
  BIOME_DEFS,
  pickBiome,
} from "./core/azgaar-world.js";
import {
  chunkFromTypeGrid,
  movePlayer as chunkMovePlayer,
  hasLineOfSight as chunkLOS,
  getTile,
  drawChunkToCanvas,
} from "./core/chunk-engine.js";
import { tileColor, tileDef, TILE_TYPES } from "./core/tile-system.js";
import { loadCorePngPalette, compilePngToChunks } from "./core/core-browser.js";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const CLEAR = "\x1b[2J\x1b[H";
const HIDE_CURSOR = "\x1b[?25l";
const SHOW_CURSOR = "\x1b[?25h";

// Colores ANSI para cada tipo de casilla
const ANSI_COLORS = {
  floor: "\x1b[38;2;90;92;102m",   // gris piedra
  floor2: "\x1b[38;2;76;78;88m",
  wall: "\x1b[38;2;30;30;34m",     // gris oscuro
  door: "\x1b[38;2;217;119;6m",    // naranja
  cover: "\x1b[38;2;110;110;120m", // gris medio
  spawn: "\x1b[38;2;34;197;94m",   // verde
  stairs: "\x1b[38;2;236;72;153m", // magenta
  chest: "\x1b[38;2;251;191;36m",  // ámbar
  water: "\x1b[38;2;59;130;246m",  // azul
  shadow: "\x1b[38;2;49;46;129m",  // azul oscuro
  echo: "\x1b[38;2;168;85;247m",   // morado
  light: "\x1b[38;2;250;204;21m",  // amarillo
};

// Caracteres para cada tipo de casilla
const CHAR_MAP = {
  floor: "  ",
  floor2: "░░",
  wall: "██",
  door: "[]",
  cover: "▓▓",
  spawn: "♚ ",
  stairs: "▥▥",
  chest: "⌂ ",
  water: "~~",
  shadow: "▒▒",
  echo: "▨▨",
  light: "☀☀",
};

function colorFor(type) {
  return ANSI_COLORS[type] || ANSI_COLORS.floor;
}

function charFor(type) {
  return CHAR_MAP[type] || "  ";
}

// ---------- Estado del juego ----------
let world = null;
let chunk = null;
let player = { x: 1, y: 1 };
let tick = 0;
let logs = [];
let seed = 1337;

function log(level, message) {
  const prefix = level === "WARN" ? "\x1b[33m[WARN]\x1b[0m" : "\x1b[32m[INFO]\x1b[0m";
  logs.push(`${prefix} ${message}`);
  if (logs.length > 12) logs.shift();
}

function generateWorld(seedVal) {
  seed = seedVal;
  world = generateAzgaarWorld({ seed, branchId: `terminal-${seed}`, width: 24, height: 24 });
  chunk = chunkFromTypeGrid("chunk_0_0", 0, 0, world.grid);

  // Buscar spawn o usar (1,1)
  const spawn = world.spawn || { x: 1, y: 1 };
  player = { ...spawn };
  tick = 0;
  logs = [];
  log("INFO", `Mundo generado. Semilla: ${seed}. Biomas: ${world.stats.provinces} provincias, ${world.stats.burgs} ciudades.`);
  log("INFO", `Posición inicial: (${player.x}, ${player.y}) · Casilla: ${getTile(chunk, player.x, player.y)}`);
}

function draw() {
  process.stdout.write(CLEAR);
  process.stdout.write(`${BOLD}=== ESTRELLA DEL AMANECER — TERMINAL ===\n${RESET}`);
  process.stdout.write(`Semilla: ${seed} · Tick: ${tick} · Pos: (${player.x},${player.y}) · Casilla: ${getTile(chunk, player.x, player.y) || "?"}\n`);
  process.stdout.write(`Provincias: ${world.stats.provinces} · Ciudades: ${world.stats.burgs} · Transitable: ${world.stats.walkablePct}%\n`);
  process.stdout.write("\n");

  const size = chunk.size;
  // Borde superior
  process.stdout.write("  ");
  for (let x = 0; x < size; x += 1) process.stdout.write("▀▀");
  process.stdout.write("\n");

  for (let y = 0; y < size; y += 1) {
    process.stdout.write("▀");
    for (let x = 0; x < size; x += 1) {
      const isPlayer = player.x === x && player.y === y;
      const type = getTile(chunk, x, y) || "floor";
      const c = charFor(type);
      const col = colorFor(type);

      if (isPlayer) {
        process.stdout.write(`\x1b[1;31m♚${RESET}`);
      } else {
        process.stdout.write(`${col}${c}${RESET}`);
      }
    }
    process.stdout.write("▀\n");
  }

  // Borde inferior
  process.stdout.write("  ");
  for (let x = 0; x < size; x += 1) process.stdout.write("▄▄");
  process.stdout.write("\n\n");

  // Leyenda
  process.stdout.write(`${BOLD}Leyenda:${RESET} `);
  const legendEntries = [
    ["██", "Muro"],
    ["  ", "Suelo"],
    ["[]", "Puerta"],
    ["▓▓", "Cobertura"],
    ["♚", "Jugador"],
    ["~~", "Charco"],
    ["▥▥", "Escaleras"],
    ["⌂ ", "Cofre"],
    ["▒▒", "Sombra"],
    ["▨▨", "Eco"],
    ["☀☀", "Luz"],
  ];
  for (const [ch, label] of legendEntries) {
    process.stdout.write(` ${ch} ${label}  `);
  }
  process.stdout.write("\n\n");

  // Logs
  process.stdout.write(`${BOLD}Registro:${RESET}\n`);
  for (const entry of logs) {
    process.stdout.write(`  ${entry}\n`);
  }
  process.stdout.write("\n");

  process.stdout.write(`${BOLD}Controles:${RESET} W=Arriba S=Abajo A=Izquierda D=Derecha R=Regenerar Q=Salir\n`);
  process.stdout.write("> ");
}

function move(dx, dy) {
  const prev = { ...chunk, size: chunk.size };
  const next = chunkMovePlayer(
    { player, tick, seed, branchId: world.branchId, logs },
    chunk,
    dx,
    dy
  );

  if (next.logs.at(-1)?.code === "MOVE_OK") {
    player = next.player;
    tick = next.tick;
    logs = next.logs;
    const los = chunkLOS(chunk, player, { x: Math.min(chunk.size - 2, player.x + 2), y: player.y });
    log("INFO", `LOS hacia vigía: ${los ? "VISIBLE" : "CORTADA"}`);
  } else {
    logs = next.logs;
  }
  chunk = prev; // chunk no cambia, solo el estado
  draw();
}

import { createInterface } from "node:readline";

function setupInput() {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "> ",
  });

  rl.prompt();

  rl.on("line", (line) => {
    const k = line.trim().toLowerCase();
    if (k === "q") {
      process.stdout.write(SHOW_CURSOR);
      process.stdout.write("\n¡Hasta luego!\n");
      rl.close();
      process.exit(0);
    }
    if (k === "w") move(0, -1);
    if (k === "s") move(0, 1);
    if (k === "a") move(-1, 0);
    if (k === "d") move(1, 0);
    if (k === "r") {
      generateWorld(seed);
      draw();
      rl.prompt();
    }
    if (k === "1") { generateWorld(1337); draw(); rl.prompt(); }
    if (k === "2") { generateWorld(4242); draw(); rl.prompt(); }
    if (k === "3") { generateWorld(9001); draw(); rl.prompt(); }
    if (k === "") { rl.prompt(); }
  });

  rl.on("close", () => {
    process.stdout.write(SHOW_CURSOR);
    process.stdout.write("\n¡Hasta luego!\n");
    process.exit(0);
  });
}

// ---------- Inicio ----------
process.stdout.write(HIDE_CURSOR);

const args = process.argv.slice(2);
const initialSeed = args.length > 0 ? parseInt(args[0], 10) || 1337 : 1337;

generateWorld(initialSeed);
draw();
setupInput();
