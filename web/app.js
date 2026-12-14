// web/app.js
import { createGameCore } from "../core/index.js";
import { createInitialState } from "../core/state/schema.js";
import { resolveCheck } from "../core/dice/formulas.js";
import { resolveStealthControl } from "../core/rules/stealth_control.js";

function buildInitialState() {
  return createInitialState({
    seed: 777,
    player: {
      id: "player",
      name: "Operativo",
      attributes: { FUE: 15, DES: 16, CON: 12, INT: 11, SAB: 12, CAR: 10 },
      position: { zoneId: "sector_01", x: 1, y: 1 },
      sanity: 45,
      insanity: 70,
      stealthState: "hidden",
      extraDice: ["1d6"],
    },
    activeZone: {
      id: "sector_01",
      name: "Sector Activo",
      adjacentZoneIds: ["sector_02"],
      grid: {
        width: 16,
        height: 16,
        obstacles: [{ x: 3, y: 3, blocksVision: true }],
        interactiveProps: [{ id: "pipe_01", type: "pipe", x: 2, y: 1 }],
      },
      enemies: [
        {
          id: "enemy_01",
          name: "Centinela",
          position: { x: 2, y: 1 },
          hp: { current: 12, max: 12 },
          stats: { armorClass: 12, nerveMod: -2, grappleMod: 1 },
          awareness: { level: "ignorante", meter: 0, hasLineOfSight: false },
          disgust: { meter: 25, threshold: 40, lastCheck: null },
        },
        {
          id: "enemy_02",
          name: "Vigía Tras Muro",
          position: { x: 4, y: 4 },
          hp: { current: 12, max: 12 },
          stats: { armorClass: 12, nerveMod: 2, grappleMod: 0 },
          awareness: { level: "ignorante", meter: 0, hasLineOfSight: false },
          disgust: { meter: 0, threshold: 40, lastCheck: null },
        },
      ],
    },
  });
}

function createResolver() {
  return function resolveAction(state, action, roller) {
    const nextState = structuredClone(state);
    nextState.meta.turn += 1;
    const t = nextState.meta.turn;
    const b = nextState.meta.branchId;

    if (action?.type === "move") {
      const dx = Number(action.dx) || 0;
      const dy = Number(action.dy) || 0;
      const from = { x: nextState.player.position.x, y: nextState.player.position.y };
      const to = {
        x: Math.max(0, Math.min(nextState.activeZone.grid.width - 1, from.x + dx)),
        y: Math.max(0, Math.min(nextState.activeZone.grid.height - 1, from.y + dy)),
      };
      nextState.player.position.x = to.x;
      nextState.player.position.y = to.y;

      return {
        nextState,
        mechanicResult: {
          actionType: "move",
          success: true,
          noiseLevel: 1,
          evaluateDetection: true,
        },
        advanceWorld: false,
        fallbackNarration: `[T${t}][${b}] Movimiento a (${to.x}, ${to.y}).`,
      };
    }

    if (action?.type === "attack") {
      const target = nextState.activeZone.enemies.find((e) => e.alive && !e.captured);
      if (!target) {
        return {
          nextState,
          mechanicResult: { actionType: "attack", success: false, noiseLevel: 0 },
          advanceWorld: false,
          fallbackNarration: `[T${t}][${b}] Sin objetivos activos.`,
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
        brutality: 85,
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

    return {
      nextState,
      mechanicResult: { actionType: action?.type ?? "noop", success: true, noiseLevel: 0 },
      advanceWorld: false,
      fallbackNarration: `[T${t}][${b}] Acción resuelta.`,
    };
  };
}

let branchCounter = 1;
let core = createGameCore({
  seed: 777,
  initialState: buildInitialState(),
  resolverFn: createResolver(),
});

const statusBar = document.getElementById("statusBar");
const localGrid = document.getElementById("localGrid");
const logOutput = document.getElementById("logOutput");

function render() {
  const s = core.getState();
  const p = s.player;
  const enemiesAlive = s.activeZone.enemies.filter((e) => e.alive && !e.captured);

  statusBar.textContent =
    `Rama: ${s.meta.branchId} | Turno: ${s.meta.turn} | Fase: ${s.meta.phase} | ` +
    `Pos: (${p.position.x}, ${p.position.y}) | HP: ${p.hp.current}/${p.hp.max} | ` +
    `Insanidad: ${p.insanity} | Sigilo: ${p.stealthState} | Enemigos activos: ${enemiesAlive.length}`;

  // Ventana local 8x8 centrada alrededor del jugador para mantener bajo consumo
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

  logOutput.textContent = core.exportLogs("text");
}

document.getElementById("btnMoveEast").addEventListener("click", async () => {
  await core.step({ type: "move", dx: 1, dy: 0 });
  render();
});

document.getElementById("btnMoveNorth").addEventListener("click", async () => {
  await core.step({ type: "move", dx: 0, dy: -1 });
  render();
});

document.getElementById("btnAttack").addEventListener("click", async () => {
  await core.step({ type: "attack" });
  render();
});

document.getElementById("btnBrutalExec").addEventListener("click", async () => {
  await core.step({ type: "stealth_control", mode: "brutal_execution" });
  render();
});

document.getElementById("btnSubmit").addEventListener("click", async () => {
  await core.step({ type: "stealth_control", mode: "grapple_submit" });
  render();
});

document.getElementById("btnFork").addEventListener("click", () => {
  branchCounter += 1;
  core = core.forkBranch(`rama_${branchCounter}`);
  render();
});

document.getElementById("btnReset").addEventListener("click", () => {
  branchCounter = 1;
  core = createGameCore({
    seed: 777,
    initialState: buildInitialState(),
    resolverFn: createResolver(),
  });
  render();
});

document.getElementById("btnCopyLogs").addEventListener("click", async () => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(core.exportLogs("text"));
  }
});

render();