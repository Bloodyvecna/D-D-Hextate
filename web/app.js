import { hasLineOfSight, loadCorePngPalette, move } from './core-browser.js';
import { BIOMES, generateWorldDraft, rerollWorldDraft, serializeChunk } from './worldGen.js';
import {
  chunkFromTypeGrid, drawChunkToCanvas, movePlayer as chunkMovePlayer,
  hasLineOfSight as chunkLOS, isWalkable, getTile
} from './chunk-engine.js';
import { tileColor, tileDef, TILE_FLOOR, TILE_WALL, TILE_DOOR, TILE_COVER, TILE_SPAWN } from './tile-system.js';

const SAVE_KEY = 'estrella_amanecer_save_v1';
const TILE_LABELS = {
  [TILE_FLOOR]: 'Suelo',
  [TILE_WALL]: 'Muro',
  [TILE_DOOR]: 'Puerta',
  [TILE_COVER]: 'Cobertura',
  [TILE_SPAWN]: 'Spawn',
  cover: 'Escombros',
  water: 'Charco',
  shadow: 'Sombra',
  echo: 'Eco',
  light: 'Foco',
};

const palette = loadCorePngPalette();

const uiState = {
  screen: 'MAIN_MENU',
  draft: generateWorldDraft({ seed: 1337, biomeId: BIOMES[0].id, branchId: 'draft-1337', palette }),
  selectedLocationId: null,
  hoverTile: null,
  game: null
};

const appEl = document.getElementById('app');

function hasSave() {
  try { return Boolean(localStorage.getItem(SAVE_KEY)); } catch { return false; }
}

function saveGame(game) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(game)); } catch { }
}

