// web/app.js
const statusBar = document.getElementById("statusBar");
const metersBar = document.getElementById("metersBar");
const errorBox = document.getElementById("errorBox");
const localGrid = document.getElementById("localGrid");
const logOutput = document.getElementById("logOutput");
const testBadge = document.getElementById("testBadge");
const terminalForm = document.getElementById("terminalForm");
const cmdInput = document.getElementById("cmdInput");

function reportError(err) {
  const msg = String(err?.stack || err?.message || err);
  if (statusBar) statusBar.textContent = "Fallo en la terminal o en el core.";
  if (errorBox) {
    errorBox.style.display = "block";
    errorBox.textContent = msg;
  }
}

function clearError() {
  if (errorBox) {
    errorBox.style.display = "none";
    errorBox.textContent = "";
  }
}

function downloadTextFile(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function boot() {
  const [
    { createGameCore },
    { createInitialState },
    { cloneState },
    { resolveCheck },
    { resolveStealthControl },
    { evaluateInsanityAccess, resolveDisgustForWitnesses, stabilizeSanity },
    { runWorldTick },
    { createRng },
    { createAutoTestLogger, runAutoTests },
    { applyChunkPngAddon, moveChunkPlayer },
  ] = await Promise.all([
    import("../core/index.js"),
    import("../core/state/schema.js"),
    import("../core/state/clone.js"),
    import("../core/dice/formulas.js"),
    import("../core/rules/stealth_control.js"),
    import("../core/rules/sanity_disgust.js"),
    import("../core/engine/worldTick.js"),
    import("../core/dice/rng.js"),
    import("../core/engine/autotest_logger.js"),
    import("../core/maps/dndChunk.js"),
  ]);

  let selectedCell = null;
  let branchCounter = 1;
  let lastTestReport = "";
  let lastSeenCoreLogCount = 0;

  const logger = createAutoTestLogger({
    branchId: "main",
    source: "web_terminal",
    maxEntries: 2000,
  });

  function createCampamentoChunk(seed = 777, pngAddon = null) {
    const state = createInitialState({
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
            conditions: [],
            alive: true,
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
            conditions: [],
            alive: true,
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
            conditions: [],
            alive: true,
          },
        ],
      },
      distantRegions: {
        perimetro_norte: { tension: 4, eventChance: 0.55, cooldownDuration: 4, dischargeStep: 2.5, minTension: 1 },
        camino_llano: { tension: 2, eventChance: 0.4, cooldownDuration: 4, dischargeStep: 2.5, minTension: 1 },
      },
    });
    return pngAddon ? applyChunkPngAddon(state, pngAddon) : state;
  }

  function createResolver() {
    return function resolveAction(state, action, roller) {
      const nextState = cloneState(state);
      nextState.meta.turn += 1;
      const t = nextState.meta.turn;
      const b = nextState.meta.branchId;
      const access = evaluateInsanityAccess(nextState.player);

      if (action?.type === "move_to") {
        const toX = Math.trunc(Number(action.x));
        const toY = Math.trunc(Number(action.y));
        const moveResult = moveChunkPlayer(nextState, { x: toX, y: toY }, {
          stealth: action.stealth,
          noisePenalty: access.rollModifiers.stealthNoisePenalty,
        });
        if (!moveResult.success) {
          logger.record({
            turn: t,
            branchId: b,
            tag: "movement",
            level: moveResult.warning.level,
            message: moveResult.warning.code,
            payload: moveResult.warning,
          });
          return {
            nextState: moveResult.nextState,
            mechanicResult: {
              actionType: "move_to",
              success: false,
              noiseLevel: 0,
              warning: moveResult.warning,
            },
            advanceWorld: false,
            fallbackNarration: `[T${t}][${b}] Bloqueado en (${toX}, ${toY}).`,
          };
        }
        const movedState = moveResult.nextState;
        return {
          nextState: movedState,
          mechanicResult: {
            actionType: "move_to",
            success: true,
            noiseLevel: moveResult.noiseLevel,
            evaluateDetection: true,
          },
          advanceWorld: false,
          fallbackNarration: `[T${t}][${b}] Movido a (${toX}, ${toY}).`,
        };
      }

      if (action?.type === "attack") {
        const target = nextState.activeZone.enemies.find((e) => e.alive && !e.captured && e.id === action.targetEnemyId);
        if (!target) {
          return { nextState, mechanicResult: { actionType: "attack", success: false, noiseLevel: 0 }, advanceWorld: false };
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
          mechanicResult: { actionType: "attack", success: check.success, damage: dmg, noiseLevel: 6, evaluateDetection: true },
          advanceWorld: false,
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
        if (out.brutalDisgustOptions) out.brutalDisgustOptions.actionExecuted = out.success;
        return {
          nextState: out.nextState,
          mechanicResult: {
            actionType: "stealth_control",
            success: out.success,
            noiseLevel: out.noiseLevel + access.rollModifiers.stealthNoisePenalty,
            evaluateDetection: true,
            brutalDisgustOptions: out.brutalDisgustOptions,
          },
          advanceWorld: false,
        };
      }

      if (action?.type === "stabilize") {
        const res = stabilizeSanity(nextState, { sanityGain: 6, insanityDecay: 5 });
        return { nextState: res.nextState, mechanicResult: { actionType: "stabilize", success: true, noiseLevel: 0 }, advanceWorld: false };
      }

      if (action?.type === "world_tick") {
        const ticks = Math.max(1, Number(action.ticks) || 1);
        return {
          nextState,
          mechanicResult: { actionType: "world_tick", success: true, noiseLevel: 0, ticks },
          advanceWorld: true,
        };
      }

      return { nextState, mechanicResult: { actionType: action?.type || "noop", success: true, noiseLevel: 0 }, advanceWorld: false };
    };
  }

  let core = createGameCore({
    seed: 777,
    initialState: createCampamentoChunk(777, globalThis.DND_CHUNK_PNG_ADDON ?? null),
    resolverFn: createResolver(),
    worldTickFn: runWorldTick,
  });

  function syncCoreLogsToLogger() {
    const s = core.getState();
    const logs = s.logs || [];
    if (logs.length < lastSeenCoreLogCount) {
      lastSeenCoreLogCount = 0;
    }
    const fresh = logs.slice(lastSeenCoreLogCount);
    lastSeenCoreLogCount = logs.length;

    for (const item of fresh) {
      logger.record({
        turn: s.meta.turn,
        branchId: s.meta.branchId,
        tag: item.tag || "core",
        level: item.level || "INFO",
        message: item.message || "evento",
        payload: item.payload ?? null,
      });
    }
  }

  async function triggerAutotest(seeds = [777, 1337], worldTicksCount = 18, branchTries = []) {
    const s = core.getState();
    const res = await runAutoTests({
      logger,
      rngFactory: createRng,
      seeds,
      worldTicksCount,
      branchTries,
      evaluateInsanityAccess,
      resolveDisgustForWitnesses,
      runWorldTick,
      createGameCore,
      createInitialState,
      resolverFn: createResolver(),
    });
    const branchSummary = (res.branchReports || [])
      .map((br) => `${br.name}: ${br.branches.map((x) => `${x.branchId}(T${x.turn},N:${x.tensionNorth})`).join(" vs ")}`)
      .join(" | ");
    lastTestReport = branchSummary ? `${res.reportText}\nRamas: ${branchSummary}` : res.reportText;
    testBadge.textContent = res.ok
      ? `PASS ${res.summary.passed}/${res.summary.total}`
      : `FAIL ${res.summary.failed}/${res.summary.total}`;
    testBadge.className = `pill ${res.ok ? "pass" : "fail"}`;
    logger.record({
      turn: s.meta.turn,
      branchId: s.meta.branchId,
      tag: "autotest_summary",
      level: res.ok ? "INFO" : "ERROR",
      message: lastTestReport.replace(/\n/g, " | "),
    });
    render();
  }

  function render() {
    clearError();
    const s = core.getState();
    const p = s.player;
    const access = evaluateInsanityAccess(p);
    const enemiesAlive = s.activeZone.enemies.filter((e) => e.alive && !e.captured);

    statusBar.textContent =
      `Chunk: ${s.activeZone.id} | Rama: ${s.meta.branchId} | Turno: ${s.meta.turn} | ` +
      `Pos: (${p.position.x}, ${p.position.y}) | HP: ${p.hp.current}/${p.hp.max}`;

    const counts = logger.getCounts();
    metersBar.innerHTML =
      `<span class="pill">Sanidad: <strong>${p.sanity}/100</strong></span>` +
      `<span class="pill">Insanidad: <strong>${p.insanity}/100</strong></span>` +
      `<span class="pill">Estado: <strong>${access.mentalState}</strong></span>` +
      `<span class="pill">Logs: <strong>I:${counts.INFO} W:${counts.WARN} E:${counts.ERROR}</strong></span>`;

    const startX = Math.max(0, p.position.x - 3);
    const startY = Math.max(0, p.position.y - 3);
    const obsSet = new Set((s.activeZone.grid.obstacles || []).map((o) => `${o.x},${o.y}`));
    const propSet = new Set((s.activeZone.grid.interactiveProps || []).map((pr) => `${pr.x},${pr.y}`));

    localGrid.innerHTML = "";
    for (let y = startY; y < startY + 8; y += 1) {
      for (let x = startX; x < startX + 8; x += 1) {
        const cell = document.createElement("div");
        cell.className = "cell";
        const isPlayer = p.position.x === x && p.position.y === y;
        const enemy = enemiesAlive.find((e) => e.position.x === x && e.position.y === y);
        const isObs = obsSet.has(`${x},${y}`);
        const isProp = propSet.has(`${x},${y}`);

        if (selectedCell && selectedCell.x === x && selectedCell.y === y) cell.classList.add("selected");
        if (isPlayer) {
          cell.classList.add("player");
          cell.textContent = "P";
        } else if (enemy) {
          cell.classList.add("enemy");
          cell.textContent = enemy.conditions?.includes("aterrorizado") ? "T!" : enemy.conditions?.includes("nauseas_vomito") ? "V!" : "E";
        } else if (isObs) {
          cell.classList.add("obstacle");
          cell.textContent = "#";
        } else if (isProp) {
          cell.classList.add("prop");
          cell.textContent = "*";
        } else {
          cell.textContent = "·";
        }

        cell.addEventListener("click", async () => {
          selectedCell = { x, y };
          if (isObs) return;
          if (enemy) {
            await core.step({ type: "stealth_control", mode: "brutal_execution", targetEnemyId: enemy.id });
          } else if (!isPlayer) {
            await core.step({ type: "move_to", x, y, stealth: true });
          }
          syncCoreLogsToLogger();
          render();
        });

        localGrid.appendChild(cell);
      }
    }

    const eventsTail = (s.pendingRumorsAndEvents || [])
      .slice(-4)
      .map((ev) => `[${ev.regionId}] ${ev.type} (sev:${ev.severity}, tens:${ev.tension}, band:${ev.band || "-"}, cd:${ev.cooldownTurns ?? 0})`)
      .join("\n");

    const reportBlock = lastTestReport ? `${lastTestReport}\n\n` : "";
    const eventsBlock = eventsTail ? `\n--- Eventos Lejanos ---\n${eventsTail}` : "";
    logOutput.textContent = `${reportBlock}${logger.formatText({ tail: 120 })}${eventsBlock}`;
    logOutput.scrollTop = logOutput.scrollHeight;
  }

  async function executeTerminalInput(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return;

    const parts = trimmed.split(/\s+/);
    const cmd = (parts[0] || "").toLowerCase();

    if (cmd === "clear") {
      logger.clear();
      lastTestReport = "";
      lastSeenCoreLogCount = 0;
      testBadge.textContent = "Sin pruebas";
      testBadge.className = "pill";
      render();
      return;
    }

    if (cmd === "export_json") {
      const jsonStr = JSON.stringify(logger.exportJson(), null, 2);
      downloadTextFile("autolog_luci3.json", jsonStr, "application/json");
      return;
    }

    if (cmd === "autotest" || cmd === "try") {
      const seeds = (parts[1] || "777,1337").split(",").map((n) => Number(n) || 777);
      const ticks = Number(parts[2]) || 18;
      await triggerAutotest(seeds, ticks, []);
      return;
    }

    if (cmd === "branch_try") {
      const seed = Number(parts[1]) || 777;
      const baseTicks = Math.max(1, Number(parts[2]) || 2);
      const ticksA = Math.max(1, Number(parts[3]) || 4);
      const ticksB = Math.max(1, Number(parts[4]) || 4);
      await triggerAutotest([seed], 18, [
        {
          name: `fork_compare_${seed}`,
          seed,
          baseActions: [{ type: "world_tick", ticks: baseTicks }],
          branches: [
            { branchId: "rama_A_escalada", actions: [{ type: "world_tick", ticks: ticksA }] },
            { branchId: "rama_B_calma", actions: [{ type: "stabilize" }, { type: "world_tick", ticks: ticksB }] },
          ],
        },
      ]);
      return;
    }

    let action;
    if (trimmed.startsWith("{")) {
      action = JSON.parse(trimmed);
    } else {
      const [, a, b] = parts;
      if (cmd === "move") action = { type: "move_to", x: Number(a), y: Number(b), stealth: true };
      else if (cmd === "attack") action = { type: "attack", targetEnemyId: a || "guard_camp_01" };
      else if (cmd === "brutal") action = { type: "stealth_control", mode: "brutal_execution", targetEnemyId: a || "guard_camp_01" };
      else if (cmd === "stabilize") action = { type: "stabilize" };
      else if (cmd === "world_tick") action = { type: "world_tick", ticks: Number(a) || 1 };
      else if (cmd === "fork") {
        branchCounter += 1;
        core = core.forkBranch(a || `rama_${branchCounter}`);
        lastSeenCoreLogCount = (core.getState().logs || []).length;
        logger.record({ branchId: core.getState().meta.branchId, tag: "branch", message: "Rama clonada desde terminal" });
        render();
        return;
      } else {
        throw new Error(`Comando no reconocido: ${parts[0]}`);
      }
    }

    await core.step(action);
    syncCoreLogsToLogger();
    render();
  }

  terminalForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      await executeTerminalInput(cmdInput.value);
      cmdInput.value = "";
    } catch (err) {
      logger.record({ tag: "terminal_err", level: "ERROR", message: String(err?.message || err) });
      reportError(err);
      render();
    }
  });

  document.getElementById("btnRunAutotest").addEventListener("click", () => triggerAutotest([777, 1337], 18, []).catch(reportError));
  document.getElementById("btnStabilize").addEventListener("click", async () => { await core.step({ type: "stabilize" }); syncCoreLogsToLogger(); render(); });
  document.getElementById("btnWorldTick").addEventListener("click", async () => { await core.step({ type: "world_tick", ticks: 1 }); syncCoreLogsToLogger(); render(); });
  document.getElementById("btnFork").addEventListener("click", () => {
    branchCounter += 1;
    core = core.forkBranch(`rama_${branchCounter}`);
    lastSeenCoreLogCount = (core.getState().logs || []).length;
    logger.record({ branchId: core.getState().meta.branchId, tag: "branch", message: "Rama clonada" });
    render();
  });
  document.getElementById("btnReset").addEventListener("click", () => {
    branchCounter = 1;
    lastSeenCoreLogCount = 0;
    core = createGameCore({ seed: 777, initialState: createCampamentoChunk(777), resolverFn: createResolver(), worldTickFn: runWorldTick });
    logger.record({ tag: "reset", message: "Instancia reiniciada (seed 777)" });
    render();
  });
  document.getElementById("btnCopyLogs").addEventListener("click", () => navigator.clipboard?.writeText(logOutput.textContent || ""));
  document.getElementById("btnExportTxt").addEventListener("click", () => downloadTextFile("autolog_luci3.txt", logger.formatText()));
  document.getElementById("btnExportJson").addEventListener("click", () => downloadTextFile("autolog_luci3.json", JSON.stringify(logger.exportJson(), null, 2), "application/json"));
  document.getElementById("btnClearLogs").addEventListener("click", () => { logger.clear(); lastTestReport = ""; lastSeenCoreLogCount = 0; render(); });

  logger.record({ tag: "boot", message: "Terminal Luci 3 lista (seed 777)" });
  render();
}

boot().catch(reportError);