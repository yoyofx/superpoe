import logo from '../../../website/assets/superpoe2-icon.webp'
import { decorateAffixTiers, marketAffixTierStyles } from '../../../src/engine/marketAffixTierDisplay'

export function install(config, { selector, reference }, affixLabels) {
  if (window !== window.top || location.origin !== config.origin ||
      !(location.pathname === config.home || location.pathname.startsWith(config.trade + '/'))) return

  const submit = globalThis.superpoeMarketCard
  if (typeof submit !== 'function' || typeof globalThis.superpoeMarketCardStatus === 'function') return
  const style = document.createElement('style')
  style.textContent = marketAffixTierStyles + `
    .logo a {
      background-image: url("${logo}") !important;
      background-position: center !important;
      background-repeat: no-repeat !important;
      background-size: contain !important;
    }
    .logo a img { opacity: 0 !important; pointer-events: none !important; }
  `
  document.head.append(style)
  globalThis.superpoeMarketAffixLabels = labels => {
    affixLabels = labels
    decorateAffixTiers(document, labels)
  }
  decorateAffixTiers(document, affixLabels)
  const labels = config.labels
  const cards = new Map()
  const states = new Map()
  const dirty = new Set()
  let path = ''
  let queued = false

  function queryAt(page) {
    const prefix = config.trade + '/search/poe2/'
    if (!page.startsWith(prefix)) return null
    const parts = page.slice(prefix.length).replace(/\/$/, '').split('/')
    return parts.length === 2 && parts[0] && /^[A-Za-z0-9_-]{1,8192}$/.test(parts[1]) ? parts[1] : null
  }

  function render(button, state) {
    const label = labels[state] || labels.idle
    if (button.textContent !== label) button.textContent = label
    button.disabled = state === 'pending' || state === 'saved'
  }

  function remove(card) {
    cards.get(card)?.button.remove()
    cards.delete(card)
  }

  function decorate(card, queryId, lookup) {
    const ref = card.isConnected && card.matches(selector) && reference(card, config.realm, queryId)
    if (!ref) { remove(card); return }
    let entry = cards.get(card)
    if (entry && (entry.id !== ref.listingId || entry.button.parentNode !== card)) {
      remove(card)
      entry = null
    }
    if (!entry) {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.superpoeMarketFavorite = ''
      button.style.cssText = 'margin:4px;padding:2px 8px;align-self:center;cursor:pointer;font:inherit;'
      button.addEventListener('click', event => {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (!event.isTrusted) return
        const page = location.pathname
        const query = queryAt(page)
        const current = query && card.isConnected && button.parentNode === card && card.matches(selector) &&
          reference(card, config.realm, query)
        if (!current || query !== queryId || current.listingId !== ref.listingId || page !== path) {
          queue()
          return
        }
        states.set(ref.listingId, 'pending')
        render(button, 'pending')
        submit(JSON.stringify({ kind: 'favorite', path: page, ...current }))
      })
      entry = { id: ref.listingId, button }
      cards.set(card, entry)
      card.append(button)
    }
    if (!states.has(ref.listingId)) {
      states.set(ref.listingId, 'idle')
      lookup.push(ref.listingId)
    }
    render(entry.button, states.get(ref.listingId))
  }

  function scan() {
    queued = false
    const page = location.pathname
    if (page !== path) {
      for (const card of cards.keys()) remove(card)
      states.clear()
      path = page
      document.querySelectorAll(selector).forEach(card => dirty.add(card))
    }
    const queryId = queryAt(page)
    for (const card of cards.keys()) if (!card.isConnected) remove(card)
    if (queryId) {
      const lookup = []
      for (const card of dirty) decorate(card, queryId, lookup)
      for (let i = 0; i < lookup.length; i += 100) {
        submit(JSON.stringify({ kind: 'lookup', realm: config.realm, queryId, path: page, ids: lookup.slice(i, i + 100) }))
      }
    }
    dirty.clear()
  }

  function queue() {
    if (queued) return
    queued = true
    queueMicrotask(scan)
  }

  globalThis.superpoeMarketCardStatus = ({ page, entries, operation }) => {
    if (page !== location.pathname || page !== path) return
    for (const [id, state] of entries) {
      if (!states.has(id) || (!operation && states.get(id) !== 'idle')) continue
      states.set(id, state)
      for (const entry of cards.values()) if (entry.id === id) render(entry.button, state)
    }
  }

  new MutationObserver(records => {
    const changed = new Set()
    for (const record of records) {
      const target = record.target
      const row = (target instanceof Element ? target : target.parentElement)?.closest('.item-mod')
      if (row) changed.add(row)
      if (target instanceof Element) {
        const card = target.closest(selector)
        if (card) dirty.add(card)
        else if (cards.has(target)) dirty.add(target)
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        if (!row) changed.add(node)
        if (node.matches(selector)) dirty.add(node)
        node.querySelectorAll(selector).forEach(card => dirty.add(card))
      }
    }
    for (const root of changed) if (root.isConnected) decorateAffixTiers(root, affixLabels)
    queue()
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['data-id', 'data-listing-id', 'data-result-id', 'data-query', 'data-query-id', 'data-realm', 'class'] })
  window.addEventListener('popstate', queue)
  window.navigation?.addEventListener('currententrychange', queue)
  queue()
}
