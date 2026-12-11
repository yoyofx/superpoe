import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClientLogger } from '../../electron/clientLogger'

const temporaryDirectories: string[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('ClientLogger', () => {
  it('writes app and market events to separate files', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T08:00:00.000Z'))
    const directory = mkdtempSync(path.join(tmpdir(), 'superpoe-logger-'))
    temporaryDirectories.push(directory)
    const appLogger = new ClientLogger(directory, 'app')
    const marketLogger = new ClientLogger(directory, 'market')

    appLogger.info('app', 'started')
    marketLogger.warn('market-browser', 'navigation-failed', {
      statusCode: 502,
      hasPoeSession: false,
      tokenCount: 3,
      accessToken: 'must-not-be-logged',
    })

    expect(readdirSync(directory).sort()).toEqual([
      'app-2026-12-10.jsonl',
      'market-2026-12-10.jsonl',
    ])
    expect(JSON.parse(readFileSync(path.join(directory, 'app-2026-12-10.jsonl'), 'utf8').trim())).toMatchObject({
      module: 'app',
      event: 'started',
    })
    expect(JSON.parse(readFileSync(path.join(directory, 'market-2026-12-10.jsonl'), 'utf8').trim())).toMatchObject({
      module: 'market-browser',
      event: 'navigation-failed',
      data: {
        statusCode: 502,
        hasPoeSession: false,
        tokenCount: 3,
        accessToken: '[redacted]',
      },
    })
  })

  it('exports both log channels in timestamp order', () => {
    vi.useFakeTimers()
    const directory = mkdtempSync(path.join(tmpdir(), 'superpoe-logger-'))
    temporaryDirectories.push(directory)
    const appLogger = new ClientLogger(directory, 'app')
    const marketLogger = new ClientLogger(directory, 'market')

    vi.setSystemTime(new Date('2026-12-10T08:00:02.000Z'))
    marketLogger.info('market-monitor', 'connected')
    vi.setSystemTime(new Date('2026-12-10T08:00:01.000Z'))
    appLogger.info('app', 'ready')
    vi.setSystemTime(new Date('2026-12-10T08:00:03.000Z'))
    const destination = path.join(directory, 'diagnostic.json')

    appLogger.exportDiagnosticLog(destination, { appVersion: '0.6.1' })

    const exported = JSON.parse(readFileSync(destination, 'utf8')) as {
      events: Array<{ event: string; logChannel: string; time: string }>
    }
    expect(exported.events.map(({ event }) => event)).toEqual(['ready', 'connected'])
    expect(exported.events.map(({ logChannel }) => logChannel)).toEqual(['app', 'market'])
    expect(exported.events.map(({ time }) => time)).toEqual([
      '2026-12-10T08:00:01.000Z',
      '2026-12-10T08:00:02.000Z',
    ])
  })
})
