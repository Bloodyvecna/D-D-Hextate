// core/engine/autotest_logger.js
function createSeededRoller(seed = 777) {
  let state = (Number(seed) >>> 0) || 777;
  function nextFloat() {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  }
  return {
    seed,
    rollDie(sides) {
      const s = Math.max(1, Number(sides) || 20);
      return Math.floor(nextFloat() * s) + 1;
    },
    nextFloat,
  };
}

function assert(condition, message, failures) {
  if (!condition) {
    failures.push(message);
  }
}

export function createAutoTestLogger(options = {}) {
  const maxEntries = Math.max(50, Number(options.maxEntries) || 1000);
  const defaultBranch = options.branchId || "main";
  const defaultSource = options.source || "core";
  const sink = typeof options.sink === "function" ? options.sink : null;

  let seq = 0;
  const entries = [];
  const counts = { INFO: 0, WARN: 0, ERROR: 0 };

  function record(input = {}) {
    seq += 1;
    const level = ["INFO", "WARN", "ERROR"].includes(input.level) ? input.level : "INFO";
    counts[level] += 1;

    const entry = {
      seq,
      turn: Number.isFinite(input.turn) ? input.turn : 0,
      branchId: input.branchId || defaultBranch,
      level,
      tag: input.tag || defaultSource,
      message: String(input.message || ""),
      payload: input.payload ?? null,
      ts: new Date().toISOString(),
    };

    entries.push(entry);
    if (entries.length > maxEntries) {
      entries.shift();
    }

    if (sink) {
      sink(entry);
    }
    return entry;
  }

  function audit(label, failures = [], extra = {}) {
    const ok = failures.length === 0;
    record({
      turn: extra.turn ?? 0,
      branchId: extra.branchId ?? defaultBranch,
      tag: extra.tag || "audit",
      level: ok ? "INFO" : extra.level || "ERROR",
      message: `${label}: ${ok ? "OK" : "FALLO"}`,
      payload: { failures, ...(extra.payload || {}) },
    });
    return { name: label, ok, failures };
  }

  function formatText(optionsFmt = {}) {
    const tail = Number.isFinite(optionsFmt.tail) ? optionsFmt.tail : entries.length;
    const slice = entries.slice(Math.max(0, entries.length - tail));
    return slice
      .map((e) => {
        const json = e.payload !== null ? ` | ${JSON.stringify(e.payload)}` : "";
        return `[#${e.seq}][T${e.turn}][${e.branchId}][${e.level}][${e.tag}] ${e.message}${json}`;
      })
      .join("\n");
  }

  function exportJson() {
    return {
      generatedAt: new Date().toISOString(),
      counts: { ...counts },
      totalEntries: entries.length,
      entries: entries.map((e) => ({ ...e })),
    };
  }

  function clear() {
    entries.length = 0;
    counts.INFO = 0;
    counts.WARN = 0;
    counts.ERROR = 0;
  }

  async function flushToFile(fsPromises, filePath = "./autolog_luci3.txt") {
    if (!fsPromises || typeof fsPromises.writeFile !== "function") {
      throw new Error("flushToFile requiere fs/promises o un objeto con writeFile.");
    }
    const content = formatText();
    await fsPromises.writeFile(filePath, content, "utf8");
    const bytes =
      typeof Buffer !== "undefined" ? Buffer.byteLength(content, "utf8") : content.length;
    return { filePath, bytes, lines: entries.length };
  }

  return {
    record,
    audit,
    formatText,
    exportJson,
    clear,
    flushToFile,
    getEntries: () => entries.slice(),
    getCounts: () => ({ ...counts }),
  };
}

/**
 * Autotester + Autologger unificado para Luci 3 (headless, sin UI web).
 * Soporta modulos futuros (combat, survival_scavenge, building, faction_ai, etc.)
 * via `modules` y `customScenarios`.
 */
