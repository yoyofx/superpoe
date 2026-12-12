import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  consumeMarketBrowserReset,
  marketBrowserResetMarkerPath,
  writeMarketBrowserResetMarker,
  type MarketBrowserResetRealm,
} from '../../electron/marketBrowserReset'

const partitions: Record<MarketBrowserResetRealm, string> = {
  cn: 'persist:superpoe-trade-cn',
  global: 'persist:superpoe-trade-global',
}

describe('market browser reset', () => {
  let userDataPath: string | null = null

  afterEach(() => {
    if (userDataPath) rmSync(userDataPath, { recursive: true, force: true })
    userDataPath = null
  })

  it('clears only the requested realm and consumes its marker', () => {
    userDataPath = mkdtempSync(path.join(tmpdir(), 'superpoe-market-reset-'))
    const globalPartition = path.join(userDataPath, 'Partitions', 'superpoe-trade-global')
    const cnPartition = path.join(userDataPath, 'Partitions', 'superpoe-trade-cn')
    mkdirSync(globalPartition, { recursive: true })
    mkdirSync(cnPartition, { recursive: true })
    writeMarketBrowserResetMarker(userDataPath, 'global')

    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const cleared = consumeMarketBrowserReset({
      userDataPath,
      partitionForRealm: (realm) => partitions[realm],
      logger,
    })

    expect(cleared).toBe(true)
    expect(existsSync(globalPartition)).toBe(false)
    expect(existsSync(cnPartition)).toBe(true)
    expect(existsSync(marketBrowserResetMarkerPath(userDataPath))).toBe(false)
    expect(logger.info).toHaveBeenCalledWith(
      'market-browser',
      'partition-reset-completed',
      expect.objectContaining({ realm: 'global', partition: 'superpoe-trade-global' }),
    )
  })

  it('removes the encrypted credential when full clear is requested', () => {
    userDataPath = mkdtempSync(path.join(tmpdir(), 'superpoe-market-reset-'))
    const globalPartition = path.join(userDataPath, 'Partitions', 'superpoe-trade-global')
    mkdirSync(globalPartition, { recursive: true })
    writeMarketBrowserResetMarker(userDataPath, 'global', true)

    const clearCredentialsForRealm = vi.fn(() => true)
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const cleared = consumeMarketBrowserReset({
      userDataPath,
      partitionForRealm: (realm) => partitions[realm],
      clearCredentialsForRealm,
      logger,
    })

    expect(cleared).toBe(true)
    expect(clearCredentialsForRealm).toHaveBeenCalledWith('global')
    expect(existsSync(globalPartition)).toBe(false)
    expect(existsSync(marketBrowserResetMarkerPath(userDataPath))).toBe(false)
    expect(logger.info).toHaveBeenCalledWith(
      'market-browser',
      'partition-reset-completed',
      expect.objectContaining({ realm: 'global', clearCredentials: true }),
    )
  })

  it('does nothing when no reset was requested', () => {
    userDataPath = mkdtempSync(path.join(tmpdir(), 'superpoe-market-reset-'))
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

    expect(consumeMarketBrowserReset({
      userDataPath,
      partitionForRealm: (realm) => partitions[realm],
      logger,
    })).toBe(false)
    expect(logger.info).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })
})
