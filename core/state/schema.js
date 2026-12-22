// core/state/schema.js

export const SCHEMA_VERSION = 1;

export const AWARENESS_LEVELS = [
  "ignorante",
  "sospechoso",
  "buscando",
  "alerta",
];

export function createDefaultAttributes(overrides = {}) {
  return {
    FUE: 10,
    DES: 10,
    CON: 10,
    INT: 10,
    SAB: 10,
    CAR: 10,
    ...overrides,
  };
}

export function createEnemyEntity(config = {}) {
  return {
    id: config.id ?? "enemy_01",
    name: config.name ?? "Centinela",
    archetype: config.archetype ?? "guard",
    position: {
      x: config.position?.x ?? 4,
      y: config.position?.y ?? 2,
      facing: config.position?.facing ?? "west",
    },
    hp: {
      current: config.hp?.current ?? 12,
      max: config.hp?.max ?? 12,
    },
    stats: {
      armorClass: config.stats?.armorClass ?? 12,
      nerveMod: config.stats?.nerveMod ?? 0,
      grappleMod: config.stats?.grappleMod ?? 0,
    },
    awareness: {
      level: config.awareness?.level ?? "ignorante",
      meter: config.awareness?.meter ?? 0,
      hasLineOfSight: Boolean(config.awareness?.hasLineOfSight ?? false),
      lastKnownPlayerPos: config.awareness?.lastKnownPlayerPos ?? null,
    },
    disgust: {
      meter: config.disgust?.meter ?? 0,
      threshold: config.disgust?.threshold ?? 40,
      lastCheck: config.disgust?.lastCheck ?? null,
    },
    conditions: Array.isArray(config.conditions) ? [...config.conditions] : [],
    restrainedByPlayer: Boolean(config.restrainedByPlayer ?? false),
    captured: Boolean(config.captured ?? false),
    alive: config.alive !== false,
  };
}

export function createInitialState(config = {}) {
  const seed = config.seed ?? 1337;
  const playerCfg = config.player ?? {};
  const zoneCfg = config.activeZone ?? {};

  return {
    meta: {
      schemaVersion: SCHEMA_VERSION,
      seed,
      branchId: config.branchId ?? "main",
      parentBranchId: config.parentBranchId ?? null,
      turn: 0,
      phase: config.phase ?? "exploration",
    },
    worldClock: {
      day: config.worldClock?.day ?? 1,
      timeBlock: config.worldClock?.timeBlock ?? "dusk",
      weather: config.worldClock?.weather ?? "clear",
    },
    player: {
      id: playerCfg.id ?? "player",
      name: playerCfg.name ?? "Operativo",
      classId: playerCfg.classId ?? "stalker",
      attributes: createDefaultAttributes(playerCfg.attributes),
      position: {
        zoneId: playerCfg.position?.zoneId ?? zoneCfg.id ?? "sector_01",
        x: playerCfg.position?.x ?? 0,
        y: playerCfg.position?.y ?? 0,
      },
      hp: {
        current: playerCfg.hp?.current ?? 20,
        max: playerCfg.hp?.max ?? 20,
      },
      sanity: playerCfg.sanity ?? 80,
      insanity: playerCfg.insanity ?? 20,
      stealthState: playerCfg.stealthState ?? "hidden",
      grappleTargetId: playerCfg.grappleTargetId ?? null,
      extraDice: Array.isArray(playerCfg.extraDice)
        ? [...playerCfg.extraDice]
        : ["1d6"],
      inventory: Array.isArray(playerCfg.inventory)
        ? [...playerCfg.inventory]
        : [],
    },
    activeZone: {
      id: zoneCfg.id ?? "sector_01",
      name: zoneCfg.name ?? "Sector Activo",
      adjacentZoneIds: Array.isArray(zoneCfg.adjacentZoneIds)
        ? [...zoneCfg.adjacentZoneIds]
        : ["sector_02"],
      grid: {
        width: zoneCfg.grid?.width ?? 16,
        height: zoneCfg.grid?.height ?? 16,
        obstacles: Array.isArray(zoneCfg.grid?.obstacles)
          ? [...zoneCfg.grid.obstacles]
          : [],
        interactiveProps: Array.isArray(zoneCfg.grid?.interactiveProps)
          ? [...zoneCfg.grid.interactiveProps]
          : [],
      },
      environmentVars: zoneCfg.environmentVars ? { ...zoneCfg.environmentVars } : {},
      enemies: Array.isArray(zoneCfg.enemies)
        ? zoneCfg.enemies.map(createEnemyEntity)
        : [],
    },
    distantRegions: config.distantRegions ? { ...config.distantRegions } : {},
    pendingRumorsAndEvents: Array.isArray(config.pendingRumorsAndEvents)
      ? [...config.pendingRumorsAndEvents]
      : [],
    log: [],
  };
}