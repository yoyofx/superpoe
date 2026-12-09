import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { CAMPAIGN_SEGMENTS, CampaignTimerStore } from '../../electron/campaignTimerStore.ts'

export function writeCampaignStatisticsFixture(root, name, { nativeCompleted, nativePaused, imported }) {
  if (!root) throw new Error('Provide the isolated campaign smoke directory')
  const fixtures = join(root, name)
  const profile = join(root, 'SuperPoE2 NSH Preview')
  mkdirSync(fixtures)
  mkdirSync(profile, { recursive: true })

  const nativeRun = (elapsed, index) => ({
    started_at: index + 1, active_since: null, current: elapsed.findLastIndex(ms => ms !== null), elapsed,
  })
  writeFileSync(join(profile, 'campaign-timer-v1.json'), JSON.stringify({
    version: 1, active: nativeRun(nativePaused, nativeCompleted.length), completed: nativeCompleted.map(nativeRun), show_completed: false,
  }), { flag: 'wx' })

  const nativeReference = reference(join(fixtures, 'native-reference.sqlite'), [
    ...nativeCompleted.map(elapsed => ({ status: 'completed', elapsed })),
    { status: 'paused', elapsed: nativePaused },
  ])
  const importedReference = reference(join(fixtures, 'campaign.sqlite'), imported)
  writeFileSync(join(fixtures, 'electron-statistics.json'), JSON.stringify({ native: nativeReference, imported: importedReference }, null, 2) + '\n')
}

function reference(databasePath, runs) {
  // Use the production schema and query. Keep the store open so it cannot resume a seeded checkpoint.
  const store = new CampaignTimerStore(databasePath)
  try {
    const emptyTotalElapsedMs = store.getStatistics().totalElapsed
    const db = new DatabaseSync(databasePath)
    try {
      const insertRun = db.prepare(`INSERT INTO campaign_runs
        (status, started_at, completed_at, total_elapsed_ms, current_segment, last_checkpoint_at)
        VALUES (?, ?, ?, ?, ?, ?)`)
      const insertSplit = db.prepare('INSERT INTO campaign_segments (run_id, segment_key, elapsed_ms) VALUES (?, ?, ?)')
      db.exec('BEGIN')
      for (const [index, { status, elapsed }] of runs.entries()) {
        const started = index + 1
        const total = elapsed.reduce((sum, ms) => sum + (ms ?? 0), 0)
        const checkpoint = started + total
        const chapter = CAMPAIGN_SEGMENTS[elapsed.findLastIndex(ms => ms !== null) - 1] ?? null
        const { lastInsertRowid } = insertRun.run(status, started, status === 'completed' ? checkpoint : null, total, chapter, checkpoint)
        for (const [chapterIndex, ms] of elapsed.slice(1).entries()) {
          if (ms !== null) insertSplit.run(lastInsertRowid, CAMPAIGN_SEGMENTS[chapterIndex], ms)
        }
      }
      db.exec('COMMIT')
    } finally {
      db.close()
    }
    const stats = store.getStatistics()
    const last = store.getStatistics(Math.ceil(stats.completedRuns / stats.pageSize) - 1)
    assert.equal(last.totalElapsed, stats.totalElapsed)
    assert.deepEqual(last.chapters, stats.chapters)
    return {
      completedRuns: stats.completedRuns, fullRouteRuns: stats.fullRouteRuns,
      totalElapsedMs: stats.totalElapsed, emptyTotalElapsedMs, chapters: stats.chapters,
    }
  } finally {
    store.dispose()
  }
}
