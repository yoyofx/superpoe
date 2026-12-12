(row, { canonical = false, uniqueRarity } = {}) => {
  const { id, item, listing } = row
  const price = listing.price
  const foil = uniqueRarity === 'uniquefoil'
  const rarity = foil ? 'Foil Unique' : uniqueRarity === 'unique' ? 'Unique' : ['Normal', 'Magic', 'Rare', 'Unique'][item.frameType]
  const text = value => typeof value === 'string' && value.length <= 500 ? value.replace(/\s+/g, ' ').trim() : ''
  const equipmentText = value => text(canonical && typeof value === 'string'
    ? value.replace(/<<[^>]+>>/g, '').replace(/\[([^|\]]+)\|[^\]]+\]/g, '$1') : value)
  const mods = kind => Array.isArray(item[kind]) ? item[kind].slice(0, 64).map(equipmentText).filter(Boolean) : []
  const implicitMods = mods('implicitMods')
  const explicitMods = mods('explicitMods')
  const qualityProperty = Array.isArray(item.properties) && item.properties.find(property =>
    /^(?:Quality|品质|品質)$/i.test(property?.name ?? ''))
  const qualityText = qualityProperty?.values?.[0]?.[0]
  const qualityMatch = typeof qualityText === 'string' && /^\+?(\d{1,3})%$/.exec(qualityText)
  const quality = qualityMatch && Number(qualityMatch[1]) <= 100 ? Number(qualityMatch[1]) : null
  const hasExtraMods = Object.keys(item).some(key => key.endsWith('Mods') &&
    key !== 'implicitMods' && key !== 'explicitMods' &&
    item[key] != null && (!Array.isArray(item[key]) || item[key].length > 0))
  const unverifiedFoil = !foil && (item.isRelic || item.foilVariation != null || [item.frameTypeId, item.rarity].some(value =>
    typeof value === 'string' && /^(?:uniquefoil|foil|supporterfoil|foil unique)$/i.test(value)))
  const hasExtraState = ['mirrored', 'split', 'fractured', 'desecrated', 'mutated', 'sanctified', 'synthesised',
    'doubleCorrupted', 'twiceCorrupted', 'limit', 'limitedTo', 'radius', 'influences'].some(key => item[key]) ||
    unverifiedFoil ||
    (item.sockets != null && (!Array.isArray(item.sockets) || item.sockets.length > 0)) ||
    (item.socketedItems != null && (!Array.isArray(item.socketedItems) || item.socketedItems.length > 0)) ||
    (Array.isArray(item.properties) && item.properties.some(property => /^(?:Radius|范围|範圍)$/i.test(property?.name ?? '')))
  const completeMods = (kind, lines) => item[kind] == null ||
    (Array.isArray(item[kind]) && item[kind].length === lines.length &&
      (!foil || item[kind].every(line => !/[\r\n]/.test(line))))
  const itemLevel = Number.isInteger(item.ilvl) && item.ilvl >= 0 && item.ilvl <= 65535 ? item.ilvl : null
  const validFrame = item.frameType == null || (foil ? [3, 9, 10].includes(item.frameType)
    : Number.isInteger(item.frameType) && item.frameType >= 0 && item.frameType <= 3)
  const evidence = { quality, corrupted: item.corrupted === true, identified: item.identified !== false,
    complete: !hasExtraMods && !hasExtraState && (!qualityProperty || quality !== null) &&
      validFrame && (item.ilvl == null || itemLevel !== null) &&
      completeMods('implicitMods', implicitMods) && completeMods('explicitMods', explicitMods) }
  return {
    id, itemLeague: canonical ? item.league : text(item.league), name: equipmentText(item.name), baseType: equipmentText(item.baseType) || equipmentText(item.typeLine),
    rarity: rarity || text(item.rarity),
    itemLevel,
    implicitMods, explicitMods, evidence,
    // PoB stores RELIC rarity but has no field for the official foil style index.
    ...(foil ? { foil: { frameType: item.frameType, frameTypeId: item.frameTypeId,
      rarity: item.rarity, isRelic: item.isRelic, foilVariation: item.foilVariation } } : {}),
    price: Number.isFinite(price?.amount) && price.amount >= 0 && text(price.currency)
      ? { amount: price.amount, currency: text(price.currency) } : null,
  }
}
