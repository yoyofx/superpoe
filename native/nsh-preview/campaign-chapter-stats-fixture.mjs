import { writeCampaignStatisticsFixture } from './campaign-statistics-fixture.mjs'

// After the unassigned time, splits are Act 1, Act 2, Act 3, Act 4, and Interlude.
const nativeCompleted = [
  [null, 1000, 2000, null, 4000, 0],
  [null, 3001, null, 900, 8000, 0],
  [null, 0, 700, 1500, 0, null],
  [null, 5001, 0, null, null, null],
]
const nativePaused = [null, 1, 2, 3, 4, 5]
const imported = [
  { status: 'completed', elapsed: [null, 2500, 3000, 0, null, 900] },
  { status: 'completed', elapsed: [null, 1500, 5501, null, 2000, 3200] },
  { status: 'completed', elapsed: [null, 4500, null, 0, null, 1100] },
  { status: 'completed', elapsed: [null, 0, 0, null, 6500, null] },
  { status: 'paused', elapsed: [null, 2, 2, 2, 2, 2] },
  { status: 'running', elapsed: [null, 1, 1, 1, 1, 1] },
]

writeCampaignStatisticsFixture(process.argv[2], 'campaign-chapter-stats', { nativeCompleted, nativePaused, imported })