function loadGame() {
  try { const raw = localStorage.getItem(SAVE_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}

function drawWorldCanvas(canvas, draft, playerPos = null, selectedLoc = null) {
  drawChunkToCanvas(canvas, draft.chunk, {
    playerPos,
    selectedLoc,
    locations: draft.locations
  });
}

function startNewGameInLocation() {
  const d = uiState.draft;
  const loc = d.locations.find((l) => l.id === uiState.selectedLocationId) || d.locations[0];
  const branchId = `run-${d.seed}-${loc.id}`;
  // Guardar mundo completo (draft + chunk serializado) al iniciar partida
  uiState.game = {
    seed: d.seed,
    biome: d.biome,
    location: loc,
    branchId,
    chunk: serializeChunk(d.chunk),
    grid: d.grid,
    player: { x: loc.x, y: loc.y },
    tick: 0,
    type: d.type || 'classic',
    provinces: d.provinces,
    burgs: d.burgs,
    logs: [
      {
        level: 'INFO',
        code: 'RUN_START',
        tick: 0,
        seed: d.seed,
        branchId,
        message: `Iniciado en ${loc.label} (${loc.x},${loc.y}) · Semilla ${d.seed}`
      }
    ]
  };
  saveGame(uiState.game);
  uiState.screen = 'PLAYING';
  render();
}

function stepPlayer(dx, dy) {
  if (!uiState.game) return;
  const g = uiState.game;
  const prevSnapshot = {
    player: { ...g.player },
    tick: g.tick,
    seed: g.seed,
    branchId: g.branchId,
    logs: [...(g.logs || [])]
  };
  // Rehidratar chunk desde serializado si es necesario
  const chunk = g.chunk.typeGrid ? g.chunk : chunkFromTypeGrid('chunk', 0, 0, g.grid || []);
  const next = chunkMovePlayer(prevSnapshot, chunk, dx, dy);
  const lastLog = next.logs.at(-1);
  if (lastLog?.code === 'MOVE_BLOCKED') {
    lastLog.message = `WARN MOVE_BLOCKED hacia (${lastLog.to.x},${lastLog.to.y}) en tick ${lastLog.tick}`;
  } else if (lastLog?.code === 'MOVE_OK') {
    lastLog.message = `INFO MOVE_OK (${lastLog.to.x},${lastLog.to.y}) · ruido=${lastLog.effectiveNoise.toFixed(1)} · perc=${lastLog.effectivePerception}`;
  }

  const enemy = { x: Math.min((chunk.size || 16) - 2, g.location.x + 2), y: g.location.y };
  const los = chunkLOS(chunk, next.player, enemy);
  next.logs.push({
    level: 'INFO',
    code: 'LOS_CHECK',
    tick: next.tick,
    seed: next.seed,
    branchId: next.branchId,
    message: `LOS hacia vigía (${enemy.x},${enemy.y}): ${los ? 'VISIBLE' : 'CORTADA'}`
  });

  uiState.game = { ...g, player: next.player, tick: next.tick, logs: next.logs };
  saveGame(uiState.game);
  render();
}

function renderMainMenu() {
  const canContinue = hasSave();
  appEl.innerHTML = `
    <div class="rw-menu-bg">
      <section class="rw-menu-panel">
        <h1 class="rw-title">Estrella del Amanecer</h1>
        <p class="rw-subtitle">Core Vanilla · Generación de Mundo + Sigilo D&amp;D</p>
        <div class="rw-menu-list">
          <button id="btn-new-game" class="rw-btn rw-btn--primary">Nuevo juego (Generar mundo)</button>
          <button id="btn-continue" class="rw-btn" ${canContinue ? '' : 'disabled'}>Continuar partida</button>
          <button id="btn-quick-seed" class="rw-btn">Generar semilla directa</button>
          <button id="btn-clear-save" class="rw-btn" ${canContinue ? '' : 'disabled'}>Borrar guardado local</button>
        </div>
      </section>
    </div>
  `;

  document.getElementById('btn-new-game').onclick = () => {
    uiState.selectedLocationId = uiState.draft.locations[0]?.id || null;
    uiState.screen = 'WORLD_GEN';
    render();
  };

  document.getElementById('btn-continue').onclick = () => {
    const saved = loadGame();
    if (!saved) return;
    uiState.game = saved;
    uiState.screen = 'PLAYING';
    render();
  };

  document.getElementById('btn-quick-seed').onclick = () => {
    uiState.draft = rerollWorldDraft(uiState.draft, palette);
    uiState.selectedLocationId = uiState.draft.locations[0]?.id || null;
    uiState.screen = 'WORLD_GEN';
    render();
  };

  document.getElementById('btn-clear-save').onclick = () => {
    localStorage.removeItem(SAVE_KEY);
    render();
  };
}

function renderWorldGen() {
  const d = uiState.draft;
  const selectedLoc = d.locations.find((l) => l.id === uiState.selectedLocationId) || d.locations[0];
  uiState.selectedLocationId = selectedLoc.id;

  const biomeLabel = d.biome?.label || d.biome?.id || 'Desconocido';

  appEl.innerHTML = `
    <div class="rw-creator">
      <section class="rw-card">
        <h2>Generador de Mundo</h2>
        <label class="rw-field">
          Semilla
          <input id="inp-seed" type="number" value="${d.seed}" />
        </label>
        <label class="rw-field">
          Bioma
          <select id="sel-biome">
            ${BIOMES.map((b) => `<option value="${b.id}" ${b.id === d.biome.id ? 'selected' : ''}>${b.label}</option>`).join('')}
          </select>
        </label>
        <div class="rw-row">
          <button id="btn-apply-seed" class="rw-btn rw-btn--compact">Generar</button>
          <button id="btn-reroll" class="rw-btn rw-btn--compact">Rerollear mundo</button>
        </div>
        <div class="rw-meta-grid">
          <div class="rw-kv"><span>Rerolls</span><strong>${d.rerollCount}</strong></div>
          <div class="rw-kv"><span>Transitable</span><strong>${d.stats.walkablePct}%</strong></div>
          <div class="rw-kv"><span>Cobertura</span><strong>${d.stats.coverTiles}</strong></div>
          <div class="rw-kv"><span>Obstáculos</span><strong>${d.stats.obstacles}</strong></div>
          ${d.type === 'azgaar' ? `
          <div class="rw-kv"><span>Provincias</span><strong>${d.stats.provinces}</strong></div>
          <div class="rw-kv"><span>Ciudades</span><strong>${d.stats.burgs}</strong></div>
          ` : ''}
        </div>
        <h3>Locación inicial</h3>
        <div class="rw-menu-list">
          ${d.locations.map((loc) => `
            <button class="rw-btn loc-pick ${loc.id === selectedLoc.id ? 'rw-btn--primary' : ''}" data-loc="${loc.id}">
              ${loc.label} · (${loc.x},${loc.y}) · Amenaza: ${loc.threat}
            </button>
          `).join('')}
        </div>
        <div class="rw-row">
          <button id="btn-back-menu" class="rw-btn rw-btn--compact">Volver</button>
          <button id="btn-start-run" class="rw-btn rw-btn--primary rw-btn--compact">Iniciar en locación</button>
        </div>
      </section>
      <section class="rw-map-wrap">
        <canvas id="world-canvas" class="rw-canvas" width="512" height="512"></canvas>
        <div id="hover-readout" class="rw-subtitle" style="margin:0">Pasa el cursor o haz clic sobre una locación para inspeccionar.</div>
      </section>
    </div>
  `;

  const canvas = document.getElementById('world-canvas');
  drawWorldCanvas(canvas, d, null, selectedLoc);

  canvas.onmousemove = (ev) => {
    const rect = canvas.getBoundingClientRect();
    const size = d.chunk.size;
    const x = Math.min(size - 1, Math.max(0, Math.floor(((ev.clientX - rect.left) / rect.width) * size)));
    const y = Math.min(size - 1, Math.max(0, Math.floor(((ev.clientY - rect.top) / rect.height) * size)));
    const type = d.grid[y][x];
    const env = d.chunk.environmentVars[y][x];
    document.getElementById('hover-readout').textContent =
      `Tile (${x},${y}) · ${TILE_LABELS[type] || type} · ruido x${env.noiseMultiplier} · perc ${env.perceptionModifier >= 0 ? '+' : ''}${env.perceptionModifier}`;
  };

  canvas.onclick = (ev) => {
    const rect = canvas.getBoundingClientRect();
    const size = d.chunk.size;
    const x = Math.min(size - 1, Math.max(0, Math.floor(((ev.clientX - rect.left) / rect.width) * size)));
    const y = Math.min(size - 1, Math.max(0, Math.floor(((ev.clientY - rect.top) / rect.height) * size)));
    const nearest = d.locations.reduce((best, loc) => {
      const dist = Math.hypot(loc.x - x, loc.y - y);
      return dist < best.dist ? { loc, dist } : best;
    }, { loc: selectedLoc, dist: Infinity }).loc;
    uiState.selectedLocationId = nearest.id;
    render();
  };

  document.getElementById('btn-apply-seed').onclick = () => {
    const seed = Number(document.getElementById('inp-seed').value) || 1337;
    const biomeId = document.getElementById('sel-biome').value;
    uiState.draft = generateWorldDraft({ seed, biomeId, branchId: `draft-${seed}`, palette, size: d.chunk?.size || 16 });
    uiState.selectedLocationId = uiState.draft.locations[0]?.id || null;
    render();
  };

  document.getElementById('btn-reroll').onclick = () => {
    uiState.draft = rerollWorldDraft(uiState.draft, palette);
    uiState.selectedLocationId = uiState.draft.locations[0]?.id || null;
    render();
  };

  for (const btn of document.querySelectorAll('.loc-pick')) {
    btn.onclick = () => {
      uiState.selectedLocationId = btn.dataset.loc;
      render();
    };
  }

  document.getElementById('btn-back-menu').onclick = () => {
    uiState.screen = 'MAIN_MENU';
    render();
  };

  document.getElementById('btn-start-run').onclick = startNewGameInLocation;
}

function renderPlaying() {
  const g = uiState.game;
  const chunk = g.chunk.typeGrid ? g.chunk : chunkFromTypeGrid('chunk', 0, 0, g.grid || []);

  appEl.innerHTML = `
    <div class="rw-hud">
      <header class="rw-topbar">
        <div><strong>${g.location.label}</strong> · Bioma: ${g.biome.label} · Semilla: ${g.seed} · Tick: ${g.tick} · Tipo: ${g.type || 'classic'}</div>
        <div class="rw-row">
          <button id="btn-hud-world" class="rw-btn rw-btn--compact">Regenerar mundo</button>
          <button id="btn-hud-menu" class="rw-btn rw-btn--compact">Menú principal</button>
        </div>
      </header>
      <div class="rw-game-grid">
        <section class="rw-map-wrap">
          <canvas id="play-canvas" class="rw-canvas" width="512" height="512"></canvas>
        </section>
        <aside class="rw-card">
          <h2>Control Local</h2>
          <div class="rw-kv"><span>Posición</span><strong>(${g.player.x}, ${g.player.y})</strong></div>
          <div class="rw-kv"><span>Casilla</span><strong>${getTile(chunk, g.player.x, g.player.y) || '?'}</strong></div>
          <div class="rw-row">
            <button id="m-up" class="rw-btn rw-btn--compact">Norte (W)</button>
            <button id="m-down" class="rw-btn rw-btn--compact">Sur (S)</button>
            <button id="m-left" class="rw-btn rw-btn--compact">Oeste (A)</button>
            <button id="m-right" class="rw-btn rw-btn--compact">Este (D)</button>
          </div>
          <h3>Registro</h3>
          <div class="rw-log">
            ${(g.logs || []).slice().reverse().map((l) => `
              <div class="${l.level === 'WARN' ? 'rw-log-warn' : 'rw-log-info'}">[t${l.tick}] ${l.message}</div>
            `).join('')}
          </div>
        </aside>
      </div>
    </div>
  `;

  drawWorldCanvas(document.getElementById('play-canvas'), g, g.player, g.location);

  document.getElementById('m-up').onclick = () => stepPlayer(0, -1);
  document.getElementById('m-down').onclick = () => stepPlayer(0, 1);
  document.getElementById('m-left').onclick = () => stepPlayer(-1, 0);
  document.getElementById('m-right').onclick = () => stepPlayer(1, 0);

  document.getElementById('btn-hud-world').onclick = () => {
    uiState.screen = 'WORLD_GEN';
    render();
  };
  document.getElementById('btn-hud-menu').onclick = () => {
    uiState.screen = 'MAIN_MENU';
    render();
  };
}

function render() {
  if (uiState.screen === 'MAIN_MENU') renderMainMenu();
  else if (uiState.screen === 'WORLD_GEN') renderWorldGen();
  else renderPlaying();
}

render();
