// Palette de tiles embalada para entorno de navegador (sin node:fs).
// Espejo de core/data/png_palette.json.
export const palette = {
  schemaVersion: "1.0.0",
  chunkSize: 16,
  defaultTile: {
    id: "floor_stone",
    walkable: true,
    blocksLos: false,
    cover: 0,
    obstacle: null,
    spawn: null,
    environment: {
      light: 0.6,
      noiseMultiplier: 1.0,
      perceptionModifier: 0,
      echo: false,
      wetness: 0.0
    }
  },
  colors: {
    "#1A1A1A": {
      id: "wall_masonry",
      walkable: false,
      blocksLos: true,
      cover: 1.0,
      obstacle: "wall",
      spawn: null,
      environment: {
        light: 0.1,
        noiseMultiplier: 1.0,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.0
      }
    },
    "#C8C8C8": {
      id: "floor_street",
      walkable: true,
      blocksLos: false,
      cover: 0,
      obstacle: null,
      spawn: null,
      environment: {
        light: 0.85,
        noiseMultiplier: 1.0,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.0
      }
    },
    "#8B5A2B": {
      id: "barricade_wood",
      walkable: false,
      blocksLos: false,
      cover: 0.5,
      obstacle: "barricade",
      spawn: null,
      environment: {
        light: 0.7,
        noiseMultiplier: 1.1,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.0
      }
    },
    "#6E6E6E": {
      id: "debris_rubble",
      walkable: true,
      blocksLos: false,
      cover: 0.35,
      obstacle: "debris",
      spawn: null,
      environment: {
        light: 0.65,
        noiseMultiplier: 1.35,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.05
      }
    },
    "#4FC3F7": {
      id: "window_glass",
      walkable: false,
      blocksLos: false,
      cover: 0.15,
      obstacle: "window",
      spawn: null,
      environment: {
        light: 0.95,
        noiseMultiplier: 1.4,
        perceptionModifier: 1,
        echo: false,
        wetness: 0.0
      }
    },
    "#D97706": {
      id: "door_entry",
      walkable: true,
      blocksLos: true,
      cover: 0.25,
      obstacle: "door",
      spawn: "entry",
      environment: {
        light: 0.75,
        noiseMultiplier: 1.15,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.0
      }
    },
    "#22C55E": {
      id: "spawn_player",
      walkable: true,
      blocksLos: false,
      cover: 0,
      obstacle: null,
      spawn: "player",
      environment: {
        light: 0.8,
        noiseMultiplier: 1.0,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.0
      }
    },
    "#2563EB": {
      id: "puddle_wet",
      walkable: true,
      blocksLos: false,
      cover: 0,
      obstacle: null,
      spawn: null,
      environment: {
        light: 0.75,
        noiseMultiplier: 1.75,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.9
      }
    },
    "#312E81": {
      id: "shadow_zone",
      walkable: true,
      blocksLos: false,
      cover: 0.2,
      obstacle: null,
      spawn: null,
      environment: {
        light: 0.15,
        noiseMultiplier: 0.9,
        perceptionModifier: -3,
        echo: false,
        wetness: 0.0
      }
    },
    "#A855F7": {
      id: "alley_echo",
      walkable: true,
      blocksLos: false,
      cover: 0.1,
      obstacle: null,
      spawn: null,
      environment: {
        light: 0.45,
        noiseMultiplier: 1.6,
        perceptionModifier: -1,
        echo: true,
        wetness: 0.1
      }
    },
    "#FACC15": {
      id: "spotlight_zone",
      walkable: true,
      blocksLos: false,
      cover: 0,
      obstacle: null,
      spawn: null,
      environment: {
        light: 1.0,
        noiseMultiplier: 1.0,
        perceptionModifier: 4,
        echo: false,
        wetness: 0.0
      }
    },
    "#E44899": {
      id: "stairs_down",
      walkable: true,
      blocksLos: false,
      cover: 0,
      obstacle: "stairs",
      spawn: null,
      environment: {
        light: 0.9,
        noiseMultiplier: 1.0,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.0
      }
    },
    "#FBF124": {
      id: "chest",
      walkable: true,
      blocksLos: false,
      cover: 0.2,
      obstacle: "chest",
      spawn: null,
      environment: {
        light: 0.6,
        noiseMultiplier: 1.0,
        perceptionModifier: 0,
        echo: false,
        wetness: 0.0
      }
    }
  }
};

export function loadCorePngPalette() {
  return palette;
}
