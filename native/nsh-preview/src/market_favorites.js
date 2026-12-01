(async (input, request, { selector, reference }) => {
  if (location.origin !== input.origin || location.pathname !== input.pagePath) return null
  if (!input.listingId) {
    return Array.from(document.querySelectorAll(selector)).filter(card => card.getClientRects().length > 0)
      .slice(0, 100).flatMap((card, index) => {
        const ref = reference(card, input.realm, input.queryId)
        return ref ? [{ position: index + 1, ...ref }] : []
      })
  }
  try {
    const params = new URLSearchParams({ query: input.queryId, realm: 'poe2' })
    const payload = await request(input.fetchPrefix + input.listingId + '?' + params, undefined, 1_000_000)
    const matches = Array.isArray(payload?.result) ? payload.result.filter(entry => entry?.id === input.listingId) : []
    if (matches.length !== 1) return null
    const { id, item, listing } = matches[0]
    const object = value => value && typeof value === 'object' && !Array.isArray(value)
    if (!object(item) || !object(listing)) return null
    const text = value => typeof value === 'string' && value.length <= 500 ? value.replace(/\s+/g, ' ').trim() : ''
    const mods = kind => Array.isArray(item[kind]) ? item[kind].slice(0, 64).map(text).filter(Boolean) : []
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
    const hasExtraState = ['mirrored', 'split', 'fractured', 'desecrated', 'mutated', 'sanctified', 'synthesised',
      'foilVariation', 'limit', 'limitedTo', 'radius', 'influences'].some(key => item[key]) ||
      (item.sockets != null && (!Array.isArray(item.sockets) || item.sockets.length > 0)) ||
      (item.socketedItems != null && (!Array.isArray(item.socketedItems) || item.socketedItems.length > 0)) ||
      (Array.isArray(item.properties) && item.properties.some(property => /^(?:Radius|范围|範圍)$/i.test(property?.name ?? '')))
    const completeMods = (kind, lines) => item[kind] == null ||
      (Array.isArray(item[kind]) && item[kind].length === lines.length)
    const itemLevel = Number.isInteger(item.ilvl) && item.ilvl >= 0 && item.ilvl <= 65535 ? item.ilvl : null
    const validFrame = item.frameType == null || (Number.isInteger(item.frameType) && item.frameType >= 0 && item.frameType <= 3)
    const evidence = { quality, corrupted: item.corrupted === true, identified: item.identified !== false,
      complete: !hasExtraMods && !hasExtraState && (!qualityProperty || quality !== null) &&
        validFrame && (item.ilvl == null || itemLevel !== null) &&
        completeMods('implicitMods', implicitMods) && completeMods('explicitMods', explicitMods) }
    const price = listing.price
    return {
      id, itemLeague: text(item.league), name: text(item.name), baseType: text(item.baseType) || text(item.typeLine),
      rarity: ['Normal', 'Magic', 'Rare', 'Unique'][item.frameType] || text(item.rarity),
      itemLevel,
      implicitMods, explicitMods, evidence,
      price: Number.isFinite(price?.amount) && price.amount >= 0 && text(price.currency)
        ? { amount: price.amount, currency: text(price.currency) } : null,
    }
  } catch {
    return null
  }
})
