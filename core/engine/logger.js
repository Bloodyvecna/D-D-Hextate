// core/engine/logger.js
import { cloneState } from "../state/clone.js";

const LEVEL_PRIORITY = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function createCoreLogger(options = {}) {
  const maxEntries = Math.max(10, Number(options.maxEntries) || 200);
  const minLevel = LEVEL_PRIORITY[options.minLevel] ? options.minLevel : "debug";
  const minPriority = LEVEL_PRIORITY[minLevel];

  let sequence = 0;
  let entries = [];

  function pushEntry(level, category, message, data = {}, context = {}) {
    const safeLevel = LEVEL_PRIORITY[level] ? level : "info";
    if (LEVEL_PRIORITY[safeLevel] < minPriority) {
      return null;
    }

    sequence += 1;
    const entry = {
      seq: sequence,
      turn: context.turn ?? null,
      branchId: context.branchId ?? "main",
      level: safeLevel,
      category: String(category || "core"),
      message: String(message || ""),
      data: cloneState(data),
    };

    entries.push(entry);
    if (entries.length > maxEntries) {
      entries = entries.slice(entries.length - maxEntries);
    }

    return cloneState(entry);
  }

  function getEntries(filter = {}) {
    return entries
      .filter((item) => {
        if (filter.level && item.level !== filter.level) return false;
        if (filter.category && item.category !== filter.category) return false;
        if (filter.branchId && item.branchId !== filter.branchId) return false;
        if (typeof filter.minTurn === "number" && (item.turn ?? -1) < filter.minTurn) {
          return false;
        }
        return true;
      })
      .map((item) => cloneState(item));
  }

  function clear() {
    entries = [];
  }

  function toJSON(filter = {}) {
    return JSON.stringify(getEntries(filter), null, 2);
  }

  function toText(filter = {}) {
    return getEntries(filter)
      .map((e) => {
        const turnPart = e.turn !== null ? `T${e.turn}` : "T-";
        const dataPart =
          e.data && Object.keys(e.data).length > 0
            ? ` | ${JSON.stringify(e.data)}`
            : "";
        return `[#${e.seq}][${turnPart}][${e.branchId}][${e.level.toUpperCase()}][${e.category}] ${e.message}${dataPart}`;
      })
      .join("\n");
  }

  return {
    log: pushEntry,
    debug: (category, message, data, ctx) => pushEntry("debug", category, message, data, ctx),
    info: (category, message, data, ctx) => pushEntry("info", category, message, data, ctx),
    warn: (category, message, data, ctx) => pushEntry("warn", category, message, data, ctx),
    error: (category, message, data, ctx) => pushEntry("error", category, message, data, ctx),
    getEntries,
    clear,
    toJSON,
    toText,
  };
}