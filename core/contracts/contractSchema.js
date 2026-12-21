const CONTRACT_KINDS = Object.freeze([
  'hunt_bounty', 'tracking_quarry', 'extermination_nest', 'patrol_interdiction',
  'blood_oath', 'soul_loan', 'patron_tithe', 'vow_of_silence', 'sanctuary_truce',
  'heist_vault', 'extraction_vip', 'sabotage_supply', 'kidnap_ransom', 'blackmail_dossier',
  'caravan_escort', 'siege_breach', 'ration_requisition', 'fortification_lease',
  'ritual_containment', 'curse_transfer', 'abattoir_quota', 'relic_purge',
  'faction_charter', 'territory_claim', 'rumor_brokerage', 'apprenticeship_trial'
]);

const CONTRACT_STATES = Object.freeze(['draft', 'active', 'breached', 'completed', 'expired', 'voided']);

function createContractNode(raw = {}) {
  const kind = CONTRACT_KINDS.includes(raw.kind) ? raw.kind : 'hunt_bounty';
  const status = CONTRACT_STATES.includes(raw.status) ? raw.status : 'active';
  return {
    contractId: String(raw.contractId || 'contract_01'),
    title: String(raw.title || 'Encargo sin título'),
    kind,
    status,
    issuerFactionId: raw.issuerFactionId ?? null,
    targetZoneId: raw.targetZoneId ?? null,
    deadlineTick: raw.deadlineTick ?? null,
    progress: {
      current: Number(raw.progress?.current ?? 0),
      target: Math.max(1, Number(raw.progress?.target ?? 1))
    },
    terms: {
      triggers: Array.isArray(raw.terms?.triggers) ? raw.terms.triggers.map(String) : [],
      breachOnEvent: Array.isArray(raw.terms?.breachOnEvent) ? raw.terms.breachOnEvent.map(String) : [],
      modifiers: Array.isArray(raw.terms?.modifiers) ? raw.terms.modifiers : []
    },
    rewards: {
      currency: Number(raw.rewards?.currency ?? 0),
      reputationDelta: Number(raw.rewards?.reputationDelta ?? 0),
      grantedItemDefs: Array.isArray(raw.rewards?.grantedItemDefs) ? raw.rewards.grantedItemDefs : []
    },
    penalty: {
      sanityDelta: Number(raw.penalty?.sanityDelta ?? 0),
      disgustDelta: Number(raw.penalty?.disgustDelta ?? 0),
      reputationDelta: Number(raw.penalty?.reputationDelta ?? 0),
      spawnHostileTag: raw.penalty?.spawnHostileTag ?? null
    },
    hookIds: Array.isArray(raw.hookIds) ? raw.hookIds.map(String) : [],
    meta: {
      schemaVersion: 1,
      branchId: raw.branchId || 'main',
      seed: raw.seed ?? null,
      modPackId: raw.modPackId ?? null
    }
  };
}

module.exports = {
  CONTRACT_KINDS,
  CONTRACT_STATES,
  createContractNode
};