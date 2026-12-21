const ITEM_NODE_KINDS = Object.freeze([
  'weapon_melee_blade', 'weapon_heavy_polearm', 'weapon_ranged_bow', 'weapon_crossbow_arbalest',
  'weapon_improvised_scrap', 'weapon_runic_focus', 'armor_mail_plate', 'armor_hide_leather',
  'armor_warded_cloak', 'shield_buckler_tower', 'helm_visor_hood', 'tool_lockpick_set',
  'tool_garrote_wire', 'tool_manacles_chain', 'tool_smoke_censer', 'tool_caltrop_cluster',
  'tool_execution_cleaver', 'consumable_potion_vitae', 'consumable_antitoxin_draught',
  'consumable_bile_vial', 'consumable_ration_salted', 'consumable_oil_pitch', 'relic_phylactery',
  'tome_grimoire', 'cursed_idol', 'soul_gem_shard', 'seal_inquisitor', 'prop_campfire_hearth',
  'prop_stake_barricade', 'prop_gallows_hook', 'container_satchel', 'material_ingot_ore',
  'material_herb_reagent', 'currency_coin_pouch'
]);

const MOD_OPS = Object.freeze([
  'd20_bonus', 'extra_die_add', 'advantage_on_tag', 'disadvantage_on_tag', 'crit_range_expand',
  'execution_dmg_mult', 'execution_chain_unlock', 'stealth_noise_mult', 'los_detection_mod',
  'grapples_escape_dc', 'sanity_drain_per_tick', 'insanity_gain_on_kill', 'disgust_radius_mult',
  'disgust_dc_mod', 'vomit_immune_tag', 'terror_aura', 'durability_decay_mult',
  'weight_encumbrance_mod', 'value_mult', 'repair_cost_mod', 'ammo_refund_chance',
  'weather_resistance', 'zone_travel_cost_mod', 'faction_rep_delta', 'contract_payout_mult',
  'spawn_table_bias'
]);

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function createModifierNode(raw = {}) {
  const op = MOD_OPS.includes(raw.op) ? raw.op : 'd20_bonus';
  return {
    modId: String(raw.modId || 'mod_unnamed'),
    sourceType: String(raw.sourceType || 'item'),
    sourceId: String(raw.sourceId || 'unknown'),
    op,
    target: String(raw.target || 'global'),
    value: raw.value ?? 0,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    stacks: clamp(Number.isFinite(raw.stacks) ? raw.stacks : 1, 1, 99),
    remainingTicks: raw.remainingTicks ?? null,
    cursed: Boolean(raw.cursed)
  };
}

function createItemNode(raw = {}) {
  const kind = ITEM_NODE_KINDS.includes(raw.kind) ? raw.kind : 'weapon_improvised_scrap';
  const maxDurability = Math.max(1, Number(raw.maxDurability ?? 100));
  return {
    nodeId: String(raw.nodeId || `item_${Date.now()}`),
    defId: String(raw.defId || 'iron_dagger'),
    kind,
    name: String(raw.name || 'Objeto sin nombre'),
    rarity: String(raw.rarity || 'common'),
    weight: Math.max(0, Number(raw.weight ?? 1)),
    quantity: Math.max(0, Math.floor(Number(raw.quantity ?? 1))),
    durability: {
      current: clamp(Number(raw.durability?.current ?? maxDurability), 0, maxDurability),
      max: maxDurability
    },
    charges: raw.charges ? { current: Number(raw.charges.current ?? 0), max: Number(raw.charges.max ?? 0) } : null,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    modifiers: Array.isArray(raw.modifiers) ? raw.modifiers.map(createModifierNode) : [],
    hookIds: Array.isArray(raw.hookIds) ? raw.hookIds.map(String) : [],
    attunedTo: raw.attunedTo ?? null,
    meta: { schemaVersion: 1, modPackId: raw.modPackId ?? null }
  };
}

module.exports = {
  ITEM_NODE_KINDS,
  MOD_OPS,
  createModifierNode,
  createItemNode
};