(async (input, request, exactItem) => {
  // The native caller resolves the listing. Keep the fresh token in this isolated world.
  if (location.origin !== input.origin || location.pathname !== input.pagePath) return 'failed'
  const page = location.href
  const requestError = (status) => {
    if (status === 401 || status === 403) return 'auth-required'
    if (status === 429) return 'rate-limited'
    if (status === 404 || status === 410) return 'unavailable'
  }
  let reply
  try {
    const query = new URLSearchParams({ query: input.queryId, realm: 'poe2' })
    reply = await request(`${input.fetchPrefix}${input.listingId}?${query}`, undefined, 1_000_000)
  } catch (error) {
    return requestError(error?.status) || 'failed'
  }
  if (location.href !== page) return 'failed'
  if (!Array.isArray(reply?.result) || reply.result.length !== 1) return 'unavailable'
  const row = reply.result[0]
  const token = row?.listing?.hideout_token
  const sameScope = value => (value?.realm == null || value.realm === 'poe2' || value.realm === input.realm)
    && (value?.league == null || value.league === input.league)
    && (value?.queryId == null || value.queryId === input.queryId)
  if (row?.id !== input.listingId || row.item?.league !== input.league
      || !sameScope(reply) || !sameScope(row) || !sameScope(row.item) || !sameScope(row.listing)
      || (input.exactItem && !exactItem(row.item, input.exactItem))
      || typeof token !== 'string' || !/^[A-Za-z0-9_.+/=-]{1,8192}$/.test(token)) return 'unavailable'
  try {
    // A bodyless 204 is a valid acknowledgement. Do not retry or follow redirects.
    const response = await fetch(new URL(input.hideoutPath, input.origin), {
      method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ token }), signal: AbortSignal.timeout(10_000),
    })
    void response.body?.cancel().catch(() => {})
    if (response.ok) return 'sent'
    if (response.status === 400) return 'game-offline'
    return requestError(response.status) || 'unconfirmed'
  } catch {
    return 'unconfirmed'
  }
})
