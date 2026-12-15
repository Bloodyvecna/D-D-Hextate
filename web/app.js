// web/app.js
const statusBar = document.getElementById("statusBar");
const metersBar = document.getElementById("metersBar");
const errorBox = document.getElementById("errorBox");
const localGrid = document.getElementById("localGrid");
const logOutput = document.getElementById("logOutput");
const contextMenu = document.getElementById("contextMenu");

function reportError(err) {
  const msg = String(err?.stack || err?.message || err);
  if (statusBar) {
    statusBar.textContent = "Fallo al inicializar el chunk campamento.";
  }
  if (errorBox) {
    errorBox.style.display = "block";
    errorBox.textContent = msg;
  }
  if (logOutput && !logOutput.textContent) {
    logOutput.textContent = msg;
  }
}

window.addEventListener("error", (ev) => reportError(ev.error || ev.message));
window.addEventListener("unhandledrejection", (ev) => reportError(ev.reason));

async function boot() {
  if (statusBar) {
    statusBar.textContent = "Importando módulos de ../core/...";
  }

  const [
    { createGameCore },
    { createInitialState },
    { cloneState },
    { resolveCheck },
    { resolveStealthControl },
    { evaluateBrutalActionAccess, stabilizeSanity },
    { runWorldTick },
  ] = await Promise.all([
    import("../core/index.js"),
    import("../core/state/schema.js"),
    import("../core/state/clone.js"),
    import("../core/dice/formulas.js"),
    import("../core/rules/stealth_control.js"),
    import("../core/rules/sanity_disgust.js"),
    import("../core/engine/worldTick.js"),
  ]);

  let selectedCell = null;
  let branchCounter = 1;

  function closeContextMenu() {
    selectedCell = null;
    if (contextMenu) {
      contextMenu.style.display = "none";
      contextMenu.innerHTML = "";
    }
  }

  document.addEventListener("click", (ev) => {
    if (
      contextMenu &&
      localGrid &&
      !contextMenu.contains(ev.target) &&
      !localGrid.contains(ev.target)
    ) {
      closeContextMenu();
      render();
    }
  });

  function createCampamentoChunk(seed = 777) {
    return createInitialState({
      seed,
      phase: "exploration",
      worldClock: { day: 1, timeBlock: "dusk", weather: "clear" },
      player: {
        id: "player",
        name: "Operativo",
        classId: "stalker",
        attributes: { FUE: 15, DES: 16, CON: 12, INT: 11, SAB: 12, CAR: 10 },
        position: { zoneId: "campamento", x: 1, y: 2 },
        hp: { current: 20, max: 20 },
        sanity: 48,
        insanity: 68,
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
            { id: "tent_cover_01", type: "tent_cover", x: 1, y: 4 },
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
      const access = evaluateBrutalActionAccess(nextState.player);

      if (action?.type === "move_to") {
        const from = {
          x: Number(nextState.player.position.x) || 0,
          y: Number(nextState.player.position.y) || 0,
        };
        const maxX = (Number(nextState.activeZone.grid.width) || 16) - 1;
        const maxY = (Number(nextState.activeZone.grid.height) || 16) - 1;
        const to = {
          x: Math.max(0, Math.min(maxX, Number(action.x) || 0)),
          y: Math.max(0, Math.min(maxY, Number(action.y) || 0)),
        };

        const isBlocked = (nextState.activeZone.grid.obstacles || []).some(
          (o) => o.x === to.x && o.y === to.y
        );
        if (isBlocked) {
          return {
            nextState,
            mechanicResult: { actionType: "move_to", success: false, noiseLevel: 0 },
            advanceWorld: false,
            fallbackNarration: `[T${t}][${b}] Camino bloqueado en (${to.x}, ${to.y}).`,
          };
        }

        const dist = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
        const stealthMode = Boolean(action.stealth);
        if (stealthMode) {
          nextState.player.stealthState = "hidden";
        }

        const baseNoise = stealthMode ? 1 : Math.max(2, Math.min(5, dist));
        const noiseLevel = baseNoise + access.rollModifiers.stealthNoisePenalty;

        nextState.player.position.x = to.x;
        nextState.player.position.y = to.y;

        return {
          nextState,
          mechanicResult: {
            actionType: "move_to",
            success: true,
            from,
            to,
            noiseLevel,
            evaluateDetection: true,
          },
          advanceWorld: false,
          fallbackNarration: `[T${t}][${b}] Desplazamiento a (${to.x}, ${to.y}).`,
        };
      }

      if (action?.type === "attack") {
        const target = nextState.activeZone.enemies.find(
          (e) => e.alive && !e.captured && e.id === action.targetEnemyId
        );
        if (!target) {
          return {
            nextState,
            mechanicResult: { actionType: "attack", success: false, noiseLevel: 0 },
            advanceWorld: false,
            fallbackNarration: `[T${t}][${b}] Objetivo no válido.`,
          };
        }

        const check = resolveCheck(roller, {
          abilityScore: nextState.player.attributes.DES,
          proficiencyBonus: 2,
          proficient: true,
          circumstanceMod: access.rollModifiers.precisionMod,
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
            noiseLevel: 6 + access.rollModifiers.stealthNoisePenalty,
            evaluateDetection: true,
          },
          advanceWorld: false,
          fallbackNarration: `[T${t}][${b}] Ataque a ${target.name}: ${dmg} de daño.`,
        };
      }

      if (action?.type === "stealth_control") {
        const out = resolveStealthControl(nextState, roller, {
          mode: action.mode,
          targetEnemyId: action.targetEnemyId ?? null,
          propId: action.propId ?? null,
          chainCount: action.mode === "brutal_execution" ? 2 : 1,
          brutality: 90,
          witnessRadius: 8,
          baseDc: 13,
        });

        if (out.brutalDisgustOptions) {
          out.brutalDisgustOptions.actionExecuted = out.success;
        }

        return {
          nextState: out.nextState,
          mechanicResult: {
            actionType: "stealth_control",
            success: out.success,
            reason: out.reason,
            noiseLevel: out.noiseLevel + access.rollModifiers.stealthNoisePenalty,
            evaluateDetection: true,
            brutalDisgustOptions: out.brutalDisgustOptions,
          },
          advanceWorld: false,
          fallbackNarration: `[T${t}][${b}] ${action.mode}: ${out.reason}.`,
        };
      }

      if (action?.type === "stabilize") {
        const res = stabilizeSanity(nextState, { sanityGain: 6, insanityDecay: 5 });
        return {
          nextState: res.nextState,
          mechanicResult: {
            actionType: "stabilize",
            success: true,
            noiseLevel: 0,
            evaluateDetection: true,
          },
          advanceWorld: false,
          fallbackNarration: `[T${t}][${b}] Respiración y control mental aplicados.`,
        };
      }

      if (action?.type === "use_prop") {
        nextState.player.stealthState = "hidden";
        return {
          nextState,
          mechanicResult: {
            actionType: "use_prop",
            success: true,
            propId: action.propId,
            noiseLevel: 0,
            evaluateDetection: true,
          },
          advanceWorld: false,
          fallbackNarration: `[T${t}][${b}] Cobertura / prop [${action.propId}] aprovechado.`,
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
        fallbackNarration: `[T${t}][${b}] Acción resuelta.`,
      };
    };
  }

  let core = createGameCore({
    seed: 777,
    initialState: createCampamentoChunk(777),
    resolverFn: createResolver(),
    worldTickFn: runWorldTick,
  });

  function openRimWorldContextMenu(clientX, clientY, cellInfo) {
    const s = core.getState();
    const access = evaluateBrutalActionAccess(s.player);
    contextMenu.innerHTML = "";

    const title = document.createElement("div");
    title.className = "context-title";
    title.textContent = `Celda (${cellInfo.x}, ${cellInfo.y}) — ${cellInfo.label}`;
    contextMenu.appendChild(title);

    const items = [];
    if (cellInfo.isObstacle) {
      items.push({ label: "Muro / Obstáculo (bloquea paso)", disabled: true });
    } else if (cellInfo.enemy) {
      const e = cellInfo.enemy;
      const propHere = (s.activeZone.grid.interactiveProps || []).find(
        (pr) => pr.x === e.position.x && pr.y === e.position.y
      );

      items.push({
        label: `Atacar a ${e.name} (HP ${e.hp.current}/${e.hp.max})`,
        danger: true,
        action: { type: "attack", targetEnemyId: e.id },
      });
      items.push({
        label: `Ejecución sigilosa (${e.name})`,
        action: {
          type: "stealth_control",
          mode: "stealth_execution",
          targetEnemyId: e.id,
          propId: propHere?.id ?? null,
        },
      });
      items.push({
        label: access.allowed
          ? `Ejecución brutal + Asco (Cadena x${access.maxChain})`
          : "Ejecución brutal (Requiere Insanidad >= 50)",
        danger: true,
        disabled: !access.allowed,
        action: {
          type: "stealth_control",
          mode: "brutal_execution",
          targetEnemyId: e.id,
          propId: propHere?.id ?? null,
        },
      });
      items.push({
        label: `Someter / Forcejeo (${e.name})`,
        action: {
          type: "stealth_control",
          mode: "grapple_submit",
          targetEnemyId: e.id,
        },
      });
    } else {
      if (!cellInfo.isPlayer) {
        items.push({
          label: `Moverse en sigilo a (${cellInfo.x}, ${cellInfo.y})`,
          action: { type: "move_to", x: cellInfo.x, y: cellInfo.y, stealth: true },
        });
        items.push({
          label: `Avanzar rápido a (${cellInfo.x}, ${cellInfo.y})`,
          action: { type: "move_to", x: cellInfo.x, y: cellInfo.y, stealth: false },
        });
      }
      if (cellInfo.prop) {
        items.push({
          label: `Usar prop [${cellInfo.prop.id}] (ocultarse)`,
          action: { type: "use_prop", propId: cellInfo.prop.id },
        });
      }
    }

    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "context-item";
      if (item.danger) btn.classList.add("danger");
      if (item.disabled) btn.classList.add("disabled");
      btn.textContent = item.label;

      if (!item.disabled && item.action) {
        btn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          closeContextMenu();
          try {
            await core.step(item.action);
            render();
          } catch (err) {
            reportError(err);
          }
        });
      }
      contextMenu.appendChild(btn);
    }

    contextMenu.style.display = "flex";
    const maxLeft = Math.max(8, window.innerWidth - 260);
    const maxTop = Math.max(8, window.innerHeight - 220);
    contextMenu.style.left = `${Math.min(clientX + 6, maxLeft)}px`;
    contextMenu.style.top = `${Math.min(clientY + 6, maxTop)}px`;
  }

  function render() {
    if (errorBox) {
      errorBox.style.display = "none";
      errorBox.textContent = "";
    }
    const s = core.getState();
    const p = s.player;
    const access = evaluateBrutalActionAccess(p);
    const enemiesAlive = s.activeZone.enemies.filter((e) => e.alive && !e.captured);

    statusBar.textContent =
      `Chunk: ${s.activeZone.id} | Rama: ${s.meta.branchId} | Turno: ${s.meta.turn} | ` +
      `Pos: (${p.position.x}, ${p.position.y}) | HP: ${p.hp.current}/${p.hp.max} | Enemigos: ${enemiesAlive.length}`;

    metersBar.innerHTML =
      `<span class="pill">Sanidad: <strong>${p.sanity}/100</strong></span>` +
      `<span class="pill">Insanidad: <strong>${p.insanity}/100</strong></span>` +
      `<span class="pill">Estado mental: <strong>${access.mentalState}</strong></span>` +
      `<span class="pill">Sigilo: <strong>${p.stealthState}</strong></span>` +
      `<span class="pill">Eventos lejanos: <strong>${s.pendingRumorsAndEvents.length}</strong></span>`;

    const viewSize = 8;
    const startX = Math.max(0, p.position.x - 3);
    const startY = Math.max(0, p.position.y - 3);
    const obstacles = new Set(
      (s.activeZone.grid.obstacles || []).map((o) => `${o.x},${o.y}`)
    );
    const propsMap = new Map(
      (s.activeZone.grid.interactiveProps || []).map((pr) => [`${pr.x},${pr.y}`, pr])
    );

    localGrid.innerHTML = "";
    for (let y = startY; y < startY + viewSize; y += 1) {
      for (let x = startX; x < startX + viewSize; x += 1) {
        const cell = document.createElement("div");
        cell.className = "cell";

        const isPlayer = p.position.x === x && p.position.y === y;
        const enemyHere = enemiesAlive.find((e) => e.position.x === x && e.position.y === y);
        const isObs = obstacles.has(`${x},${y}`);
        const propHere = propsMap.get(`${x},${y}`) ?? null;

        if (selectedCell && selectedCell.x === x && selectedCell.y === y) {
          cell.classList.add("selected");
        }

        let label = "Suelo";
        if (isPlayer) {
          cell.classList.add("player");
          cell.textContent = "P";
          label = "Operativo";
        } else if (enemyHere) {
          cell.classList.add("enemy");
          cell.textContent = enemyHere.conditions.includes("aterrorizado")
            ? "T!"
            : enemyHere.conditions.includes("nauseas_vomito")
            ? "V!"
            : "E";
          label = enemyHere.name;
        } else if (isObs) {
          cell.classList.add("obstacle");
          cell.textContent = "#";
          label = "Obstáculo";
        } else if (propHere) {
          cell.classList.add("prop");
          cell.textContent = "*";
          label = `Prop (${propHere.id})`;
        } else {
          cell.textContent = "·";
        }

        cell.addEventListener("click", (ev) => {
          ev.stopPropagation();
          selectedCell = { x, y };
          render();
          openRimWorldContextMenu(ev.clientX, ev.clientY, {
            x,
            y,
            label,
            isPlayer,
            isObstacle: isObs,
            enemy: enemyHere ?? null,
            prop: propHere,
          });
        });

        localGrid.appendChild(cell);
      }
    }

    const eventsSummary =
      s.pendingRumorsAndEvents.length > 0
        ? `\n--- Eventos Lejanos (${s.pendingRumorsAndEvents.length}) ---\n` +
          s.pendingRumorsAndEvents
            .slice(-5)
            .map((ev) => `[${ev.regionId}] ${ev.type} (sev:${ev.severity}, tension:${ev.tension})`)
            .join("\n")
        : "";

    logOutput.textContent = `${core.exportLogs("text")}${eventsSummary}`;
  }

  function bindGlobal(id, fn) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("click", async () => {
      closeContextMenu();
      try {
        await fn();
        render();
      } catch (err) {
        reportError(err);
      }
    });
  }

  bindGlobal("btnStabilize", () => core.step({ type: "stabilize" }));
  bindGlobal("btnWorldTick", () => core.step({ type: "world_tick" }));
  bindGlobal("btnFork", () => {
    branchCounter += 1;
    core = core.forkBranch(`rama_${branchCounter}`);
  });
  bindGlobal("btnReset", () => {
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
        reportError(err);
      }
    });
  }

  render();
}

boot().catch(reportError);