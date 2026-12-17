const LSCACHE_EXPIRY_RADIX = 36

function readExpiration(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string' || !value.trim()) return undefined
  const parsed = Number.parseInt(value.trim(), LSCACHE_EXPIRY_RADIX)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * Reads either the current lscache layout (`value` plus a separate
 * `-cacheexpiration` key) or the older JSON wrapper. Without the companion
 * expiration check, an expired item/stat catalog can be reused forever.
 */
export function parseOfficialCacheValue(
  value: string | null | undefined,
  expiration?: string | null,
  now = Date.now(),
): unknown {
  if (!value) return undefined
  let parsed: unknown = value
  for (let attempt = 0; attempt < 4 && typeof parsed === 'string'; attempt += 1) {
    try { parsed = JSON.parse(parsed) } catch { return undefined }
  }
  const record = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : undefined
  const expires = readExpiration(record?.expires)
  if (expires !== undefined && expires <= now) return undefined
  const companionExpiration = readExpiration(expiration)
  if (companionExpiration !== undefined && companionExpiration <= now) return undefined
  const cachedValue = record?.value
  if (typeof cachedValue === 'string') {
    try { return JSON.parse(cachedValue) } catch { return undefined }
  }
  const result = cachedValue ?? parsed
  return result == null ? undefined : result
}
