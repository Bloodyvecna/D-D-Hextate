// web/app.js
import { createGameCore } from "../core/index.js";
import { createInitialState } from "../core/state/schema.js";
import { cloneState } from "../core/state/clone.js";
import { resolveCheck } from "../core/dice/formulas.js";
import { resolveStealthControl } from "../core/rules/stealth_control.js";
import { runWorldTick } from "../core/engine/worldTick.js";

const statusBar = document.getElementById("statusBar");
const errorBox = document.getElementById("errorBox");
const localGrid = document.getElementById("localGrid");
const logOutput = document.getElementById("logOutput");

function showError(err) {
  const text = String(err?.stack || err?.message || err);
  if (errorBox) {
    errorBox.style.display = "block";
    errorBox.textContent = text;
  }
  if (statusBar) {
    statusBar.textContent = "Error en la ejecución del chunk campamento.";
  }
}

function clearError() {
  if (errorBox) {
    errorBox.style.display = "none";
    errorBox.textContent = "";
  }
}

window.addEventListener("error", (ev) => showError(ev.error || ev.message));
window.addEventListener("unhandledrejection", (ev) => showError(ev.reason));

export function createCampamentoChunk(seed = 777) {
  return createInitialState({
    seed,
    phase: "exploration",
    worldClock: {
      day: 1,
      timeBlock: "dusk",
      weather: "clear",
    },
    player: {
      id: "player",
      name: "Operativo",
      classId: "stalker",
      attributes: { FUE: 15, DES: 16, CON: 12, INT: 11, SAB: 12, CAR: 10 },
      position: { zoneId: "campamento", x: 1, y: 2 },
      hp: { current: 20, max: 20 },
      sanity: 45,
      insanity: 72,
      stealthState: "hidden",
      extraDice: ["1d6"],
      inventory: ["cuerda_utilitaria", "hoja_tactica"],
    },
    activeZone: {
      id: "campamento",
      name: "Chunk Campamento",
      adjacentZoneIds: ["perimetro_norte", "camino_llano"],
      grid: {
        width: 16,
        height: 16,
        obstacles: [
          { x: 3, y: 1, blocksVision: true },
          { x: 3, y: 2, blocksVision: true },
          { x: 5, y: 4, blocksVision: true },
          { x: 6, y: 4, blocksVision: true },
        ],
        interactiveProps: [
          { id: "pipe_01", type: "pipe", x: 2, y: 2 },
          { id: "tent_cover_01", type: "tent_cover", x: 1, y: 3 },
        ],
      },
      enemies: [
        {
          id: "guard_camp_01",
          name: "Centinela de Fogata",
          archetype: "guard",
          position: { x: 2, y: 2 },
          hp: { current: 12, max: 12 },
          stats: { armorClass: 12, nerveMod: -3, grappleMod: 1 },
          awareness: { level: "ignorante", meter: 0, hasLineOfSight: false },
          disgust: { meter: 30, threshold: 40, lastCheck: null },
        },
        {
          id: "guard_camp_02",
          name: "Vigía de Carpa",
          archetype: "guard",
          position: { x: 4, y: 2 },
          hp: { current: 12, max: 12 },
          stats: { armorClass: 12, nerveMod: -2, grappleMod: 0 },
          awareness: { level: "ignorante", meter: 0, hasLineOfSight: false },
          disgust: { meter: 20, threshold: 40, lastCheck: null },
        },
        {
          id: "guard_camp_03",
          name: "Custodio Tras Muro",
          archetype: "guard",
          position: { x: 7, y: 5 },
          hp: { current: 14, max: 14 },
          stats: { armorClass: 13, nerveMod: 3, grappleMod: 2 },
          awareness: { level: "ignorante", meter: 0, hasLineOfSight: false },
          disgust: { meter: 0, threshold: 40, lastCheck: null },
        },
      ],
    },
    distantRegions: {
      perimetro_norte: {
        tension: 4,
        eventChance: 0.55,
        eventPool: ["patrol_shift", "supply_raid", "faction_rumor"],
      },
      camino_llano: {
        tension: 2,
        eventChance: 0.4,
        eventPool: ["faction_rumor", "unrest_spike", "patrol_shift"],
      },
    },
  });
}

