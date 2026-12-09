import { writeCampaignStatisticsFixture } from './campaign-statistics-fixture.mjs'

// Each elapsed array starts with time before a chapter was known, then the five chapter times.
const nativeCompleted = [
  [1467, 931, null, null, null, null],
  [null, 501, 505, 509, 510, 513],
  ...Array.from({ length: 20 }, () => [null, 740, 0, null, null, null]),
  [null, 0, null, null, null, null],
]
const nativePaused = [null, 9700, 1200, null, null, null]
const imported = [
  { status: 'completed', elapsed: [null, 4002, 4003, 4004, 4005, 4006] },
  { status: 'completed', elapsed: [1600, 0, null, 3500, null, null] },
  { status: 'completed', elapsed: [null, 0, null, null, null, null] },
  { status: 'completed', elapsed: [null, null, 90_012_789, null, null, null] },
  { status: 'paused', elapsed: [null, null, null, 11_000, null, null] },
  { status: 'running', elapsed: [null, null, null, null, 12_000, null] },
]

writeCampaignStatisticsFixture(process.argv[2], 'campaign-completed-time', { nativeCompleted, nativePaused, imported })
