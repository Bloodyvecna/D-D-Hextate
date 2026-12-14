// core/state/clone.js

export function cloneState(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (typeof globalThis.structuredClone === "function") {
    try {
      return globalThis.structuredClone(value);
    } catch {
      // Continua con copia recursiva si el objeto contiene algo no clonable por structuredClone
    }
  }

  if (Array.isArray(value)) {
    return value.map((item) => cloneState(item));
  }

  const copy = {};
  for (const key of Object.keys(value)) {
    copy[key] = cloneState(value[key]);
  }
  return copy;
}