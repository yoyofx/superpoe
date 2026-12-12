((origin, stop, { distinguishTransportFailures = false } = {}) => {
  const timeout = AbortSignal.timeout(15_000)
  const signal = stop ? AbortSignal.any([stop, timeout]) : timeout
  async function transfer(pending) {
    try {
      return await pending
    } catch (cause) {
      if (!distinguishTransportFailures) throw cause
      throw Object.assign(new Error('Marketplace transport failed', { cause }), { transport: true })
    }
  }
  async function request(path, body, limit) {
    const response = await transfer(fetch(new URL(path, origin), {
      method: body ? 'POST' : 'GET',
      headers: body ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
      // An unfollowed redirect is rejected by the status check, not treated as a transport loss.
      body, credentials: 'same-origin', redirect: distinguishTransportFailures ? 'manual' : 'error', cache: 'no-store', signal,
    }))
    if (response.status !== 200) {
      throw Object.assign(new Error('Unexpected marketplace response'), { status: response.status })
    }
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) {
      throw new Error('Unexpected marketplace response')
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let bytes = 0
    let text = ''
    for (;;) {
      const { value, done } = await transfer(reader.read())
      if (done) return JSON.parse(text + decoder.decode())
      bytes += value.byteLength
      if (bytes > limit) { await reader.cancel(); throw new Error('Marketplace response too large') }
      text += decoder.decode(value, { stream: true })
    }
  }
  return request
})
