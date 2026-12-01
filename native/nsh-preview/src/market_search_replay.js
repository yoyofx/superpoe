(async (input, request) => {
  // Runs only on explicit restore in an isolated world in the marketplace tab.
  if (location.origin !== input.origin || location.pathname !== input.pagePath) {
    return { state: 'restore-page' }
  }
  let search
  try {
    search = await request(input.searchPath, JSON.stringify(input.body), 256_000)
  } catch {
    return { state: 'restore-search-failed' }
  }
  const { id, result } = search ?? {}
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(id) || !Array.isArray(result)) {
    return { state: 'restore-search-failed' }
  }
  const first = result.find(value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value))
  if (!first) return { state: result.length === 0 ? 'restored-empty' : 'restore-fetch-failed', id }
  try {
    const params = new URLSearchParams({ query: id, realm: 'poe2' })
    const details = await request(input.fetchPrefix + first + '?' + params, undefined, 1_000_000)
    if (Array.isArray(details?.result) && details.result.some(entry => entry?.id === first && entry.item && entry.listing)) {
      return { state: 'restored', id }
    }
  } catch {
    // Never return transport errors, headers, or listing contents to the host.
  }
  return { state: 'restore-fetch-failed' }
})
