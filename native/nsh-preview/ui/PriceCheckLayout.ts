export const PRICE_CHECK_WIDE_MIN = 880

export function widePriceLayout(windows: boolean, width: number): boolean {
  return windows && Number.isFinite(width) && width >= PRICE_CHECK_WIDE_MIN
}

export function showPriceSetup(windows: boolean, hasResult: boolean, open: boolean): boolean {
  return !windows || !hasResult || open
}
