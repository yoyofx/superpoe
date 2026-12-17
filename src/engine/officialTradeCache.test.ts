import { describe, expect, it } from 'vitest'
import { parseOfficialCacheValue } from './officialTradeCache'

describe('official trade lscache values', () => {
  const payload = { result: [{ id: 'explicit.stat_1', text: 'Grants Lesser Test Affinity' }] }
  const now = Date.parse('2026-12-17T00:00:00.000Z')

  it('reuses a fresh official lscache entry', () => {
    const expiration = (now + 60_000).toString(36)
    expect(parseOfficialCacheValue(JSON.stringify(payload), expiration, now)).toEqual(payload)
  })

  it('ignores an expired official lscache entry instead of freezing old stats', () => {
    const expiration = (now - 60_000).toString(36)
    expect(parseOfficialCacheValue(JSON.stringify(payload), expiration, now)).toBeUndefined()
  })

  it('keeps supporting JSON-wrapped caches and expires them by their timestamp', () => {
    const wrapper = (expires: number) => JSON.stringify({ expires, value: JSON.stringify(payload) })
    expect(parseOfficialCacheValue(wrapper(now + 60_000), null, now)).toEqual(payload)
    expect(parseOfficialCacheValue(wrapper(now - 60_000), null, now)).toBeUndefined()
  })
})
