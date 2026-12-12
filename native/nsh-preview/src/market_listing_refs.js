(() => {
  // The same card shapes and references are used by both marketplace entry points.
  const selector = [
    '.resultset .row[data-id]', '.search-results .row[data-id]', '.row[data-listing-id]',
    '.row[data-result-id]', '[data-listing-id][class*="result"]', '[data-result-id][class*="result"]',
  ].join(',')
  function reference(card, realm, queryId) {
    const data = card.dataset
    const listingId = data.listingId || data.resultId || data.id || ''
    const declaredQuery = data.queryId || data.query || queryId
    if (!/^[A-Za-z0-9_-]{4,160}$/.test(listingId) || declaredQuery !== queryId ||
        (data.realm !== undefined && data.realm !== 'poe2' && data.realm !== realm)) return null
    return { realm, queryId, listingId }
  }
  return { selector, reference }
})
