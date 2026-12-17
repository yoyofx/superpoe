((realm, league) => {
  const text = value => typeof value === 'string' && value.length <= 500
    ? value.replace(/<<[^>]+>>/g, '').replace(/\[([^|\]]+)\|([^\]]+)\]/g, (_match, en, cn) => realm === 'cn' ? cn : en)
      .replace(/\s+/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim().slice(0, 240).replace(/[\ud800-\udbff]$/, '')
    : ''
  const stats = rows => Array.isArray(rows) ? rows.slice(0, 24).flatMap(row => {
    const name = text(row?.name)
    if (!name) return []
    const values = Array.isArray(row.values) ? row.values.slice(0, 8).map(entry => {
      const value = Array.isArray(entry) ? entry[0] : entry
      return typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value)
    }) : []
    if (/%\d+/.test(name)) return [text(name.replace(/%(\d+)/g, (match, index) => values[Number(index)] || match))].filter(Boolean)
    return [text([name, ...values.filter(Boolean)].join(' '))].filter(Boolean)
  }) : []
  const groups = ['implicit', 'enchant', 'rune', 'fractured', 'explicit', 'crafted', 'desecrated', 'mutated']
  const sellerStatus = value => {
    if (value === true) return 'online'
    if (typeof value === 'string') {
      const status = value.trim().toLowerCase()
      return status === 'afk' ? 'afk' : status === 'online' || status === 'true' ? 'online' : 'offline'
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const status = text(value.status).toLowerCase()
      return status === 'afk' ? 'afk' : status === 'offline' || status === 'false' ? 'offline' : 'online'
    }
    return 'offline'
  }
  function detail(item, listing, rarity) {
    // A price can come from the scoped Fetch alone; the item detail needs a confirmed item league.
    if (item.league !== league) return undefined
    const name = text(item.name)
    const itemLevel = Number.isInteger(item.ilvl) && item.ilvl >= 0 && item.ilvl <= 65535 ? item.ilvl : undefined
    const socketCount = Array.isArray(item.sockets) && item.sockets.length <= 12 ? item.sockets.length : undefined
    const account = listing.account && typeof listing.account === 'object' && !Array.isArray(listing.account) ? listing.account : undefined
    const seller = account ? text(account.name) || text(account.lastCharacterName) || undefined : undefined
    const status = account ? sellerStatus(account.online) : undefined
    const online = status == null ? undefined : status !== 'offline'
    const indexed = typeof listing.indexed === 'string' && listing.indexed.length <= 40
      && /^\d{4}-\d{2}-\d{2}T/.test(listing.indexed) ? Date.parse(listing.indexed) : NaN
    const indexedAt = Number.isFinite(indexed) ? new Date(indexed).toISOString() : undefined
    const corrupted = typeof item.corrupted === 'boolean' ? item.corrupted : undefined
    const identified = typeof item.identified === 'boolean' ? item.identified : undefined
    const properties = stats(item.properties)
    const requirements = stats(item.requirements)
    const modifiers = groups.flatMap(kind => {
      const raw = item[kind + 'Mods']
      const lines = Array.isArray(raw) ? raw.slice(0, 24).map(mod => text(typeof mod === 'string' ? mod : mod?.description || mod?.text || mod?.displayText)).filter(Boolean) : []
      return lines.length ? [{ kind, lines }] : []
    })
    if (!name && itemLevel == null && socketCount == null && !indexedAt && !seller && status == null
      && corrupted == null && identified == null && !properties.length && !requirements.length && !modifiers.length) return undefined
    return { name, itemLevel, socketCount, indexedAt, seller, online, sellerStatus: status, corrupted, identified, properties, requirements, modifiers, rarity }
  }
  const canVisit = (item, listing) => item?.league === league
    && typeof listing?.hideout_token === 'string'
    && /^[A-Za-z0-9_.+/=-]{1,8192}$/.test(listing.hideout_token)
  return { text, detail, canVisit }
})
