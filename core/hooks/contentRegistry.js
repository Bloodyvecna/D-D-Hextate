class ContentRegistry {
  constructor() {
    this.itemDefs = new Map();
    this.contractDefs = new Map();
    this.modifierFactories = new Map();
    this.hooks = {
      onItemRegister: [],
      onContractRegister: [],
      onResolveModifiers: [],
      onContractEvent: [],
      onItemUse: []
    };
  }

  registerHook(slot, fn, priority = 100) {
    if (!this.hooks[slot] || typeof fn !== 'function') return this;
    this.hooks[slot].push({ priority, fn });
    this.hooks[slot].sort((a, b) => a.priority - b.priority);
    return this;
  }

  registerItemDef(def) {
    if (!def || !def.defId) throw new Error('ItemDef requiere defId');
    let nextDef = { ...def };
    for (const h of this.hooks.onItemRegister) {
      nextDef = h.fn(nextDef) || nextDef;
    }
    this.itemDefs.set(nextDef.defId, nextDef);
    return nextDef;
  }

  registerContractDef(def) {
    if (!def || !def.contractId) throw new Error('ContractDef requiere contractId');
    let nextDef = { ...def };
    for (const h of this.hooks.onContractRegister) {
      nextDef = h.fn(nextDef) || nextDef;
    }
    this.contractDefs.set(nextDef.contractId, nextDef);
    return nextDef;
  }

  registerModifierFactory(op, factoryFn) {
    if (!op || typeof factoryFn !== 'function') return this;
    this.modifierFactories.set(op, factoryFn);
    return this;
  }

  collectModifiers(actor, activeContracts = []) {
    const collected = [];
    const inv = Array.isArray(actor?.inventory) ? actor.inventory : [];
    for (const item of inv) {
      if (item?.durability && item.durability.current <= 0) continue;
      for (const mod of item?.modifiers || []) {
        collected.push({ ...mod, itemNodeId: item.nodeId });
      }
    }
    for (const contract of activeContracts) {
      if (contract?.status !== 'active') continue;
      for (const mod of contract?.terms?.modifiers || []) {
        collected.push({ ...mod, contractId: contract.contractId });
      }
    }
    let out = collected;
    for (const h of this.hooks.onResolveModifiers) {
      out = h.fn(out, actor, activeContracts) || out;
    }
    return out;
  }

  evaluateContractsOnEvent(contracts, event, ctx) {
    const nextContracts = [];
    const emittedEvents = [];
    for (const raw of contracts || []) {
      let contract = { ...raw, progress: { ...(raw.progress || { current: 0, target: 1 }) } };
      if (contract.status === 'active') {
        if (contract.deadlineTick != null && ctx?.tick > contract.deadlineTick) {
          contract.status = 'expired';
          emittedEvents.push({ type: 'contract_expired', contractId: contract.contractId });
        } else if (contract.terms?.breachOnEvent?.includes(event.type)) {
          contract.status = 'breached';
          emittedEvents.push({ type: 'contract_breached', contractId: contract.contractId, penalty: contract.penalty });
        } else if (contract.terms?.triggers?.includes(event.type)) {
          contract.progress.current += Number(event.delta ?? 1);
          if (contract.progress.current >= contract.progress.target) {
            contract.status = 'completed';
            emittedEvents.push({ type: 'contract_completed', contractId: contract.contractId, rewards: contract.rewards });
          }
        }
      }
      for (const h of this.hooks.onContractEvent) {
        const res = h.fn(contract, event, ctx);
        if (res && res.contract) contract = res.contract;
        if (Array.isArray(res?.events)) emittedEvents.push(...res.events);
      }
      nextContracts.push(contract);
    }
    return { contracts: nextContracts, events: emittedEvents };
  }
}

module.exports = { ContentRegistry };