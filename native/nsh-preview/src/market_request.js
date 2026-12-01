((origin, stop) => {
  const timeout = AbortSignal.timeout(15_000)
  const signal = stop ? AbortSignal.any([stop, timeout]) : timeout
  async function request(path, body, limit) {
    const response = await fetch(new URL(path, origin), {
      method: body ? 'POST' : 'GET',
      headers: body ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
      body, credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal,
    })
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
      const { value, done } = await reader.read()
      if (done) return JSON.parse(text + decoder.decode())
      bytes += value.byteLength
      if (bytes > limit) { await reader.cancel(); throw new Error('Marketplace response too large') }
      text += decoder.decode(value, { stream: true })
    }
  }
  return request
})
