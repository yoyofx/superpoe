(row, { canonical = false, uniqueRarity } = {}) => {
  const { id, item, listing } = row
  const price = listing.price
  const foil = uniqueRarity === 'uniquefoil'
  const rarity = foil ? 'Foil Unique' : uniqueRarity === 'unique' ? 'Unique' : ['Normal', 'Magic', 'Rare', 'Unique'][item.frameType]
  const text = value => typeof value === 'string' && value.length <= 500 ? value.replace(/\s+/g, ' ').trim() : ''
  const equipmentText = value => text(canonical && typeof value === 'string'
    ? value.replace(/<<[^>]+>>/g, '').replace(/\[([^|\]]+)\|[^\]]+\]/g, '$1') : value)
  const modifierText = value => typeof value === 'string' ? value
    : value && typeof value === 'object' && !Array.isArray(value)
      ? value.description || value.text || value.displayText : ''
  const mods = kind => Array.isArray(item[kind]) ? item[kind].slice(0, 64).map(modifierText).map(equipmentText).filter(Boolean) : []
  const implicitMods = mods('implicitMods')
  const explicitMods = [], explicitTiers = []
  for (const raw of Array.isArray(item.explicitMods) ? item.explicitMods.slice(0, 64) : []) {
    const value = equipmentText(modifierText(raw))
    if (!value) continue
    const index = explicitMods.length
    explicitMods.push(value)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        typeof raw.hash !== 'string' || !/^(?:stat\.)?explicit\.stat_\d{1,20}$/.test(raw.hash)) continue
    if (raw.mods == null || (Array.isArray(raw.mods) && raw.mods.length === 1 && raw.mods[0] && raw.mods[0].tier == null)) {
      explicitTiers.push({ index, statId: raw.hash.replace(/^stat\./, '') })
      continue
    }
    if (!Array.isArray(raw.mods) || raw.mods.length === 0) continue
    const tiers = raw.mods.map(mod => {
      if (!mod || typeof mod !== 'object' || Array.isArray(mod) || typeof mod.tier !== 'string') return null
      const match = /^(?:([PS])([1-9]\d?)|Tier ([1-9]\d?))$/i.exec(mod.tier.trim())
      return match ? { rank: Number(match[2] || match[3]),
        ...(match[1] ? { kind: match[1].toUpperCase() === 'P' ? 'prefix' : 'suffix' } : {}) } : null
    })
    if (tiers.every(tier => tier && tier.rank === tiers[0].rank && tier.kind === tiers[0].kind)) {
      explicitTiers.push({ index, ...tiers[0] })
    }
  }
  const qualityProperty = Array.isArray(item.properties) && item.properties.find(property =>
    /^(?:Quality|品质|品質)$/i.test(property?.name ?? ''))
  const qualityText = qualityProperty?.values?.[0]?.[0]
  const qualityMatch = typeof qualityText === 'string' && /^\+?(\d{1,3})%$/.exec(qualityText)
  const quality = qualityMatch && Number(qualityMatch[1]) <= 100 ? Number(qualityMatch[1]) : null
  let sockets
  let socketStateSafe = true
  const slots = item.sockets
  const augments = item.socketedItems
  const runeMods = mods('runeMods')
  if (slots != null && !Array.isArray(slots)) socketStateSafe = false
  if (augments != null && (!Array.isArray(augments) || augments.length > 64)) socketStateSafe = false
  if (Array.isArray(slots) && slots.length > 0) {
    const validMods = item.runeMods == null || (Array.isArray(item.runeMods) && item.runeMods.length === runeMods.length &&
      item.runeMods.every(line => !/[\r\n]/.test(modifierText(line))))
    const runes = slots.map(() => 'None')
    const occupied = new Set()
    if (slots.length > 6 || !Array.isArray(augments) || !validMods || slots.some(slot => {
      if (!slot || typeof slot !== 'object' || Array.isArray(slot)) return true
      const colour = slot.sColour || slot.colour || slot.attr || ''
      return (slot.type !== 'rune' && !(slot.type == null && /^S$/i.test(colour))) ||
        (colour !== '' && !/^S$/i.test(colour))
    })) socketStateSafe = false
    for (const augment of Array.isArray(augments) ? augments : []) {
      if (!augment || typeof augment !== 'object' || Array.isArray(augment)) { socketStateSafe = false; continue }
      if (augment.socket == null) {
        if (!text(augment.baseType || augment.typeLine || augment.name)) socketStateSafe = false
        continue
      }
      const name = augment.baseType || augment.typeLine || augment.name
      const index = augment.socket
      if (!Number.isInteger(index) || index < 0 || index >= slots.length || occupied.has(index) ||
        typeof name !== 'string' || !text(name) || /[\r\n]/.test(name) || text(name) === 'None') {
        socketStateSafe = false
        continue
      }
      occupied.add(index)
      runes[index] = equipmentText(name)
    }
    if ((occupied.size > 0) !== (runeMods.length > 0)) socketStateSafe = false
    if (socketStateSafe) sockets = { runes, modifiers: runeMods }
  } else if (augments != null && (!Array.isArray(augments) || augments.some(augment =>
    !augment || typeof augment !== 'object' || Array.isArray(augment) || augment.socket != null ||
    !text(augment.baseType || augment.typeLine || augment.name)))) socketStateSafe = false
  const hasExtraMods = Object.keys(item).some(key => key.endsWith('Mods') &&
    key !== 'implicitMods' && key !== 'explicitMods' &&
    !(key === 'runeMods' && sockets) &&
    item[key] != null && (!Array.isArray(item[key]) || item[key].length > 0))
  const unverifiedFoil = !foil && (item.isRelic || item.foilVariation != null || [item.frameTypeId, item.rarity].some(value =>
    typeof value === 'string' && /^(?:uniquefoil|foil|supporterfoil|foil unique)$/i.test(value)))
  const hasExtraState = ['mirrored', 'split', 'fractured', 'desecrated', 'mutated', 'sanctified', 'synthesised',
    'doubleCorrupted', 'twiceCorrupted', 'limit', 'limitedTo', 'radius', 'influences'].some(key => item[key]) ||
    unverifiedFoil ||
    !socketStateSafe ||
    (Array.isArray(item.properties) && item.properties.some(property => /^(?:Radius|范围|範圍)$/i.test(property?.name ?? '')))
  const completeMods = (kind, lines) => item[kind] == null ||
    (Array.isArray(item[kind]) && item[kind].length === lines.length &&
      item[kind].every(line => !(foil || typeof line !== 'string') || !/[\r\n]/.test(modifierText(line))))
  const itemLevel = Number.isInteger(item.ilvl) && item.ilvl >= 0 && item.ilvl <= 65535 ? item.ilvl : null
  const validFrame = item.frameType == null || (foil ? [3, 9, 10].includes(item.frameType)
    : Number.isInteger(item.frameType) && item.frameType >= 0 && item.frameType <= 3)
  const evidence = { quality, corrupted: item.corrupted === true, identified: item.identified !== false,
    complete: !hasExtraMods && !hasExtraState && (!qualityProperty || quality !== null) &&
      validFrame && (item.ilvl == null || itemLevel !== null) &&
      completeMods('implicitMods', implicitMods) && completeMods('explicitMods', explicitMods),
    ...(sockets ? { sockets } : {}) }
  return {
    id, itemLeague: canonical ? item.league : text(item.league), name: equipmentText(item.name), baseType: equipmentText(item.baseType) || equipmentText(item.typeLine),
    rarity: rarity || text(item.rarity),
    itemLevel,
    implicitMods, explicitMods, ...(explicitTiers.length ? { explicitTiers } : {}), evidence,
    // PoB stores RELIC rarity but has no field for the official foil style index.
    ...(foil ? { foil: { frameType: item.frameType, frameTypeId: item.frameTypeId,
      rarity: item.rarity, isRelic: item.isRelic, foilVariation: item.foilVariation } } : {}),
    price: Number.isFinite(price?.amount) && price.amount >= 0 && text(price.currency)
      ? { amount: price.amount, currency: text(price.currency) } : null,
  }
}
