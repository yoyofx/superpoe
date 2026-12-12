import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { CampaignTimerStore } from '../../../electron/campaignTimerStore.ts'

const directory = process.argv[2]
if (!directory) throw new Error('Provide a directory for the campaign history fixtures')
mkdirSync(directory, { recursive: true })

const source = join(directory, 'campaign.sqlite')
new CampaignTimerStore(source).dispose()
const database = new DatabaseSync(source)
try {
  database.exec(`
    INSERT INTO campaign_runs(id, status, started_at, completed_at, total_elapsed_ms, current_segment, last_checkpoint_at)
      VALUES (1, 'completed', 1000, 10651, 9651, 'interlude', 10651),
             (2, 'paused', 20000, NULL, 654, 'act3', 20654),
             (3, 'running', 30000, NULL, 4321, 'act2', 34321);
    INSERT INTO campaign_segments(run_id, segment_key, elapsed_ms)
      VALUES (1, 'act1', 1011), (1, 'act2', 1722), (1, 'act3', 2183), (1, 'act4', 1204), (1, 'interlude', 3531),
             (2, 'act2', 0), (2, 'act3', 654), (3, 'act1', 1020), (3, 'act2', 3301), (3, 'act4', 0);
    PRAGMA wal_checkpoint(TRUNCATE);
  `)
} finally {
  database.close()
}

const rollback = join(directory, 'rollback.sqlite')
copyFileSync(source, rollback)
const rollbackDatabase = new DatabaseSync(rollback)
try {
  rollbackDatabase.exec('PRAGMA journal_mode = DELETE;')
} finally {
  rollbackDatabase.close()
}
writeFileSync(join(directory, 'corrupt.sqlite'), 'This is not a SQLite database\n')
