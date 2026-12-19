import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { campaignSegmentForAreaId } from '../../electron/campaignAreaRules.js'
import { CAMPAIGN_SEGMENTS, CampaignTimerStore } from '../../electron/campaignTimerStore.js'

const tempDirectories: string[] = []

afterEach(() => {
  vi.useRealTimers()
  while (tempDirectories.length) rmSync(tempDirectories.pop()!, { recursive: true, force: true })
})

describe('campaign area classification', () => {
  it('maps the six 1.0 campaign chapters and ignores removed interlude areas', () => {
    expect(campaignSegmentForAreaId('G1_town')).toBe('act1')
    expect(campaignSegmentForAreaId('G2_town')).toBe('act2')
    expect(campaignSegmentForAreaId('G3_town')).toBe('act3')
    expect(campaignSegmentForAreaId('G4_town')).toBe('act4')
    expect(campaignSegmentForAreaId('G5_town')).toBe('act5')
    expect(campaignSegmentForAreaId('G6_town')).toBe('act6')
    expect(campaignSegmentForAreaId('P1_Town')).toBeNull()
    expect(campaignSegmentForAreaId('P2_Town')).toBeNull()
    expect(campaignSegmentForAreaId('P3_Town')).toBeNull()
    expect(campaignSegmentForAreaId('MapSavanna')).toBeNull()
  })
})

describe('campaign timer persistence', () => {
  it.each(['idle', 'paused', 'running'] as const)('allows repeated disposal of a %s timer and preserves its final checkpoint', (status) => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-campaign-dispose-'))
    tempDirectories.push(directory)
    const databasePath = path.join(directory, 'campaign.sqlite')
    const store = new CampaignTimerStore(databasePath)
    if (status !== 'idle') store.start('act1')
    vi.advanceTimersByTime(2_000)
    if (status === 'paused') store.pause()
    vi.advanceTimersByTime(2_000)
    store.dispose()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(2_000)
    expect(() => store.dispose()).not.toThrow()

    const restored = new CampaignTimerStore(databasePath)
    try {
      expect(restored.getSnapshot()).toMatchObject({
        status,
        elapsed: status === 'running' ? 6_000 : status === 'paused' ? 2_000 : 0,
      })
    } finally {
      restored.dispose()
    }
  })

  it('restores paused totals and separates chapter elapsed time', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-campaign-'))
    tempDirectories.push(directory)
    const databasePath = path.join(directory, 'campaign.sqlite')
    const first = new CampaignTimerStore(databasePath)
    first.setCurrentArea('G1_town', 'act1', 1_000)
    first.start(null, 1_000)
    first.checkpoint(4_000)
    first.pause(5_000)
    first.dispose()

    const restored = new CampaignTimerStore(databasePath)
    expect(restored.getSnapshot(5_000)).toMatchObject({ status: 'paused', elapsed: 4_000 })
    restored.start(null, 6_000)
    restored.setCurrentArea('G2_town', 'act2', 7_000)
    restored.checkpoint(9_000)
    const snapshot = restored.getSnapshot(9_000)
    expect(snapshot.elapsed).toBe(7_000)
    expect(snapshot.segments.find((segment) => segment.key === 'act1')?.elapsed).toBe(5_000)
    expect(snapshot.segments.find((segment) => segment.key === 'act2')?.elapsed).toBe(2_000)
    restored.complete(10_000)
    expect(restored.getSnapshot(10_000).status).toBe('completed')
    restored.reset()
    expect(restored.getSnapshot(10_000).runId).toBeNull()
    restored.dispose()
  })

  it('keeps the current chapter when an active run returns to an older chapter', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-campaign-order-'))
    tempDirectories.push(directory)
    const store = new CampaignTimerStore(path.join(directory, 'campaign.sqlite'))
    store.start('act1', 1_000)
    store.setCurrentArea('G2_town', 'act2', 3_000)
    store.setCurrentArea('G5_town', 'act5', 5_000)
    store.setCurrentArea('G6_town', 'act6', 7_000)

    store.setCurrentArea('G5_town', 'act5', 9_000)
    store.setCurrentArea('G4_town', 'act4', 11_000)
    expect(store.getSnapshot(11_000)).toMatchObject({ status: 'running', currentSegment: 'act6', elapsed: 10_000 })

    store.pause(11_000)
    store.setCurrentArea('G3_town', 'act3', 13_000)
    expect(store.getSnapshot(15_000)).toMatchObject({ status: 'paused', currentSegment: 'act6', elapsed: 10_000 })
    store.start(null, 17_000)
    store.checkpoint(19_000)
    store.complete(19_000)

    const run = store.getStatistics().runs[0]
    expect(run.fullRoute).toBe(false)
    expect(run.elapsed).toBe(12_000)
    expect(run.segments.map(segment => [segment.key, segment.elapsed])).toEqual([
      ['act1', 2_000], ['act2', 2_000], ['act3', 0], ['act4', 0], ['act5', 2_000], ['act6', 6_000],
    ])

    store.setCurrentArea('G2_town', 'act2', 20_000)
    store.start(null, 21_000)
    expect(store.getSnapshot(21_000)).toMatchObject({ status: 'running', currentSegment: 'act2', elapsed: 0 })
    store.reset()
    store.dispose()
  })
})

