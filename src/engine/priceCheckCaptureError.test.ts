import { describe, expect, it } from 'vitest'
import {
  PriceCheckCaptureError,
  classifyPriceCheckCaptureError,
  priceCheckErrorCode,
} from './priceCheckCaptureError'

describe('price check capture errors', () => {
  it('distinguishes a real permission mismatch from a generic copy timeout', () => {
    expect(classifyPriceCheckCaptureError(
      'Path of Exile 2 is running as administrator. Restart SuperPoE as administrator to use the price checker.',
      'permission-mismatch',
    )).toEqual({ capture: true, permissionMismatch: true })

    expect(classifyPriceCheckCaptureError(
      'The game did not copy an item. Keep Path of Exile 2 focused and try again.',
      'copy-timeout',
    )).toEqual({ capture: true, permissionMismatch: false })
  })

  it('does not classify the old timeout hint as a permission mismatch', () => {
    expect(classifyPriceCheckCaptureError(
      'The game did not copy an item. Keep Path of Exile 2 focused and try again. If the game is running as administrator, restart SuperPoE as administrator too.',
    )).toEqual({ capture: true, permissionMismatch: false })
  })

  it('reads known capture codes without leaking unrelated Node error codes', () => {
    expect(priceCheckErrorCode(new PriceCheckCaptureError('copy-timeout', 'timed out'))).toBe('copy-timeout')
    expect(priceCheckErrorCode(Object.assign(new Error('missing'), { code: 'ENOENT' }))).toBeUndefined()
  })
})
