export const PROBABILITY_TABLE_VERSION = "1.0.0";

export const BASE_PROBABILITIES = Object.freeze({
  stealth: 0.56,
  normal_execution: 0.62,
  brutal_execution: 0.48,
  grapple_submit: 0.58,
  capture: 0.55,
  disgust: 0.40,
  vomiting: 0.32,
  terror: 0.18,
});

export const FACTOR_TABLES = Object.freeze({
  actorState: Object.freeze({
    ignorante: { additive: 0.18, multiplicative: 1.00 },
    sospechoso: { additive: 0.06, multiplicative: 0.92 },
    buscando: { additive: -0.10, multiplicative: 0.82 },
    alerta: { additive: -0.28, multiplicative: 0.58 },
    herido: { additive: -0.12, multiplicative: 0.88 },
    oculto: { additive: 0.14, multiplicative: 1.12 },
    flanqueado: { additive: 0.10, multiplicative: 1.08 },
  }),
  weather: Object.freeze({
    clear: { additive: 0, multiplicative: 1 },
    rain: { additive: -0.03, multiplicative: 0.96 },
    storm: { additive: -0.10, multiplicative: 0.82 },
    fog: { additive: -0.12, multiplicative: 0.78 },
    wind: { additive: -0.04, multiplicative: 0.94 },
  }),
  noiseLevel: Object.freeze({
    silencio: { additive: 0.10, multiplicative: 1.08 },
    bajo: { additive: 0.04, multiplicative: 1.02 },
    medio: { additive: -0.04, multiplicative: 0.94 },
    alto: { additive: -0.14, multiplicative: 0.78 },
    extremo: { additive: -0.28, multiplicative: 0.55 },
  }),
  alertLevel: Object.freeze({
    0: { additive: 0.12, multiplicative: 1.08 },
    1: { additive: 0.04, multiplicative: 1.02 },
    2: { additive: -0.06, multiplicative: 0.92 },
    3: { additive: -0.16, multiplicative: 0.78 },
    4: { additive: -0.30, multiplicative: 0.55 },
  }),
  lightLevel: Object.freeze({
    oscuro: { additive: 0.16, multiplicative: 1.12 },
    sombra: { additive: 0.09, multiplicative: 1.06 },
    penumbra: { additive: 0, multiplicative: 1 },
    iluminado: { additive: -0.14, multiplicative: 0.82 },
  }),
  coverFactor: Object.freeze({
    sin_cobertura: { additive: -0.10, multiplicative: 0.82 },
    parcial: { additive: 0.04, multiplicative: 1.04 },
    total: { additive: 0.16, multiplicative: 1.14 },
  }),
  insanityTier: Object.freeze({
    lucido: { additive: 0, multiplicative: 1 },
    desinhibido: { additive: 0.04, multiplicative: 1.05 },
    inestable: { additive: -0.02, multiplicative: 0.96 },
    impulso_descontrolado: { additive: -0.08, multiplicative: 0.90 },
  }),
});

export const CHAIN_MODIFIERS = Object.freeze({
  1: { additive: 0, multiplicative: 1 },
  2: { additive: -0.08, multiplicative: 0.92 },
  3: { additive: -0.16, multiplicative: 0.84 },
});

export const MAX_WITNESS_COUNT = 1000;
export const MAX_DISTANCE = 10000;

export function clampProbability(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

export function clamp(value, min = 0, max = 100) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, number));
}

export function normalizeSeed(seed, fallback = 1337) {
  const number = Number(seed);
  if (!Number.isFinite(number)) return fallback;
  const normalized = Math.trunc(number) >>> 0;
  return normalized || fallback;
}

export function normalizeProbabilityInputs(input = {}) {
  const noiseRaw = input.noiseLevel;
  const bands = ["silencio", "bajo", "medio", "alto", "extremo"];
  let noiseBand = "medio";
  let noiseValue = 50;

  if (typeof noiseRaw === "string" && bands.includes(noiseRaw.toLowerCase())) {
    noiseBand = noiseRaw.toLowerCase();
    noiseValue = { silencio: 10, bajo: 30, medio: 50, alto: 75, extremo: 95 }[noiseBand];
  } else {
    noiseValue = clamp(noiseRaw ?? 50, 0, 100);
    noiseBand = noiseValue <= 10 ? "silencio" : noiseValue <= 35 ? "bajo" : noiseValue <= 60 ? "medio" : noiseValue <= 85 ? "alto" : "extremo";
  }

  const alertRaw = input.alertLevel;
  const alertNames = ["ignorante", "sospechoso", "buscando", "alerta"];
  let alertLevel;
  if (typeof alertRaw === "string" && alertNames.includes(alertRaw)) {
    alertLevel = alertNames.indexOf(alertRaw);
  } else {
    alertLevel = Math.round(clamp(alertRaw ?? 0, 0, 4));
  }

  const sanity = clamp(input.sanity ?? 100 - clamp(input.insanity ?? 0, 0, 100), 0, 100);
  const insanity = clamp(input.insanity ?? 100 - sanity, 0, 100);
  const validInsanityTiers = ["lucido", "desinhibido", "inestable", "impulso_descontrolado"];
  const insanityTier = validInsanityTiers.includes(input.insanityTier)
    ? input.insanityTier
    : insanity >= 90
      ? "impulso_descontrolado"
      : insanity >= 75
        ? "inestable"
        : insanity >= 50
          ? "desinhibido"
          : "lucido";

  return Object.freeze({
    actorState: ["ignorante", "sospechoso", "buscando", "alerta", "herido", "oculto", "flanqueado"].includes(input.actorState)
      ? input.actorState : "ignorante",
    weather: ["clear", "rain", "storm", "fog", "wind"].includes(input.weather)
      ? input.weather : "clear",
    noiseLevel: noiseValue,
    noiseBand,
    alertLevel,
    lightLevel: ["oscuro", "sombra", "penumbra", "iluminado"].includes(input.lightLevel)
      ? input.lightLevel : "penumbra",
    coverFactor: ["sin_cobertura", "parcial", "total"].includes(input.coverFactor)
      ? input.coverFactor : "sin_cobertura",
    sanity,
    insanity,
    insanityTier,
    witnessCount: clamp(Math.trunc(Number(input.witnessCount) || 0), 0, MAX_WITNESS_COUNT),
    distance: clamp(input.distance ?? 0, 0, MAX_DISTANCE),
  });
}