describe('campaign statistics', () => {
  const createStore = () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-campaign-stats-'))
    tempDirectories.push(directory)
    const databasePath = path.join(directory, 'campaign.sqlite')
    return { store: new CampaignTimerStore(databasePath), databasePath }
  }
  const finishFullRoute = (store: CampaignTimerStore, start: number, split: number) => {
    store.start('act1', start)
    CAMPAIGN_SEGMENTS.slice(1).forEach((segment, index) => store.setCurrentArea(`area-${segment}`, segment, start + (index + 1) * split))
    store.complete(start + CAMPAIGN_SEGMENTS.length * split)
  }

  it('aggregates completed records, keeps partial runs separate, and excludes active runs', () => {
    const { store } = createStore()
    try {
      finishFullRoute(store, 1000, 1000)
      store.reset()
      finishFullRoute(store, 10000, 2000)
      store.reset()
      store.start('act3', 30000)
      store.complete(33000)
      store.reset()
      store.start('act1', 40000)

      const stats = store.getStatistics(0, 42000)
      expect(stats).toMatchObject({ completedRuns: 3, totalElapsed: 21000, fullRouteRuns: 2, bestElapsed: 6000, averageElapsed: 9000,
        current: { status: 'running', elapsed: 2000, segment: 'act1' } })
      expect(stats.chapters[0]).toEqual({ key: 'act1', count: 2, best: 1000, average: 1500, latest: 2000 })
      expect(stats.chapters[2]).toEqual({ key: 'act3', count: 3, best: 1000, average: 2000, latest: 3000 })
      expect(stats.runs.map(run => [run.elapsed, run.fullRoute])).toEqual([[3000, false], [12000, true], [6000, true]])
      store.pause(43000)
      expect(store.getStatistics(0, 50000).current).toMatchObject({ status: 'paused', elapsed: 3000 })
    } finally { store.dispose() }
  })

  it('preserves completed history after reset and reopening the database', () => {
    const { store, databasePath } = createStore()
    finishFullRoute(store, 1000, 1000)
    store.reset()
    store.dispose()
    const restored = new CampaignTimerStore(databasePath)
    try {
      expect(restored.getStatistics()).toMatchObject({ completedRuns: 1, bestElapsed: 6000, current: { status: 'idle' } })
      expect(restored.getStatistics().runs[0].segments.map(segment => segment.elapsed)).toEqual([1000, 1000, 1000, 1000, 1000, 1000])
      restored.start('act2', 20000)
      restored.reset()
      expect(restored.getStatistics().completedRuns).toBe(1)
    } finally { restored.dispose() }
  })

  it('returns empty statistics and paginates history without changing aggregates', () => {
    const { store } = createStore()
    try {
      expect(store.getStatistics()).toMatchObject({ completedRuns: 0, bestElapsed: null, averageElapsed: null, runs: [], page: 0 })
      expect(store.getStatistics().chapters.every(chapter => chapter.count === 0 && chapter.latest === null)).toBe(true)
      for (let index = 0; index < 21; index++) {
        store.start('act2', index * 10000)
        store.complete(index * 10000 + 1000)
        store.reset()
      }
      const first = store.getStatistics()
      const last = store.getStatistics(100)
      expect(first).toMatchObject({ completedRuns: 21, totalElapsed: 21000, fullRouteRuns: 0, bestElapsed: null, page: 0, pageSize: 20 })
      expect(first.runs).toHaveLength(20)
      expect(last.page).toBe(1)
      expect(last.runs.map(run => run.id)).toEqual([1])
      expect(last.chapters).toEqual(first.chapters)
      expect(store.getStatistics(-1).page).toBe(0)
    } finally { store.dispose() }
  })

  it('keeps legacy interlude history readable without counting it as a six-chapter route and closes unfinished legacy runs', () => {
    const { store, databasePath } = createStore()
    store.dispose()
    const legacy = new DatabaseSync(databasePath)
    legacy.exec(`
      DELETE FROM schema_migrations;
      INSERT INTO campaign_runs(id, status, started_at, completed_at, total_elapsed_ms, current_segment, current_area_id, last_checkpoint_at)
      VALUES
        (101, 'completed', 1000, 6000, 5000, 'interlude', 'P1_Town', 5500),
        (102, 'running', 10000, NULL, 3000, 'interlude', 'P1_Town', 13000);
      INSERT INTO campaign_segments(run_id, segment_key, elapsed_ms)
      VALUES
        (101, 'act1', 1000), (101, 'act2', 1000), (101, 'act3', 1000), (101, 'act4', 1000), (101, 'interlude', 1000),
        (102, 'act1', 3000);
      INSERT INTO campaign_progress(run_id, current_segment, current_area_id, updated_at)
      VALUES (102, 'interlude', 'P1_Town', 13000);
    `)
    legacy.close()

    const restored = new CampaignTimerStore(databasePath)
    try {
      const stats = restored.getStatistics()
      expect(stats).toMatchObject({ completedRuns: 2, totalElapsed: 8000, fullRouteRuns: 0, bestElapsed: null, averageElapsed: null, current: { status: 'idle' } })
      expect(stats.runs.map(run => [run.id, run.elapsed, run.fullRoute])).toEqual([[102, 3000, false], [101, 5000, false]])
      expect(stats.runs[1].segments.map(segment => segment.elapsed)).toEqual([1000, 1000, 1000, 1000, 0, 0])
      expect(stats.chapters.map(chapter => chapter.key)).toEqual(['act1', 'act2', 'act3', 'act4', 'act5', 'act6'])
      expect(stats.chapters[0]).toMatchObject({ count: 2, best: 1000, average: 2000, latest: 3000 })
      expect(stats.chapters[4]).toMatchObject({ key: 'act5', count: 0, latest: null })
      expect(restored.getSnapshot().status).toBe('idle')
    } finally { restored.dispose() }
  })

  it('backfills missing chapter rows for an active pre-1.0 run so act5 and act6 keep timing', () => {
    const { store, databasePath } = createStore()
    store.dispose()
    const legacy = new DatabaseSync(databasePath)
    legacy.exec(`
      DELETE FROM schema_migrations;
      INSERT INTO campaign_runs(id, status, started_at, completed_at, total_elapsed_ms, current_segment, current_area_id, last_checkpoint_at)
      VALUES (201, 'paused', 1000, NULL, 3000, 'act4', 'G4_town', 13000);
      INSERT INTO campaign_segments(run_id, segment_key, elapsed_ms)
      VALUES
        (201, 'act1', 500), (201, 'act2', 500), (201, 'act3', 500), (201, 'act4', 1500), (201, 'interlude', 0);
      INSERT INTO campaign_progress(run_id, current_segment, current_area_id, updated_at)
      VALUES (201, 'act4', 'G4_town', 13000);
    `)
    legacy.close()

    const restored = new CampaignTimerStore(databasePath)
    try {
      expect(restored.getSnapshot(13000)).toMatchObject({ status: 'paused', elapsed: 3000, currentSegment: 'act4' })
      expect(restored.getSnapshot(13000).segments.map(segment => [segment.key, segment.elapsed])).toEqual([
        ['act1', 500], ['act2', 500], ['act3', 500], ['act4', 1500], ['act5', 0], ['act6', 0],
      ])

      restored.start(null, 13000)
      restored.setCurrentArea('G5_town', 'act5', 14000)
      restored.setCurrentArea('G6_town', 'act6', 17000)
      restored.complete(21000)
      restored.reset()

      const stats = restored.getStatistics()
      expect(stats).toMatchObject({ completedRuns: 1, fullRouteRuns: 1, bestElapsed: 11000, averageElapsed: 11000 })
      expect(stats.runs[0].segments.map(segment => [segment.key, segment.elapsed])).toEqual([
        ['act1', 500], ['act2', 500], ['act3', 500], ['act4', 2500], ['act5', 3000], ['act6', 4000],
      ])
      expect(stats.chapters.map(chapter => chapter.key)).toEqual(['act1', 'act2', 'act3', 'act4', 'act5', 'act6'])
    } finally { restored.dispose() }
  })
})
