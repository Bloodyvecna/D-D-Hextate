// core/dice/rng.js
function hashSeed(seed, namespace = "core") {
  let h = (Number(seed) >>> 0) || 777;
  const str = String(namespace || "core");
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 777;
}

function clampInt(val, min, max) {
  return Math.max(min, Math.min(max, Math.trunc(val)));
}

/**
 * RNG determinista y serializable (Mulberry32) para Luci 3.
 * Evita duplicar LCGs en tests, ticks mundiales o modulos futuros.
 */
export function createRng(seed = 777, namespace = "core") {
  const baseSeed = (Number(seed) >>> 0) || 777;
  const ns = String(namespace || "core");
  let state = hashSeed(baseSeed, ns);
  let draws = 0;

  function nextFloat() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    draws += 1;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  }

  function rollDie(sides = 20) {
    const s = Math.max(1, Number(sides) || 20);
    return Math.floor(nextFloat() * s) + 1;
  }

  function rollRange(min = 1, max = 6) {
    const lo = Math.ceil(Number(min));
    const hi = Math.floor(Number(max));
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return 1;
    if (hi <= lo) return lo;
    return lo + Math.floor(nextFloat() * (hi - lo + 1));
  }

  function chance(probability = 0.5) {
    const p = Math.max(0, Math.min(1, Number(probability) || 0));
    return nextFloat() <= p;
  }

  function pick(items = [], fallback = null) {
    if (!Array.isArray(items) || items.length === 0) return fallback;
    const idx = clampInt(Math.floor(nextFloat() * items.length), 0, items.length - 1);
    return items[idx] ?? fallback;
  }

  function fork(subNamespace = "branch", seedOffset = 0) {
    const nextSeed = (baseSeed + (Number(seedOffset) || 0)) >>> 0;
    return createRng(nextSeed, `${ns}:${subNamespace}#${draws}`);
  }

  function snapshot() {
    return {
      seed: baseSeed,
      namespace: ns,
      state: state >>> 0,
      draws,
    };
  }

  return {
    seed: baseSeed,
    namespace: ns,
    get state() {
      return state >>> 0;
    },
    get draws() {
      return draws;
    },
    nextFloat,
    rollDie,
    rollRange,
    chance,
    pick,
    fork,
    snapshot,
  };
}

export function restoreRng(snap = {}) {
  const rng = createRng(snap.seed ?? 777, snap.namespace ?? "core");
  const targetDraws = Math.max(0, Number(snap.draws) || 0);
  // Reconstruccion limpia si no se expone mutacion directa:
  // si hay snapshot.state, usamos un wrapper con estado exacto.
  if (typeof snap.state === "number") {
    let state = snap.state >>> 0;
    let draws = targetDraws;
    const baseSeed = (Number(snap.seed) >>> 0) || 777;
    const ns = String(snap.namespace || "core");

    const nextFloat = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      draws += 1;
      return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
    };

    return {
      seed: baseSeed,
      namespace: ns,
      get state() {
        return state >>> 0;
      },
      get draws() {
        return draws;
      },
      nextFloat,
      rollDie: (sides = 20) => Math.floor(nextFloat() * Math.max(1, Number(sides) || 20)) + 1,
      rollRange: (min = 1, max = 6) => {
        const lo = Math.ceil(Number(min));
        const hi = Math.floor(Number(max));
        return hi <= lo ? lo : lo + Math.floor(nextFloat() * (hi - lo + 1));
      },
      chance: (p = 0.5) => nextFloat() <= Math.max(0, Math.min(1, Number(p) || 0)),
      pick: (items = [], fallback = null) =>
        Array.isArray(items) && items.length
          ? items[clampInt(Math.floor(nextFloat() * items.length), 0, items.length - 1)] ?? fallback
          : fallback,
      fork: (subNamespace = "branch", seedOffset = 0) =>
        createRng((baseSeed + (Number(seedOffset) || 0)) >>> 0, `${ns}:${subNamespace}#${draws}`),
      snapshot: () => ({ seed: baseSeed, namespace: ns, state: state >>> 0, draws }),
    };
  }
  return rng;
}