export async function runAutoTests(deps = {}) {
  const logger = deps.logger || createAutoTestLogger({ source: "autotest_logger" });
  const seeds = Array.isArray(deps.seeds) && deps.seeds.length > 0 ? deps.seeds : [777, 1337];
  const worldTicksCount = Math.max(6, Number(deps.worldTicksCount) || 18);
  const customScenarios = Array.isArray(deps.customScenarios) ? deps.customScenarios : [];
  const modules = Array.isArray(deps.modules) ? deps.modules : [];

  const results = [];

  // 1. Contratos y modulos futuros
  {
    const failures = [];
    assert(
      typeof deps.evaluateInsanityAccess === "function",
      "Falta evaluateInsanityAccess en sanity_disgust.js",
      failures
    );
    assert(
      typeof deps.resolveDisgustForWitnesses === "function",
      "Falta resolveDisgustForWitnesses en sanity_disgust.js",
      failures
    );
    assert(typeof deps.runWorldTick === "function", "Falta runWorldTick en worldTick.js", failures);

    if (typeof deps.evaluateInsanityAccess === "function") {
      const lowAccess = deps.evaluateInsanityAccess({ sanity: 80, insanity: 20 });
      const highAccess = deps.evaluateInsanityAccess({ sanity: 30, insanity: 82 }, { chainCount: 2 });
      assert(lowAccess.allowed === false, "Insanidad 20 no debe permitir ejecuciones brutales", failures);
      assert(
        highAccess.allowed === true && highAccess.maxChain >= 2,
        "Insanidad 82 debe habilitar cadenas >= 2",
        failures
      );
    }

    for (const mod of modules) {
      const modId = mod?.id || "unknown_module";
      const contractVersion = mod?.contractVersion || "1.0.0";
      if (typeof mod?.verify !== "function") {
        failures.push(`Modulo futuro [${modId}] (${contractVersion}) sin funcion verify()`);
        continue;
      }
      const modRes = await mod.verify({ logger, createSeededRoller });
      if (modRes && modRes.ok === false) {
        failures.push(`Modulo futuro [${modId}] fallo: ${modRes.reason || "sin detalle"}`);
      }
      logger.record({
        tag: "module_contract",
        level: modRes && modRes.ok === false ? "ERROR" : "INFO",
        message: `Verificado modulo [${modId}] v${contractVersion}`,
        payload: modRes || { ok: true },
      });
    }

    results.push(logger.audit("contracts_and_future_modules", failures, { tag: "contracts" }));
  }

  // 2. Descarga progresiva High -> Low, cooldown y raid solo en 20
  if (typeof deps.runWorldTick === "function") {
    const failures = [];
    const roller = createSeededRoller(seeds[0]);
    let current = {
      meta: { turn: 0, branchId: "autotest_world", schemaVersion: 3 },
      worldClock: { day: 1, timeBlock: "dusk", weather: "clear" },
      activeZone: { id: "campamento" },
      distantRegions: {
        perimetro_norte: {
          tension: 19,
          eventChance: 0.9,
          cooldownDuration: 4,
          dischargeStep: 2.5,
          minTension: 1,
        },
        camino_llano: {
          tension: 1,
          eventChance: 0.4,
          cooldownDuration: 4,
          dischargeStep: 2.5,
          minTension: 1,
        },
      },
      pendingRumorsAndEvents: [],
    };

    const allEvents = [];
    let sawDischarge = false;
    let raidBelow20 = false;

    for (let t = 1; t <= worldTicksCount; t += 1) {
      current.meta.turn = t;
      const out = deps.runWorldTick(current, roller, { ticks: 1 });
      current = out.nextState;
      for (const ev of out.events || []) {
        allEvents.push(ev);
        if (ev.type === "full_raid" && Number(ev.pressureRoll) < 20) {
          raidBelow20 = true;
        }
      }
      const n = current.distantRegions?.perimetro_norte;
      if (n && (n.dischargeActive || n.cooldownTurns > 0)) {
        sawDischarge = true;
      }
      assert(
        (current.distantRegions?.camino_llano?.tension ?? 1) >= 1,
        `camino_llano cayo bajo minTension en T${t}`,
        failures
      );
    }

    assert(!raidBelow20, "Aparecio full_raid con pressureRoll < 20", failures);
    assert(sawDischarge, "No se activo descarga/cooldown tras tension alta en perimetro_norte", failures);

    results.push(
      logger.audit("world_tick_discharge_and_raid_gate", failures, {
        turn: worldTicksCount,
        branchId: "autotest_world",
        tag: "world_tick_audit",
        level: "WARN",
        payload: {
          eventsCount: allEvents.length,
          perimetro_norte: current.distantRegions?.perimetro_norte,
          camino_llano: current.distantRegions?.camino_llano,
        },
      })
    );
  }

  // 3. Determinismo por seed y bifurcacion limpia
  if (typeof deps.createGameCore === "function" && typeof deps.createInitialState === "function") {
    for (const seed of seeds) {
      const failures = [];
      const makeInitial = () =>
        deps.createInitialState({
          seed,
          phase: "exploration",
          worldClock: { day: 1, timeBlock: "dusk", weather: "clear" },
          player: {
            id: "player",
            name: "Operativo",
            position: { zoneId: "campamento", x: 1, y: 2 },
            hp: { current: 20, max: 20 },
            sanity: 48,
            insanity: 68,
            stealthState: "hidden",
          },
          activeZone: {
            id: "campamento",
            grid: {
              width: 16,
              height: 16,
              obstacles: [{ x: 3, y: 2, blocksVision: true }],
              interactiveProps: [{ id: "tent_cover_01", type: "tent_cover", x: 1, y: 4 }],
            },
            enemies: [
              {
                id: "guard_camp_01",
                name: "Centinela",
                position: { x: 2, y: 2 },
                hp: { current: 12, max: 12 },
                stats: { armorClass: 12, nerveMod: -3 },
                disgust: { meter: 30, threshold: 40, lastCheck: null },
                conditions: [],
                alive: true,
              },
            ],
          },
          distantRegions: {
            perimetro_norte: { tension: 6, eventChance: 0.5 },
          },
        });

      const resolver =
        deps.resolverFn ||
        ((state, action) => {
          const nextState = JSON.parse(JSON.stringify(state));
          nextState.meta.turn += 1;
          if (action?.type === "move_to") {
            nextState.player.position.x = action.x;
            nextState.player.position.y = action.y;
          }
          return { nextState, advanceWorld: action?.type === "world_tick" };
        });

      const coreA = deps.createGameCore({
        seed,
        initialState: makeInitial(),
        resolverFn: resolver,
        worldTickFn: deps.runWorldTick,
      });
      const coreB = deps.createGameCore({
        seed,
        initialState: makeInitial(),
        resolverFn: resolver,
        worldTickFn: deps.runWorldTick,
      });

      const actions = [
        { type: "move_to", x: 2, y: 2 },
        { type: "world_tick" },
        { type: "world_tick" },
      ];

      for (const act of actions) {
        await coreA.step(act);
        await coreB.step(act);
      }

      const stateA = coreA.getState();
      const stateB = coreB.getState();
      assert(
        JSON.stringify(stateA.distantRegions) === JSON.stringify(stateB.distantRegions),
        `Divergencia de determinismo en seed ${seed}`,
        failures
      );

      if (typeof coreA.forkBranch === "function") {
        const forked = coreA.forkBranch(`fork_${seed}`);
        await forked.step({ type: "world_tick" });
        assert(
          coreA.getState().meta.turn !== forked.getState().meta.turn,
          `forkBranch no aislo el turno en seed ${seed}`,
          failures
        );
      }

      results.push(
        logger.audit(`determinism_seed_${seed}`, failures, {
          turn: stateA.meta.turn,
          branchId: stateA.meta.branchId,
          tag: "determinism_audit",
        })
      );
    }
  }

  // 4. Escenarios personalizados de expansiones futuras
  for (const scenario of customScenarios) {
    const failures = [];
    try {
      const out = await scenario.run({ logger, createSeededRoller, deps });
      if (out && out.ok === false) {
        failures.push(out.reason || "Escenario personalizado devolvio ok: false");
      }
    } catch (err) {
      failures.push(String(err?.stack || err?.message || err));
    }
    results.push(
      logger.audit(scenario.name || "custom_scenario", failures, { tag: "custom_scenario" })
    );
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const ok = failed === 0;

  const reportText = [
    "=== AUTOTESTER LUCI 3 ===",
    `Resultado: ${ok ? "PASS" : "FAIL"} (${passed}/${results.length} suites OK, ${failed} fallos)`,
    ...results.map((r) =>
      r.ok ? `[OK] ${r.name}` : `[FAIL] ${r.name} -> ${r.failures.join(" | ")}`
    ),
  ].join("\n");

  const logText = logger.formatText();

  return {
    ok,
    summary: { total: results.length, passed, failed },
    results,
    reportText,
    logText,
    logJson: logger.exportJson(),
    logger,
  };
}