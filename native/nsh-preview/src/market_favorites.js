(async (input, request, { selector, reference }, listingSnapshot) => {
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
    const { item, listing } = matches[0]
    const object = value => value && typeof value === 'object' && !Array.isArray(value)
    if (!object(item) || !object(listing)) return null
    const price = listing.price
    const scope = input.favoriteScope
    if (scope) {
      const sameScope = value => (value.realm == null || value.realm === 'poe2' || value.realm === input.realm)
        && (value.league == null || value.league === scope.league)
        && (value.queryId == null || value.queryId === input.queryId)
      if (![payload, matches[0], item, listing].every(sameScope) || item.league !== scope.league
        || !Number.isFinite(price?.amount) || price.amount < 0 || typeof price.currency !== 'string'
        || !/^[A-Za-z0-9_-]{1,32}$/.test(price.currency)) return null
      if (scope.exactItem) {
        const rarity = ['Normal', 'Magic', 'Rare', 'Unique'][item.frameType]
          ?? (item.frameType == null ? item.rarity : null)
        if ((item.baseType || item.typeLine) !== scope.exactItem.base
          || rarity?.toLowerCase?.() !== scope.exactItem.rarity) return null
      }
    }
    return listingSnapshot(matches[0])
  } catch {
    return null
  }
})