function createResolver() {
  return function resolveAction(state, action, roller) {
    const nextState = cloneState(state);
    nextState.meta.turn += 1;
    const t = nextState.meta.turn;
    const b = nextState.meta.branchId;

    if (action?.type === "move") {
      const dx = Number(action.dx) || 0;
      const dy = Number(action.dy) || 0;
      const from = {
        x: Number(nextState.player.position.x) || 0,
        y: Number(nextState.player.position.y) || 0,
      };
      const maxX = Math.max(0, (Number(nextState.activeZone.grid.width) || 16) - 1);
      const maxY = Math.max(0, (Number(nextState.activeZone.grid.height) || 16) - 1);

      const to = {
        x: Math.max(0, Math.min(maxX, from.x + dx)),
        y: Math.max(0, Math.min(maxY, from.y + dy)),
      };

      nextState.player.position.x = to.x;
      nextState.player.position.y = to.y;

      return {
        nextState,
        mechanicResult: {
          actionType: "move",
          success: true,
          from,
          to,
          noiseLevel: 1,
          evaluateDetection: true,
        },
        advanceWorld: false,
        fallbackNarration: `[T${t}][${b}] Movimiento en [campamento] de (${from.x},${from.y}) a (${to.x},${to.y}).`,
      };
    }

    if (action?.type === "attack") {
      const target = nextState.activeZone.enemies.find((e) => e.alive && !e.captured);
      if (!target) {
        return {
          nextState,
          mechanicResult: { actionType: "attack", success: false, noiseLevel: 0 },
          advanceWorld: false,
          fallbackNarration: `[T${t}][${b}] Sin objetivos activos en [campamento].`,
        };
      }

      const check = resolveCheck(roller, {
        abilityScore: nextState.player.attributes.DES,
        proficiencyBonus: 2,
        proficient: true,
        dc: target.stats.armorClass,
        extraDice: nextState.player.extraDice,
      });

      const dmg = check.success ? Math.max(1, check.combinedTotal) : 0;
      target.hp.current = Math.max(0, target.hp.current - dmg);
      target.alive = target.hp.current > 0;
      nextState.player.stealthState = "exposed";

      return {
        nextState,
        mechanicResult: {
          actionType: "attack",
          success: check.success,
          damage: dmg,
          noiseLevel: 6,
          evaluateDetection: true,
        },
        advanceWorld: false,
        fallbackNarration: `[T${t}][${b}] Ataque contra ${target.name}: ${dmg} de daño.`,
      };
    }

    if (action?.type === "stealth_control") {
      const target = nextState.activeZone.enemies.find((e) => e.alive && !e.captured);
      const out = resolveStealthControl(nextState, roller, {
        mode: action.mode,
        targetEnemyId: target?.id ?? null,
        propId: "pipe_01",
        chainCount: action.mode === "brutal_execution" ? 2 : 1,
        brutality: 90,
        witnessRadius: 8,
        baseDc: 13,
      });

      return {
        nextState: out.nextState,
        mechanicResult: {
          actionType: "stealth_control",
          success: out.success,
          reason: out.reason,
          noiseLevel: out.noiseLevel,
          evaluateDetection: true,
          brutalDisgustOptions: out.brutalDisgustOptions,
        },
        advanceWorld: false,
        fallbackNarration: `[T${t}][${b}] ${action.mode}: ${out.reason}.`,
      };
    }

    if (action?.type === "world_tick") {
      return {
        nextState,
        mechanicResult: {
          actionType: "world_tick",
          success: true,
          noiseLevel: 0,
          evaluateDetection: true,
        },
        advanceWorld: true,
        fallbackNarration: `[T${t}][${b}] Tick de regiones lejanas ejecutado.`,
      };
    }

    return {
      nextState,
      mechanicResult: { actionType: action?.type ?? "noop", success: true, noiseLevel: 0 },
      advanceWorld: false,
      fallbackNarration: `[T${t}][${b}] Acción resuelta en [campamento].`,
    };
  };
}

let branchCounter = 1;
let core = createGameCore({
  seed: 777,
  initialState: createCampamentoChunk(777),
  resolverFn: createResolver(),
  worldTickFn: runWorldTick,
});

