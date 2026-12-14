import { describe, expect, it } from 'vitest'
import { PRICE_CHECK_WIDE_MIN, showPriceSetup, widePriceLayout } from '../../native/nsh-preview/ui/PriceCheckLayout'

describe('NSH price-check responsive layout', () => {
  it('uses two columns only in a sufficiently wide Windows window', () => {
    expect(widePriceLayout(true, PRICE_CHECK_WIDE_MIN - 1)).toBe(false)
    expect(widePriceLayout(true, PRICE_CHECK_WIDE_MIN)).toBe(true)
    expect(widePriceLayout(false, 1200)).toBe(false)
    expect(widePriceLayout(true, Number.NaN)).toBe(false)
  })

  it('keeps setup accessible for drafts and allows result-time editing on Windows', () => {
    expect(showPriceSetup(true, false, false)).toBe(true)
    expect(showPriceSetup(true, true, false)).toBe(false)
    expect(showPriceSetup(true, true, true)).toBe(true)
    expect(showPriceSetup(false, true, false)).toBe(true)
  })
})
