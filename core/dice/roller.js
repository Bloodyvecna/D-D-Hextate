// core/dice/roller.js

export function createRoller(initialSeed = 1337) {
  let currentSeed = (Number(initialSeed) >>> 0) || 1337;

  function nextFloat() {
    currentSeed = (currentSeed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(currentSeed ^ (currentSeed >>> 15), 1 | currentSeed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function rollDie(sides = 20) {
    const safeSides = Math.max(1, Math.floor(Number(sides) || 20));
    return Math.floor(nextFloat() * safeSides) + 1;
  }

  function rollD20(options = {}) {
    const { advantage = false, disadvantage = false } = options;
    const first = rollDie(20);

    if (advantage === disadvantage) {
      return {
        die: "1d20",
        rolls: [first],
        chosen: first,
        isCritSuccess: first === 20,
        isCritFail: first === 1,
      };
    }

    const second = rollDie(20);
    const chosen = advantage ? Math.max(first, second) : Math.min(first, second);

    return {
      die: "1d20",
      mode: advantage ? "advantage" : "disadvantage",
      rolls: [first, second],
      chosen,
      isCritSuccess: chosen === 20,
      isCritFail: chosen === 1,
    };
  }

  function rollNotation(notation = "1d6") {
    const match = String(notation)
      .trim()
      .toLowerCase()
      .match(/^(\d+)d(\d+)([+-]\d+)?$/);

    if (!match) {
      return {
        notation,
        rolls: [],
        modifier: 0,
        total: 0,
      };
    }

    const count = Math.max(1, Number(match[1]));
    const sides = Math.max(1, Number(match[2]));
    const modifier = match[3] ? Number(match[3]) : 0;
    const rolls = [];

    for (let i = 0; i < count; i += 1) {
      rolls.push(rollDie(sides));
    }

    const diceSum = rolls.reduce((acc, n) => acc + n, 0);
    return {
      notation,
      rolls,
      modifier,
      total: diceSum + modifier,
    };
  }

  function nextSeed() {
    return Math.floor(nextFloat() * 0xffffffff) >>> 0;
  }

  return {
    rollDie,
    rollD20,
    rollNotation,
    nextSeed,
    getCurrentSeed: () => currentSeed,
  };
}