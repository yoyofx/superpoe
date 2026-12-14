(async (input, request, { selector, reference, preview }, listingSnapshot, { matches: exactItem, uniqueRarity }) => {
  const focus = Object.prototype.hasOwnProperty.call(input, 'focusListingId')
  if (location.origin !== input.origin || location.pathname !== input.pagePath) return focus ? false : null
  if (focus) {
    if (typeof input.focusListingId !== 'string' || !/^[A-Za-z0-9_-]{4,160}$/.test(input.focusListingId)) return false
    const matches = Array.from(document.querySelectorAll(selector)).filter(card => {
      if (card.getClientRects().length === 0) return false
      const ref = reference(card, input.realm, input.queryId)
      return ref && ref.listingId === input.focusListingId
    })
    if (matches.length !== 1 || typeof matches[0].scrollIntoView !== 'function') return false
    try { matches[0].scrollIntoView({ block: 'center', behavior: 'smooth' }); return true } catch { return false }
  }
  if (!input.listingId) {
    return Array.from(document.querySelectorAll(selector)).filter(card => card.getClientRects().length > 0)
      .slice(0, 100).flatMap((card, index) => {
        const ref = reference(card, input.realm, input.queryId)
        if (!ref) return []
        const display = preview(card)
        return [{ position: index + 1, ...ref, ...(display ? { preview: display } : {}) }]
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
    const rarity = uniqueRarity(item)
    const sources = [payload, matches[0], item, listing]
    const sameQuery = value => (value.realm == null || value.realm === 'poe2' || value.realm === input.realm)
      && (value.queryId == null || value.queryId === input.queryId)
    if ((scope || rarity === 'uniquefoil') && !sources.every(sameQuery)) return null
    if (scope) {
      if (!sources.every(value => value.league == null || value.league === scope.league) || item.league !== scope.league
        || !Number.isFinite(price?.amount) || price.amount < 0 || typeof price.currency !== 'string'
        || !/^[A-Za-z0-9_-]{1,32}$/.test(price.currency)) return null
      if (scope.exactItem && !exactItem(item, scope.exactItem)) return null
    }
    return listingSnapshot(matches[0], { uniqueRarity: rarity })
  } catch {
    return null
  }
})