function render() {
  clearError();
  const s = core.getState();
  const p = s.player;
  const enemiesAlive = s.activeZone.enemies.filter((e) => e.alive && !e.captured);

  statusBar.textContent =
    `Chunk: ${s.activeZone.id} | Rama: ${s.meta.branchId} | Turno: ${s.meta.turn} | Fase: ${s.meta.phase} | ` +
    `Pos: (X:${p.position.x}, Y:${p.position.y}) | HP: ${p.hp.current}/${p.hp.max} | ` +
    `Insanidad: ${p.insanity} | Sigilo: ${p.stealthState} | Enemigos activos: ${enemiesAlive.length} | ` +
    `Rumores/Eventos: ${s.pendingRumorsAndEvents.length}`;

  const viewSize = 8;
  const startX = Math.max(0, p.position.x - 3);
  const startY = Math.max(0, p.position.y - 3);
  const obstacles = new Set(
    (s.activeZone.grid.obstacles || []).map((o) => `${o.x},${o.y}`)
  );

  localGrid.innerHTML = "";
  for (let y = startY; y < startY + viewSize; y += 1) {
    for (let x = startX; x < startX + viewSize; x += 1) {
      const cell = document.createElement("div");
      cell.className = "cell";

      const isPlayer = p.position.x === x && p.position.y === y;
      const enemyHere = enemiesAlive.find((e) => e.position.x === x && e.position.y === y);
      const isObs = obstacles.has(`${x},${y}`);

      if (isPlayer) {
        cell.classList.add("player");
        cell.textContent = "P";
      } else if (enemyHere) {
        cell.classList.add("enemy");
        cell.textContent = enemyHere.conditions.includes("aterrorizado")
          ? "T!"
          : enemyHere.conditions.includes("nauseas_vomito")
          ? "V!"
          : "E";
      } else if (isObs) {
        cell.classList.add("obstacle");
        cell.textContent = "#";
      } else {
        cell.textContent = "·";
      }
      localGrid.appendChild(cell);
    }
  }

  const eventsSummary =
    s.pendingRumorsAndEvents.length > 0
      ? `\n--- Eventos Lejanos (${s.pendingRumorsAndEvents.length}) ---\n` +
        s.pendingRumorsAndEvents
          .slice(-6)
          .map((ev) => `[${ev.regionId}] ${ev.type} (sev:${ev.severity}, tension:${ev.tension})`)
          .join("\n")
      : "";

  logOutput.textContent = `${core.exportLogs("text")}${eventsSummary}`;
}

function bindStep(id, actionOrFn) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("click", async () => {
    try {
      if (typeof actionOrFn === "function") {
        actionOrFn();
      } else {
        await core.step(actionOrFn);
      }
      render();
    } catch (err) {
      showError(err);
    }
  });
}

bindStep("btnMoveNorth", { type: "move", dx: 0, dy: -1 });
bindStep("btnMoveSouth", { type: "move", dx: 0, dy: 1 });
bindStep("btnMoveWest", { type: "move", dx: -1, dy: 0 });
bindStep("btnMoveEast", { type: "move", dx: 1, dy: 0 });
bindStep("btnAttack", { type: "attack" });
bindStep("btnBrutalExec", { type: "stealth_control", mode: "brutal_execution" });
bindStep("btnSubmit", { type: "stealth_control", mode: "grapple_submit" });
bindStep("btnWorldTick", { type: "world_tick" });

bindStep("btnFork", () => {
  branchCounter += 1;
  core = core.forkBranch(`rama_${branchCounter}`);
});

bindStep("btnReset", () => {
  branchCounter = 1;
  core = createGameCore({
    seed: 777,
    initialState: createCampamentoChunk(777),
    resolverFn: createResolver(),
    worldTickFn: runWorldTick,
  });
});

const copyBtn = document.getElementById("btnCopyLogs");
if (copyBtn) {
  copyBtn.addEventListener("click", async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(logOutput.textContent || "");
      }
    } catch (err) {
      showError(err);
    }
  });
}

try {
  render();
} catch (err) {
  showError(err);
}