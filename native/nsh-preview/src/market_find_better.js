(async (input, request, listingSnapshot, searchWeightedTrade, listingDetails) => {
  const failure = { state: 'find-better-failed' }
  if (location.origin !== input.origin || location.pathname !== input.pagePath) return failure
  const sameScope = value => (value?.realm == null || value.realm === 'poe2' || value.realm === input.realm)
    && (value?.league == null || value.league === input.league)
  const groupReferences = references => {
    const batches = []
    for (const { listingId, queryId } of references) {
      const last = batches.at(-1)
      if (last?.queryId === queryId) last.listingIds.push(listingId)
      else batches.push({ queryId, listingIds: [listingId] })
    }
    return batches
  }
  async function fetchRows(queryId, ids) {
    const forQuery = value => sameScope(value) && (value?.queryId == null || value.queryId === queryId)
    const params = new URLSearchParams({ query: queryId, realm: 'poe2' })
    const fetched = await request(input.fetchPrefix + ids.join(',') + '?' + params, undefined, 1_000_000)
    if (!Array.isArray(fetched?.result) || !forQuery(fetched)) return null
    const requested = fetched.result.filter(row => ids.includes(row?.id))
    const seen = new Set()
    const duplicates = new Set()
    for (const { id } of requested) {
      if (seen.has(id)) duplicates.add(id)
      seen.add(id)
    }
    return requested.filter(row => !duplicates.has(row.id) && row.item?.league === input.league
      && [row, row.item, row.listing].every(forQuery))
  }
  try {
    let batches = input.batches
    let searchScope
    if (!batches) {
      const leagues = await request(input.leaguesPath, undefined, 256_000)
      if (!Array.isArray(leagues?.result)) return failure
      if (!leagues.result.some(league => league?.id === input.league)) return { state: 'find-better-invalid-league' }
      const { response, listingReferences } = await searchWeightedTrade(input.body, input.maxListings, async query => {
        const search = await request(input.searchPath, JSON.stringify(query), 2_000_000)
        if (!sameScope(search) || !Array.isArray(search?.result) || typeof search.id !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(search.id)) {
          throw new Error('Invalid weighted search batch')
        }
        const ids = [...new Set(search.result.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id)))].slice(0, input.maxListings)
        const total = Number.isSafeInteger(search.total) && search.total >= ids.length ? search.total : search.result.length
        return { queryId: search.id, ids, total, response: { total } }
      }, async (queryId, ids) => await fetchRows(queryId, ids) ?? [])
      searchScope = { batches: groupReferences(listingReferences), total: Math.max(response.total, listingReferences.length) }
      batches = groupReferences(listingReferences.slice(0, input.limit))
    }
    const orderedRows = []
    for (const { queryId, listingIds } of batches) {
      const rows = await fetchRows(queryId, listingIds)
      if (!rows) return failure
      for (const id of listingIds) {
        const row = rows.find(entry => entry.id === id)
        if (row) orderedRows.push(row)
      }
    }
    const { text, detail: listingDetail, canVisit } = listingDetails(input.realm, input.league)
    const verified = orderedRows.flatMap(row => {
      const price = row.listing?.price
      if (!Number.isFinite(price?.amount) || price.amount < 0 || typeof price.currency !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(price.currency)) return []
      const label = [row.item.name, row.item.baseType || row.item.typeLine].filter(text => typeof text === 'string' && text.trim() && text.length <= 500)
        .join(' · ').replace(/<<[^>]+>>/g, '').replace(/\[([^|\]]+)\|([^\]]+)\]/g, (_match, en, cn) => input.realm === 'cn' ? cn : en)
        .replace(/\s+/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim().slice(0, 240).replace(/[\ud800-\udbff]$/, '')
      if (!label) return []
      const snapshot = listingSnapshot(row, { canonical: true })
      // Cap each projection; an oversized item can still be shown as a quote.
      const bounded = JSON.stringify(snapshot).length * 3 <= 16_000
      return [{ row, candidate: { id: row.id, name: label, amount: price.amount, currency: price.currency, hideoutAvailable: canVisit(row.item, row.listing),
        snapshot: bounded ? snapshot : undefined } }]
    })
    const result = { state: 'find-better-ready', searchScope, candidates: verified.map(({ candidate }) => candidate) }
    const encoder = new TextEncoder()
    const bytes = value => encoder.encode(JSON.stringify(value)).length
    // Keep the original quote and PoB snapshot budget; details use only the space left in the reply.
    let detailBytesLeft = input.maxResultBytes - bytes(result)
    const rarities = ['normal', 'magic', 'rare', 'unique']
    for (const { row, candidate } of verified) {
      const item = row.item
      const rarity = Number.isInteger(item.frameType) ? rarities[item.frameType]
        : rarities.find(value => value === text(item.rarity).toLowerCase())
      const detail = listingDetail(item, row.listing, rarity)
      if (!detail) continue
      detail.baseType = text(item.baseType || item.typeLine) || undefined
      const addedBytes = bytes(detail) + ',"detail":'.length
      if (addedBytes <= detailBytesLeft) {
        candidate.detail = detail
        detailBytesLeft -= addedBytes
      }
    }
    return result
  } catch {
    return failure
  }
})
