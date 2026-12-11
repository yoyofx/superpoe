import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export type MarketBrowserResetRealm = 'cn' | 'global'

interface PendingMarketBrowserReset {
  version: 1
  realm: MarketBrowserResetRealm
  requestedAt: string
  clearCredentials: boolean
}

export interface MarketBrowserResetLogger {
  info(module: string, event: string, data?: unknown): void
  warn(module: string, event: string, data?: unknown): void
  error(module: string, event: string, data?: unknown): void
}

interface ConsumeMarketBrowserResetOptions {
  userDataPath: string
  partitionForRealm: (realm: MarketBrowserResetRealm) => string
  clearCredentialsForRealm?: (realm: MarketBrowserResetRealm) => boolean
  logger: MarketBrowserResetLogger
}

const markerFileName = 'market-browser-reset.v1.json'

export function marketBrowserResetMarkerPath(userDataPath: string): string {
  return path.join(userDataPath, 'trade', markerFileName)
}

export function writeMarketBrowserResetMarker(
  userDataPath: string,
  realm: MarketBrowserResetRealm,
  clearCredentials = false,
): void {
  const marker: PendingMarketBrowserReset = {
    version: 1,
    realm,
    requestedAt: new Date().toISOString(),
    clearCredentials,
  }
  const markerPath = marketBrowserResetMarkerPath(userDataPath)
  mkdirSync(path.dirname(markerPath), { recursive: true })
  writeFileSync(markerPath, JSON.stringify(marker), 'utf8')
}

export function consumeMarketBrowserReset(options: ConsumeMarketBrowserResetOptions): boolean {
  const markerPath = marketBrowserResetMarkerPath(options.userDataPath)
  if (!existsSync(markerPath)) return false

  let marker: PendingMarketBrowserReset | null = null
  try {
    const value = JSON.parse(readFileSync(markerPath, 'utf8')) as Partial<PendingMarketBrowserReset>
    if (value.version === 1 && (value.realm === 'cn' || value.realm === 'global')) {
      marker = {
        version: 1,
        realm: value.realm,
        requestedAt: typeof value.requestedAt === 'string' ? value.requestedAt : '',
        clearCredentials: value.clearCredentials === true,
      }
    }
  } catch (error) {
    options.logger.warn('market-browser', 'reset-marker-invalid', { error })
  }

  if (!marker) {
    try { unlinkSync(markerPath) } catch { /* best effort */ }
    return false
  }

  const partition = options.partitionForRealm(marker.realm)
  const separator = partition.indexOf(':')
  const directoryName = separator >= 0 ? partition.slice(separator + 1) : partition
  const partitionPath = path.join(options.userDataPath, 'Partitions', directoryName)
  try {
    rmSync(partitionPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    if (marker.clearCredentials
      && (!options.clearCredentialsForRealm || !options.clearCredentialsForRealm(marker.realm))) {
      throw new Error('Failed to clear the encrypted trade credential')
    }
    unlinkSync(markerPath)
    options.logger.info('market-browser', 'partition-reset-completed', {
      realm: marker.realm,
      partition: path.basename(partitionPath),
      clearCredentials: marker.clearCredentials,
    })
    return true
  } catch (error) {
    options.logger.error('market-browser', 'partition-reset-failed', {
      realm: marker.realm,
      partition: path.basename(partitionPath),
      error,
    })
    return false
  }
}
