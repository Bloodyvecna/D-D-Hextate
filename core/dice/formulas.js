// core/dice/formulas.js

export function getAbilityModifier(score = 10) {
  const safeScore = Number.isFinite(Number(score)) ? Number(score) : 10;
  return Math.floor((safeScore - 10) / 2);
}

export function rollExtraDice(roller, extraDiceList = []) {
  if (!Array.isArray(extraDiceList) || extraDiceList.length === 0) {
    return {
      rolls: [],
      total: 0,
    };
  }

  const rolls = extraDiceList.map((notation) => roller.rollNotation(notation));
  const total = rolls.reduce((sum, item) => sum + item.total, 0);

  return {
    rolls,
    total,
  };
}

export function resolveCheck(roller, config = {}) {
  const {
    abilityScore = 10,
    proficiencyBonus = 0,
    proficient = false,
    flatBonus = 0,
    dc = 12,
    advantage = false,
    disadvantage = false,
    extraDice = [],
  } = config;

  const d20 = roller.rollD20({ advantage, disadvantage });
  const abilityMod = getAbilityModifier(abilityScore);
  const profMod = proficient ? Number(proficiencyBonus) || 0 : 0;
  const extra = rollExtraDice(roller, extraDice);

  const checkTotal = d20.chosen + abilityMod + profMod + (Number(flatBonus) || 0);
  const success = d20.isCritSuccess || (!d20.isCritFail && checkTotal >= dc);
  const margin = checkTotal - dc;

  return {
    d20,
    abilityMod,
    profMod,
    flatBonus: Number(flatBonus) || 0,
    dc,
    checkTotal,
    margin,
    success,
    extraDiceResult: extra,
    combinedTotal: checkTotal + extra.total,
  };
}