(async (input, request, listingDetails) => {
  if (location.origin !== input.origin || location.pathname !== input.pagePath) return { state: 'price-page' }
  const sameScope = value => (value?.realm == null || value.realm === 'poe2' || value.realm === input.realm)
    && (value?.league == null || value.league === input.league)
  const { detail: listingDetail } = listingDetails(input.realm, input.league)

  let stage = 'price-leagues-failed'
  try {
    const leagues = await request(input.leaguesPath, undefined, 256_000)
    if (!Array.isArray(leagues?.result)) return { state: stage }
    if (!leagues.result.some(league => league?.id === input.league)) {
      return { state: 'price-invalid-league' }
    }
    stage = 'price-items-failed'
    const items = await request(input.itemsPath, undefined, 2_000_000)
    if (!Array.isArray(items?.result)) return { state: stage }
    if (!items.result.some(group => Array.isArray(group?.entries) && ['accessory', 'armour', 'flask', 'jewel', 'weapon'].includes(group.id)
        && group.entries.some(entry => entry?.type === input.body.query.type && !entry.name))) {
      return { state: 'price-unsupported-item' }
    }
    const filters = input.body.query.stats[0]?.filters
    if (filters?.length) {
      stage = 'price-affixes-unavailable'
      const stats = await request(input.statsPath, undefined, 2_000_000)
      if (!Array.isArray(stats?.result)) return { state: stage }
      const ids = new Set(stats.result.flatMap(group => Array.isArray(group?.entries)
        ? group.entries.filter(entry => entry && !entry.option?.options?.length).map(entry => entry.id) : []))
      if (!filters.every(filter => ids.has(filter.id))) return { state: stage }
    }
    stage = 'price-search-failed'
    const search = await request(input.searchPath, JSON.stringify(input.body), 512_000)
    if (!search || !sameScope(search) || typeof search.id !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(search.id) || !Array.isArray(search.result)) {
      return { state: stage }
    }
    if (!search.result.length && (search.total == null || search.total === 0)) return { state: 'price-empty' }
    const ids = [...new Set(search.result.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id)))].slice(0, 10)
    if (!ids.length) return { state: stage }
    stage = 'price-fetch-failed'
    const query = new URLSearchParams({ query: search.id, realm: 'poe2' })
    const payload = await request(input.fetchPrefix + ids.join(',') + '?' + query, undefined, 1_000_000)
    if (!Array.isArray(payload?.result) || !sameScope(payload)) return { state: stage }
    const byId = new Map()
    const duplicate = new Set()
    for (const row of payload.result) {
      if (!ids.includes(row?.id)) continue
      if (byId.has(row.id)) duplicate.add(row.id)
      byId.set(row.id, row)
    }
    let detailBytesLeft = input.maxQuoteBytes - 4096 // Reserve room for price rows, IDs, and the result envelope.
    const listings = ids.flatMap(id => {
      const row = byId.get(id)
      if (!row || duplicate.has(id) || (row.item?.baseType || row.item?.typeLine) !== input.body.query.type ||
          !sameScope(row) || !sameScope(row.item) || !sameScope(row.listing)) return []
      if (row.item?.frameType != null && ['normal', 'magic', 'rare'][row.item.frameType] !== input.rarity) return []
      const price = row.listing?.price
      if (!Number.isFinite(price?.amount) || price.amount < 0 || typeof price.currency !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(price.currency)) return []
      const quote = { id, amount: price.amount, currency: price.currency }
      const detail = listingDetail(row.item, row.listing, input.rarity)
      if (detail) {
        // UTF-8 takes at most three bytes per UTF-16 code unit of the serialized JSON.
        const bytes = JSON.stringify(detail).length * 3
        if (bytes <= detailBytesLeft) {
          quote.detail = detail
          detailBytesLeft -= bytes
        }
      }
      return [quote]
    })
    if (!listings.length) return { state: stage }
    const total = Number.isSafeInteger(search.total) && search.total >= listings.length ? search.total : search.result.length
    return { state: 'price-ready', queryId: search.id, result: { total, listings } }
  } catch {
    return { state: stage }
  }
})
