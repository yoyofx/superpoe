// Installs one Live session in the existing realm's isolated main-frame world.
((input, createRequest) => {
  if (location.origin !== input.origin || location.pathname !== input.pagePath) return false
  globalThis.superpoeLiveSession?.stop()
  const ids = new Set()
  const tokens = new Set()
  const seenIds = new Set()
  const seenTokens = new Set()
  const rows = new Map()
  const abort = new AbortController()
  let phase = 'connecting'
  let socket
  let fetchAt = 0
  let handshakeAt = 0
  let retryAt = 0
  let connectedAt = 0
  let failures = 0
  const retryDelays = [1000, 2000, 5000, 10000, 30000, 60000]
  let fetching = false
  let nextFetch = 0
  let closed = false
  let burst
  let sequence = 0
  let receipt = 0
  let pendingBatch = null
  let syncTrial = input.syncTrial === true
  const diagnostics = { transport: 'closed', authentication: 'unknown', frameCount: 0, lastFrameAt: null, events: [] }
  const event = code => {
    diagnostics.events.push({ code, at: Date.now() })
    if (diagnostics.events.length > 30) diagnostics.events.shift()
  }
  const validId = (value, limit = 128) => typeof value === 'string' && value.length <= limit && /^[A-Za-z0-9_-]+$/.test(value)
  const text = (value) => typeof value === 'string' && value.length <= 160 && !/[\u0000-\u001f\u007f-\u009f]/.test(value) ? value.trim() : ''
  const matchesPage = () => location.origin === input.origin && location.pathname === input.pagePath
  const clear = () => {
    removeEventListener('pagehide', onPageHide)
    abort.abort()
    fetchAt = retryAt = handshakeAt = 0
    ids.clear()
    tokens.clear()
    burst = undefined
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'monitor stopped')
  }
  function end(state) {
    if (closed) return
    closed = true
    phase = state
    diagnostics.transport = 'closed'
    event('stopped')
    clear()
  }
  // A history navigation may cache the document rather than destroy it.
  const onPageHide = () => end('paused')
  addEventListener('pagehide', onPageHide, { once: true })
  globalThis.superpoeLiveSession = {
    generation: input.generation,
    stop: () => end('paused'),
    snapshot: (recordedReceipt, committed) => {
      if (committed) syncTrial = false
      // Keep a verified Fetch receipt until native storage acknowledges it.
      if (pendingBatch?.receipt === recordedReceipt) pendingBatch = null
      // The native host polls even when the WebView is hidden and page timers are throttled.
      if (!closed) {
        const now = performance.now()
        if (!matchesPage()) end('paused')
        else if (handshakeAt && now >= handshakeAt) retry()
        else if (retryAt && now >= retryAt) void connect()
        if (!closed && !syncTrial && !pendingBatch && fetchAt && now >= fetchAt) {
          fetchAt = 0
          void fetchBatch()
        }
      }
      return { phase, rows: [...rows.values()].reverse(), batch: pendingBatch, diagnostics }
    },
  }

  function remember(set, value) {
    set.add(value)
    if (set.size > 5000) set.delete(set.values().next().value)
  }

  function schedule() {
    if (phase !== 'connected' || fetching || fetchAt || (!burst && !tokens.size && !ids.size)) return
    fetchAt = Math.max(performance.now() + 250, nextFetch)
  }

  const request = (...args) => createRequest(input.origin, abort.signal, { distinguishTransportFailures: true })(...args)
  let queryId
  async function fetchBatch() {
    const connection = socket
    if (!burst) {
      burst = { sequence: ++sequence, ids: new Set(ids), tokens: new Set(tokens) }
      ids.clear()
      tokens.clear()
    }
    const current = burst
    const token = current.tokens.values().next().value
    const batch = token ? [] : [...current.ids].slice(0, 10)
    if (token) current.tokens.delete(token)
    for (const id of batch) current.ids.delete(id)
    fetching = true
    try {
      const params = new URLSearchParams({ query: queryId, realm: 'poe2' })
      const reply = await request(input.fetchPrefix + (token || batch.join(',')) + '?' + params, undefined, 1_000_000)
      if (closed || !matchesPage()) return
      if (!Array.isArray(reply?.result) || reply.result.length > 100) return end('fetch-failed')
      // Consume only completed batches so a new Live push can re-deliver an interrupted one.
      if (token) {
        tokens.delete(token)
        remember(seenTokens, token)
      }
      for (const id of batch) {
        ids.delete(id)
        remember(seenIds, id)
      }
      const counts = new Map()
      const verified = []
      for (const row of reply.result) if (validId(row?.id)) counts.set(row.id, (counts.get(row.id) || 0) + 1)
      for (const row of reply.result) {
        const id = row?.id
        if (counts.get(id) !== 1 || (!token && !batch.includes(id)) || rows.has(id) || (token && seenIds.has(id))) continue
        const item = row.item
        const listing = row.listing
        if (!item || !listing || (item.league != null && item.league !== input.league)) continue
        const name = text(item.name) || text(item.baseType) || text(item.typeLine)
        const price = listing.price
        if (!name || !Number.isFinite(price?.amount) || price.amount <= 0 || !/^[a-z0-9_-]{1,32}$/i.test(price.currency ?? '')) continue
        if (token) { current.ids.delete(id); ids.delete(id); remember(seenIds, id) }
        const summary = { id, name, amount: price.amount, currency: price.currency }
        verified.push(summary)
        rows.set(id, summary)
        if (rows.size > 20) rows.delete(rows.keys().next().value)
      }
      if (verified.length) {
        pendingBatch = { receipt: ++receipt, sequence: current.sequence, queryId,
          listingIds: verified.map(row => row.id), listings: verified.slice(-30) }
      }
      event('fetch-complete')
    } catch (error) {
      if (closed || !matchesPage()) return
      event('fetch-failed')
      if (error?.transport) {
        // A WebSocket close may already have scheduled the retry or established a new connection.
        if (socket === connection) retry()
      } else {
        end(httpStopPhase(error, 'fetch') || 'fetch-failed')
      }
    } finally {
      fetching = false
      if (!current.ids.size && !current.tokens.size) burst = undefined
      nextFetch = performance.now() + 1000
      schedule()
    }
  }

  function retry() {
    if (closed) return
    if (syncTrial) return end('connection-failed')
    const now = performance.now()
    if (connectedAt && now - connectedAt >= 30000) failures = 0
    connectedAt = handshakeAt = fetchAt = 0
    const old = socket
    socket = undefined
    if (old && old.readyState < WebSocket.CLOSING) old.close(1000, 'retry')
    diagnostics.transport = 'closed'
    diagnostics.authentication = 'unknown'
    event('reconnecting')
    const delay = retryDelays[Math.min(failures, retryDelays.length - 1)]
    failures = Math.min(failures + 1, retryDelays.length - 1)
    retryAt = now + delay * (1 + Math.random() * 0.2)
    phase = 'reconnecting'
  }

  function httpStopPhase(error, source) {
    if (error?.status === 401 || error?.status === 403) return 'auth-required'
    if (error?.status === 429) return `rate-limited-${source}`
    if (error?.status >= 400 && error.status < 500) return 'invalid-search'
  }

  async function connect() {
    retryAt = 0
    phase = 'connecting'
    try {
      if (!queryId) {
        const search = await request(input.searchPath, JSON.stringify(input.body), 256_000)
        if (closed || !matchesPage()) return end('paused')
        if (!validId(search?.id, 8192) || !Array.isArray(search?.result)) return end('invalid-search')
        queryId = search.id
      }
      const uri = new URL(input.livePrefix + queryId, input.origin)
      uri.protocol = uri.protocol === 'https:' ? 'wss:' : 'ws:'
      const connection = new WebSocket(uri)
      socket = connection
      diagnostics.transport = 'connecting'
      diagnostics.authentication = 'pending'
      event('connecting')
      handshakeAt = performance.now() + 12000
      connection.addEventListener('open', () => {
        if (closed || socket !== connection) return
        diagnostics.transport = 'open'
        event('open')
      })
      connection.addEventListener('message', ({ data }) => {
        if (closed || socket !== connection) return
        if (!matchesPage()) return end('paused')
        diagnostics.transport = 'open'
        diagnostics.frameCount = Math.min(diagnostics.frameCount + 1, 4294967295)
        diagnostics.lastFrameAt = Date.now()
        if (typeof data !== 'string' || data.length > 1_000_000) return
        let payload
        try { payload = JSON.parse(data) } catch { return }
        if (!payload || typeof payload !== 'object') return
        if (payload.auth === false) {
          diagnostics.authentication = 'rejected'
          event('auth-rejected')
          return end('auth-required')
        }
        if (payload.auth === true && phase !== 'connected') {
          handshakeAt = 0
          connectedAt = performance.now()
          phase = 'connected'
          diagnostics.authentication = 'authenticated'
          event('authenticated')
        }
        if (phase !== 'connected') return
        const result = payload.result
        if (Number(payload.count) > 0 && typeof result === 'string' && result.length <= 4096 && /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/.test(result)) {
          if (tokens.size < 5 && !seenTokens.has(result) && !burst?.tokens.has(result)) tokens.add(result)
        }
        const entries = Number(payload.count) > 0 && Array.isArray(result) ? result : Array.isArray(payload.new) ? payload.new : [payload.new]
        for (const id of entries.slice(0, 100)) {
          if (ids.size < 100 && validId(id) && !seenIds.has(id) && !burst?.ids.has(id)) ids.add(id)
        }
        schedule()
      })
      connection.addEventListener('close', ({ code }) => {
        if (closed || socket !== connection) return
        diagnostics.transport = 'closed'
        if (code === 4001 || code === 4401) {
          diagnostics.authentication = 'rejected'
          event('auth-rejected')
          end('auth-required')
        }
        else if (code === 1013) end('rate-limited-websocket')
        else if (code === 1008 || code === 4004) end('invalid-search')
        else retry()
      })
    } catch (error) {
      const terminal = httpStopPhase(error, 'search')
      if (terminal) end(terminal)
      else retry()
    }
  }
  void connect()
  return true
})
