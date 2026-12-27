(() => {
  // The same card shapes and references are used by both marketplace entry points.
  const selector = [
    '.resultset .row[data-id]', '.search-results .row[data-id]', '.row[data-listing-id]',
    '.row[data-result-id]', '[data-listing-id][class*="result"]', '[data-result-id][class*="result"]',
  ].join(',')
  const privateContent = [
    '[data-seller]', '[data-character]', '[data-username]', '[data-account]',
    '[class*="seller"]', '[class*="profile"]', '[class*="character"]', '[class*="account"]',
    '[class*="username"]', '[class*="player"]', '[class*="comment"]', '[class*="message"]',
    '[class*="note"]', '[class*="whisper"]', 'a[href*="/account/"]',
    '[data-superpoe-market-owned="true"]',
  ].join(',')
  function reference(card, realm, queryId) {
    const data = card.dataset
    const listingId = data.listingId || data.resultId || data.id || ''
    const declaredQuery = data.queryId || data.query || queryId
    if (!/^[A-Za-z0-9_-]{4,160}$/.test(listingId) || declaredQuery !== queryId ||
        (data.realm !== undefined && data.realm !== 'poe2' && data.realm !== realm)) return null
    return { realm, queryId, listingId }
  }
  function displayText(element, limit) {
    if (!element || element.closest(privateContent)) return ''
    const walker = document.createTreeWalker(element, 4)
    const parts = []
    let size = 0
    for (let node = walker.nextNode(); node && size < limit * 4; node = walker.nextNode()) {
      if (!node.parentElement || node.parentElement.closest(privateContent)) continue
      const text = (node.nodeValue || '').slice(0, limit * 4 - size)
      parts.push(text)
      size += text.length
    }
    const value = parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, limit).trimEnd()
    return /[\uD800-\uDBFF]$/.test(value) ? value.slice(0, -1) : value
  }
  function firstText(card, selectors, limit) {
    for (const selector of selectors) {
      const value = displayText(card.querySelector(selector), limit)
      if (value) return value
    }
    return ''
  }
  function preview(card) {
    if (typeof card.querySelector !== 'function' || typeof card.querySelectorAll !== 'function') return null
    const result = {}
    const name = firstText(card, [
      '.item-popup__header--item .item-popup__header-line:first-of-type',
      '.item-name .name', '.item-name [class~="name"]', '[data-item-name]',
    ], 120)
    const baseType = firstText(card, [
      '.item-popup__header--item .item-popup__header-line:nth-of-type(2)',
      '.item-name .typeLine', '.item-name .type-line', '.typeLine', '.type-line', '[class*="typeLine"]',
    ], 120)
    if (name && !/^Item\s+[A-Za-z0-9_-]{4,160}$/u.test(name) && !/^(?:Verified|Asking Price|Price)$/iu.test(name)) result.name = name
    if (baseType && baseType !== name) result.baseType = baseType

    const priceNode = card.querySelector('.right .price [data-field="price"], .price [data-field="price"]')
    let price = ''
    if (priceNode) {
      const currency = displayText(priceNode.querySelector('.currency-image'), 120)
      const amount = Array.from(priceNode.children).map(child => displayText(child, 120))
        .find(value => /^\d[\d,.]*$/u.test(value))
      price = [amount, currency].filter(Boolean).join(' × ').slice(0, 120).trimEnd()
    }
    if (!price) price = firstText(card, ['.right .price, .price', '.price .value', '.price .amount'], 120)
      .replace(/^(?:Asking Price|要价)\s*[:：]?\s*/iu, '')
      .replace(/\s+(?:Fee|费用)\s*[:：]?.*$/iu, '').trim()
    if (price && /\d/u.test(price)) result.price = price

    const mods = []
    const seen = new Set()
    for (const candidate of card.querySelectorAll('.item-mod, [class*="item-mod"]')) {
      if (candidate.classList.contains('item-mod--pseudo')) continue
      const value = displayText(candidate.querySelector('[data-field^="stat."], .s.lc') || candidate, 160)
      if (!value || seen.has(value)) continue
      seen.add(value)
      mods.push(value)
      if (mods.length === 6) break
    }
    if (mods.length) result.mods = mods
    return Object.keys(result).length ? result : null
  }
  function listings(realm, queryId) {
    return Array.from(document.querySelectorAll(selector)).filter(card => card.getClientRects().length > 0)
      .slice(0, 100).flatMap((card, index) => {
        const ref = reference(card, realm, queryId)
        if (!ref) return []
        const display = preview(card)
        return [{ position: index + 1, ...ref, ...(display ? { preview: display } : {}) }]
      })
  }
  return { selector, reference, preview, listings }
})
