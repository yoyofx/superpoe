((origin) => {
  if (location.origin !== origin || !/^\/trade2(?:\/|$)/.test(location.pathname)) return
  const captures = []
  const encoder = new TextEncoder()
  const maxQuery = 500_000
  const maxResult = 256_000
  const maxTransfer = 2_000_000
  const maxAge = 120_000
  const maxCaptures = 12
  const route = /^\/api\/trade2\/search\/poe2\/[^/]+$/

  function endpoint(input) {
    const url = new URL(input, location.href)
    return url.origin === origin && !url.username && !url.password && route.test(url.pathname) ? url : null
  }

  function record(started, path, body, response) {
    if (typeof body !== 'string' || body.length > maxQuery || encoder.encode(body).length > maxQuery) return
    const id = response?.id
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(id) || !Array.isArray(response.result)) return
    const text = JSON.stringify({ path, body, id })
    const bytes = encoder.encode(text).length + 1
    if (bytes >= maxTransfer || Date.now() - started > maxAge) return
    const index = captures.findIndex(item => item.path === path && item.id === id)
    if (index !== -1) {
      if (captures[index].started > started) return
      captures.splice(index, 1)
    }
    captures.push({ started, path, id, text, bytes })
    captures.sort((a, b) => a.started - b.started)
    if (captures.length > maxCaptures) captures.shift()
  }

  // A native, explicit Save reads this bounded list. The page gets no native message handler.
  Object.defineProperty(window, '__superpoeSearchCandidates', { value: () => {
    let bytes = 2
    const selected = []
    for (const item of captures.slice().reverse()) {
      if (Date.now() - item.started > maxAge || bytes + item.bytes > maxTransfer) continue
      bytes += item.bytes
      selected.push(item.text)
    }
    return '[' + selected.reverse().join(',') + ']'
  } })

  async function read(stream, limit) {
    if (!stream) return ''
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let bytes = 0
    let text = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return text + decoder.decode()
      bytes += value.byteLength
      if (bytes > limit) {
        void reader.cancel().catch(() => {})
        return null
      }
      text += decoder.decode(value, { stream: true })
    }
  }

  const fetchPage = window.fetch
  window.fetch = function (input, init) {
    let target, body
    const started = Date.now()
    try {
      const request = input instanceof Request ? input : null
      if (String(init?.method ?? request?.method ?? 'GET').toUpperCase() === 'POST') {
        target = endpoint(request ? request.url : input)
        if (target) {
          if (typeof init?.body === 'string') body = Promise.resolve(init.body)
          else if (init?.body == null && request) body = read(request.clone().body, maxQuery).catch(() => null)
        }
      }
    } catch { /* A request outside the observer still proceeds normally. */ }
    const original = Reflect.apply(fetchPage, this, arguments)
    if (target && body) void original.then(async response => {
      if (response.status !== 200 || response.redirected || response.url !== target.href ||
          !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) return
      const text = await read(response.clone().body, maxResult)
      if (text) record(started, target.pathname, await body, JSON.parse(text))
    }).catch(() => {})
    return original
  }

  const requests = new WeakMap()
  const open = XMLHttpRequest.prototype.open
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, input) {
    const result = Reflect.apply(open, this, arguments)
    requests.delete(this)
    try {
      const target = String(method).toUpperCase() === 'POST' && endpoint(input)
      if (target) requests.set(this, target)
    } catch { /* Leave the page's request untouched. */ }
    return result
  }
  XMLHttpRequest.prototype.send = function (body) {
    const target = requests.get(this)
    if (!target || typeof body !== 'string' || body.length > maxQuery) return Reflect.apply(send, this, arguments)
    const started = Date.now()
    // A dedicated listener is removed when send throws or this request is reused.
    const done = () => {
      try {
        if (this.status !== 200 || this.responseURL !== target.href ||
            !/^application\/json(?:\s*;|$)/i.test(this.getResponseHeader('content-type') ?? '')) return
        let response
        if (this.responseType === 'json') {
          response = this.response
        } else if (!this.responseType || this.responseType === 'text') {
          const text = this.responseText
          if (text.length <= maxResult && encoder.encode(text).length <= maxResult) response = JSON.parse(text)
        }
        record(started, target.pathname, body, response)
      } catch { /* Never alter the page's response. */ }
    }
    this.addEventListener('loadend', done, { once: true })
    try {
      return Reflect.apply(send, this, arguments)
    } catch (error) {
      this.removeEventListener('loadend', done)
      throw error
    }
  }
})
