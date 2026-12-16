import type { PriceCheckCaptureErrorCode } from '../types/market.js'

const CAPTURE_ERROR_CODES = new Set<PriceCheckCaptureErrorCode>([
  'capture-unsupported',
  'game-not-running',
  'permission-mismatch',
  'copy-send-failed',
  'copy-timeout',
])

export class PriceCheckCaptureError extends Error {
  readonly code: PriceCheckCaptureErrorCode

  constructor(code: PriceCheckCaptureErrorCode, message: string) {
    super(message)
    this.name = 'PriceCheckCaptureError'
    this.code = code
  }
}

export function priceCheckErrorCode(error: unknown): PriceCheckCaptureErrorCode | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && CAPTURE_ERROR_CODES.has(code as PriceCheckCaptureErrorCode)
    ? code as PriceCheckCaptureErrorCode
    : undefined
}

export function classifyPriceCheckCaptureError(
  error: string | undefined,
  code?: string,
): { capture: boolean; permissionMismatch: boolean } {
  const permissionMismatch = code === 'permission-mismatch'
    || (code == null && /^Path of Exile 2 is running as administrator\./i.test(error || ''))
  const copyFailure = code === 'copy-timeout'
    || code === 'copy-send-failed'
    || (code == null && /^The game did not copy an item\./i.test(error || ''))
  return {
    capture: permissionMismatch || copyFailure,
    permissionMismatch,
  }
}
