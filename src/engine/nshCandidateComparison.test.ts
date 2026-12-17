import { describe, expect, it } from 'vitest'
import { candidateSummary, type ReadyComparison } from '../../native/nsh-preview/ui/candidateComparison'
import type { EquipmentDiffStat } from '../equipmentDifference/types'

const ready: ReadyComparison = { state: 'ready', score: 1.23456, metrics: [], fullDps: null, weaponDps: null, changedStats: [] }
const stat = (key: string, delta: number, percent?: number, actor = 'player') => ({ key, delta, percent, actor } as EquipmentDiffStat)

describe('verified candidate summaries', () => {
  it('keeps PoB score independent from the displayed changes and prefers the player', () => {
    const summary = candidateSummary({ ...ready, weaponDps: 512.34, changedStats: [
      stat('FullDPS', -300, -15, 'minion'), stat('CombinedDPS', 900, 35),
      stat('FullDPS', 125, 12.5), stat('TotalEHP', -20, -1.5),
    ] }, 'en')
    expect(summary).toEqual({ score: '1.235', weapon: '512.3', combined: false, damage: '+125 (+12.5%)', ehp: '-20 (-1.5%)' })
  })
  it('falls back to combined damage, without inventing a percentage for an undefined baseline', () => {
    expect(candidateSummary({ ...ready, changedStats: [stat('CombinedDPS', 45)] }, 'en'))
      .toMatchObject({ combined: true, weapon: '--', damage: '+45', ehp: '0 (0%)' })
    expect(candidateSummary({ ...ready, fullDps: 0 }, 'en').combined).toBe(false)
  })
})
