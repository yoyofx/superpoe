import logo from '../../../website/assets/superpoe2-icon.webp'
import { decorateAffixTiers, marketAffixTierStyles } from '../../../src/engine/marketAffixTierDisplay'

import { installSearchLabels } from '../market-labels'

export function install(config, { selector, reference, listings }, affixLabels, { ui, items }) {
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
  const cards = new Map()
  const states = new Map()
  const setSearchLabels = installSearchLabels()
  globalThis.superpoeMarketAffixLabels = labels => {
    affixLabels = labels
    setSearchLabels(ui[labels.language], items[labels.language])
    decorateAffixTiers(document, labels)
    for (const { id, button } of cards.values()) render(button, states.get(id))
  }
  globalThis.superpoeMarketAffixLabels(affixLabels)
  const dirty = new Set()
  let path = ''
  let queued = false
  let lastSnapshot = ''
  let refreshTimer
  let alignResults = false
  const resultSelector = '#trade .resultset, .resultset, .search-results, [data-testid="search-results"]'

  function align(target) {
    const top = Math.max(0, window.scrollY + target.getBoundingClientRect().top - 12)
    if (Math.abs(top - window.scrollY) >= 4) window.scrollTo({ top, behavior: 'auto' })
  }

  // A repeat search can keep the same route, including when no cards match.
  let searchGeneration = 0
  function stopAligning() {
    searchGeneration++
    alignResults = false
  }
  window.addEventListener('wheel', stopAligning, { passive: true })
  window.addEventListener('pointerdown', stopAligning, { passive: true })
  globalThis.superpoeMarketSearchComplete = () => {
    alignResults = true
    const generation = ++searchGeneration
    let attempts = 0
    const step = () => {
      if (generation !== searchGeneration || document.hidden) return
      const target = Array.from(document.querySelectorAll(resultSelector)).find(element => element.getClientRects().length)
      if (target) { align(target); alignResults = false }
      if (++attempts < 8) setTimeout(step, attempts < 3 ? 180 : 360)
    }
    setTimeout(step, 120)
  }

  function publishListings() {
    refreshTimer = undefined
    const queryId = queryAt(path)
    if (!queryId || path !== location.pathname) return
    const rows = listings(config.realm, queryId)
    if (alignResults && rows.length) {
      const results = document.querySelector(resultSelector)
      const target = results?.getClientRects().length ? results : document.querySelector(selector)
      if (target) align(target)
      alignResults = false
    }
    const snapshot = JSON.stringify({ kind: 'listings', realm: config.realm, queryId, path, listings: rows })
    if (snapshot === lastSnapshot) return
    lastSnapshot = snapshot
    submit(snapshot)
  }

  function queryAt(page) {
    const prefix = config.trade + '/search/poe2/'
    if (!page.startsWith(prefix)) return null
    const parts = page.slice(prefix.length).replace(/\/$/, '').split('/')
    return parts.length === 2 && parts[0] && /^[A-Za-z0-9_-]{1,8192}$/.test(parts[1]) ? parts[1] : null
  }

  function render(button, state) {
    const label = affixLabels[state] || affixLabels.idle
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
    let refresh = page !== path || dirty.size > 0
    if (page !== path) {
      for (const card of cards.keys()) remove(card)
      states.clear()
      lastSnapshot = ''
      // Editing criteria can also replace the URL without running a Search.
      if (!path) alignResults = !!queryAt(page)
      path = page
      document.querySelectorAll(selector).forEach(card => dirty.add(card))
    }
    const queryId = queryAt(page)
    for (const card of cards.keys()) if (!card.isConnected) { remove(card); refresh = true }
    if (queryId) {
      const lookup = []
      for (const card of dirty) decorate(card, queryId, lookup)
      for (let i = 0; i < lookup.length; i += 100) {
        submit(JSON.stringify({ kind: 'lookup', realm: config.realm, queryId, path: page, ids: lookup.slice(i, i + 100) }))
      }
      if (refresh && !refreshTimer) refreshTimer = setTimeout(publishListings, 150)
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
      const container = target instanceof Element ? target : target.parentElement
      if (container) {
        const card = container.closest(selector)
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
    attributeFilter: ['data-id', 'data-listing-id', 'data-result-id', 'data-query', 'data-query-id', 'data-realm', 'class', 'hidden', 'style'] })
  function rescan() {
    lastSnapshot = ''
    document.querySelectorAll(selector).forEach(card => dirty.add(card))
    queue()
  }
  window.addEventListener('popstate', rescan)
  window.navigation?.addEventListener('currententrychange', rescan)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) rescan() })
  queue()
}
