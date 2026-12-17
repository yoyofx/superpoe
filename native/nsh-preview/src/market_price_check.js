(async (input, request, listingDetails, { matches: exactItem, uniqueRarity }) => {
  if (location.origin !== input.origin || location.pathname !== input.pagePath) return { state: 'price-page' }
  const sameScope = value => (value?.realm == null || value.realm === 'poe2' || value.realm === input.realm)
    && (value?.league == null || value.league === input.league)
  const { detail: listingDetail, canVisit } = listingDetails(input.realm, input.league)

  let stage = 'price-leagues-failed'
  try {
    const queryBody = input.body.query
    let search = input.continuation
    if (!search) {
      const leagues = await request(input.leaguesPath, undefined, 256_000)
      if (!Array.isArray(leagues?.result) || !sameScope(leagues)) return { state: stage }
      if (!leagues.result.some(league => league?.id === input.league)) {
        return { state: 'price-invalid-league' }
      }
      stage = 'price-items-failed'
      const items = await request(input.itemsPath, undefined, 2_000_000)
      if (!Array.isArray(items?.result) || !sameScope(items)) return { state: stage }
      const category = queryBody.filters?.type_filters?.filters?.category?.option
      const groups = category === 'map.tablet'
        ? ['map'] : category === 'jewel' ? ['jewel'] : ['accessory', 'armour', 'flask', 'jewel', 'weapon']
      const entries = items.result.flatMap(group => Array.isArray(group?.entries) && groups.includes(group.id)
        ? group.entries.filter(entry => entry?.type === input.base) : [])
      if (input.uniqueNames.length) {
        const names = new Set(entries.filter(entry => entry.flags?.unique === true && input.uniqueNames.includes(entry.name)).map(entry => entry.name))
        if (names.size !== 1) return { state: 'price-unique-unverified' }
        queryBody.name = names.values().next().value
      } else if (!entries.some(entry => !entry.name)) {
        return { state: 'price-unsupported-item' }
      }
      const filters = queryBody.stats[0]?.filters ?? []
      if (filters.length || input.requiredStatId) {
        stage = filters.length ? 'price-affixes-unavailable' : 'price-unsupported-item'
        const stats = await request(input.statsPath, undefined, 2_000_000)
        if (!Array.isArray(stats?.result) || !sameScope(stats)) return { state: stage }
        const available = stats.result.flatMap(group => Array.isArray(group?.entries)
          ? group.entries.filter(entry => typeof entry?.id === 'string' && !entry.option?.options?.length) : [])
        const ids = new Set(available.map(entry => entry.id))
        if ((input.requiredStatId && !ids.has(input.requiredStatId)) || !filters.every(filter => ids.has(filter.id))) return { state: stage }
        const legacyPrefix = 'explicit.stat_264262054|'
        const selectedLegacies = filters.filter(({ id }) => id.startsWith(legacyPrefix))
        if (selectedLegacies.length) {
          const options = available.filter(entry => entry.id.startsWith(legacyPrefix))
          const label = entry => typeof entry?.text === 'string' ? entry.text.replace(/\s+/g, '').toLowerCase() : ''
          // The embedded option ID must still have one unambiguous label in this realm's Stats.
          if (!selectedLegacies.every(({ id }) => {
            const entries = options.filter(entry => entry.id === id)
            const selectedLabel = label(entries[0])
            return entries.length === 1 && selectedLabel && !options.some(entry => entry.id !== id && label(entry) === selectedLabel)
          })) return { state: stage }
        }
      }
      stage = 'price-search-failed'
      search = await request(input.searchPath, JSON.stringify(input.body), 512_000)
      if (!search || !sameScope(search) || typeof search.id !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(search.id) || !Array.isArray(search.result)) {
        return { state: stage }
      }
      if (!search.result.length && (search.total == null || search.total === 0)) return { state: 'price-empty', name: queryBody.name }
    }
    // A continuation is constructed by the native batch, never from page-supplied IDs.
    const allIds = [...new Set(search.result.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id)))].slice(0, 10_000)
    if (!allIds.length) return { state: stage }
    const ids = allIds.slice(0, 10)
    const total = Number.isSafeInteger(search.total) && search.total >= allIds.length ? search.total : allIds.length
    const pageIds = !input.continuation && allIds.length > 10 ? allIds : undefined
    const identity = { base: input.base, rarity: input.rarity, name: input.continuation?.name ?? queryBody.name }
    const allowed = input.allowedBases && new Set(input.allowedBases)
    stage = 'price-fetch-failed'
    const query = new URLSearchParams({ query: search.id, realm: 'poe2' })
    const payload = await request(input.fetchPrefix + ids.join(',') + '?' + query, undefined, 1_000_000)
    const sameQuery = value => sameScope(value) && (value?.queryId == null || value.queryId === search.id)
    if (!Array.isArray(payload?.result) || !sameQuery(payload)) return { state: stage }
    const byId = new Map()
    const duplicate = new Set()
    for (const row of payload.result) {
      if (!ids.includes(row?.id)) continue
      if (byId.has(row.id)) duplicate.add(row.id)
      byId.set(row.id, row)
    }
    let detailBytesLeft = input.maxQuoteBytes - 12_000 // Reserve the query ID, prices and envelope separately from the native ID cache.
    const listings = ids.flatMap(id => {
      const row = byId.get(id)
      const item = row?.item
      const base = item?.baseType || item?.typeLine
      if (!item || duplicate.has(id) || (allowed ? !allowed.has(base) : base !== identity.base) ||
          !sameQuery(row) || !sameQuery(item) || !sameQuery(row.listing)) return []
      const unique = uniqueRarity(item)
      const rarity = unique ?? (item.frameType != null ? ['normal', 'magic', 'rare'][item.frameType]
        : typeof item.rarity === 'string' ? item.rarity.toLowerCase() : input.rarity)
      if (!['normal', 'magic', 'rare', 'unique', 'uniquefoil'].includes(rarity)) return []
      if (input.rarity === 'nonunique' ? rarity.startsWith('unique') : input.rarity !== 'any' && rarity !== input.rarity) return []
      if (identity.name && (item.league !== input.league || !exactItem(item, { ...identity, rarity }))) return []
      if (rarity.startsWith('unique') && (!item.name || item.identified === false || !unique)) return []
      const price = row.listing?.price
      if (!Number.isFinite(price?.amount) || price.amount < 0 || typeof price.currency !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(price.currency)) return []
      const quote = { id, amount: price.amount, currency: price.currency, hideoutAvailable: canVisit(item, row.listing) }
      const detail = listingDetail(item, row.listing, rarity)
      if (detail) {
        if (identity.name) detail.name = identity.name
        if (allowed) detail.baseType = base
        // UTF-8 takes at most three bytes per UTF-16 code unit of the serialized JSON.
        const bytes = JSON.stringify(detail).length * 3
        if (bytes <= detailBytesLeft) {
          quote.detail = detail
          detailBytesLeft -= bytes
        }
      }
      return [quote]
    })
    if (!listings.length && !input.continuation && !pageIds) return { state: stage }
    return { state: 'price-ready', name: identity.name, queryId: search.id, pageIds, result: { total, listings } }
  } catch {
    return { state: stage }
  }
})
